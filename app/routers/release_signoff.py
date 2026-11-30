"""Release sign-off PDF — the sign-off subdomain of the releases family.

Extracted from app/routers/releases.py (the route bodies are a VERBATIM move):
- the Unicode font plumbing + the _pdf_safe_text sanitizer
- _build_signoff_pdf / _signoff_fallback_pdf + the download route (query-param
  token auth, tenant resolved from the token-derived user; a build failure
  degrades to the fallback page, never a 500)

Included by the app/routers/releases.py aggregator in the original
registration order; every helper is re-exported from it.
"""
import logging
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.project import Project
from app.models.release import Release
from app.models.user import User
from app.routers.release_gates import _compute_phase_gates
from app.services.lifecycle import get_effective_lifecycle, release_lifecycle
from app.services.scope import tenant_scoped
from app.services.tenant import resolve_tenant_for_user

router = APIRouter(prefix="/api", tags=["releases"])


# ── Sign-off PDF ────────────────────────────────────────────────────────────
# Core PDF fonts (Helvetica) are cp1252-only: any Arabic name or emoji in a
# project/title/approver string raised FPDFUnicodeEncodingException → 500.
# The build below embeds a Unicode TTF instead, sanitizes every cell's text
# to the font's actual cmap (unsupported codepoints → "?"), and the route
# degrades any build failure to a fallback page — a text problem can never
# 500 the download.

_UNICODE_FONT_CANDIDATES = (
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
)

_unicode_font_cache: dict = {}


def _unicode_font_path():
    """First usable Unicode TTF on this host (cached; None when none exists)."""
    if "path" not in _unicode_font_cache:
        _unicode_font_cache["path"] = next(
            (p for p in _UNICODE_FONT_CANDIDATES if Path(p).is_file()), None
        )
    return _unicode_font_cache["path"]


def _unicode_supported_chars():
    """The chosen font's cmap as a frozenset of codepoints (None if unknown)."""
    if "cmap" not in _unicode_font_cache:
        path = _unicode_font_path()
        cmap = None
        if path:
            try:
                from fontTools.ttLib import TTFont

                cmap = frozenset(TTFont(path, lazy=True).getBestCmap().keys())
            except Exception:
                cmap = None
        _unicode_font_cache["cmap"] = cmap
    return _unicode_font_cache["cmap"]


def _pdf_safe_text(value, supported_chars=None) -> str:
    """Sanitize a string for fpdf's cell(): control chars → space (cell()
    cannot draw them), codepoints outside the font's cmap → "?".

    fpdf2 tolerates missing glyphs in a TTF (blank render); mapping them to
    "?" keeps the placeholder visible instead of silently vanishing.
    """
    text = "".join(" " if (ord(c) < 32 or ord(c) == 127) else c for c in str(value))
    if supported_chars is not None:
        text = "".join(c if ord(c) in supported_chars else "?" for c in text)
    return text


def _register_unicode_font(pdf):
    """Register the Unicode TTF on ``pdf`` and return the family name to use
    (None → no font found; the caller falls back to core Helvetica)."""
    path = _unicode_font_path()
    if not path:
        return None
    # Same TTF under each style — fpdf2 has no synthetic bold for TTFs.
    pdf.add_font("Uni", "", path)
    pdf.add_font("Uni", "B", path)
    pdf.add_font("Uni", "I", path)
    return "Uni"


def _build_signoff_pdf(db, release, project, items, phase_gates, approval_requests):
    """The sign-off PDF build — every cell through the Unicode font + sanitizer."""
    from io import BytesIO

    from fpdf import FPDF

    supported = _unicode_supported_chars()

    def safe(value):
        return _pdf_safe_text(value, supported)

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    family = _register_unicode_font(pdf) or "Helvetica"

    # Header
    pdf.set_font(family, "B", 16)
    pdf.set_text_color(30, 27, 75)  # indigo-950
    pdf.cell(0, 8, safe("Release Sign-off Document"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    # Release info table
    pdf.set_font(family, "", 9)
    pdf.set_text_color(51, 51, 51)

    info_data = [
        ("Project", project.name if project else "-"),
        ("Release", f"{release.name} (v{release.version})"),
        ("Status", release.status),
        ("Release Date", release.release_date or "-"),
        ("Target Date", release.target_date or "-"),
        ("Generated", datetime.now().strftime("%Y-%m-%d %H:%M")),
    ]
    for label, value in info_data:
        pdf.set_font(family, "B", 9)
        pdf.cell(35, 5, safe(label) + ":")
        pdf.set_font(family, "", 9)
        pdf.cell(0, 5, safe(value), new_x="LMARGIN", new_y="NEXT")

    pdf.ln(3)

    # Phase Gates table header
    pdf.set_fill_color(240, 240, 245)
    pdf.set_font(family, "B", 8)
    pdf.cell(25, 6, safe("Phase"), border=1, fill=True)
    pdf.cell(30, 6, safe("RACI Role"), border=1, fill=True)
    pdf.cell(20, 6, safe("Status"), border=1, fill=True)
    pdf.cell(35, 6, safe("Approver"), border=1, fill=True)
    pdf.cell(25, 6, safe("Date"), border=1, fill=True)
    pdf.cell(0, 6, safe("Checklist"), border=1, fill=True, new_x="LMARGIN", new_y="NEXT")

    # Phase Gates rows
    for gate in phase_gates:
        # Find matching approval
        approver_name = "-"
        decided_at = "-"
        for ar in approval_requests:
            if ar.target_phase == gate["phase"]:
                steps = db.query(ApprovalStep).filter(ApprovalStep.request_id == ar.id).all()
                for s in steps:
                    if s.approver_id:
                        u = db.query(User).filter(User.id == s.approver_id).first()
                        if u:
                            approver_name = u.name
                    if s.decided_at:
                        decided_at = str(s.decided_at)[:10]

        gate_status = "Signed Off" if gate["reached"] else ("Pending" if gate["phase"] == release.status else "Upcoming")
        checked_count = sum(1 for item in gate["checklist"] if item["checked"])
        total = len(gate["checklist"])
        checklist_str = f"{checked_count}/{total} checked"

        pdf.set_font(family, "", 8)
        pdf.cell(25, 6, safe(gate["phase"]), border=1)
        pdf.cell(30, 6, safe(gate["role"]), border=1)
        pdf.cell(20, 6, safe(gate_status), border=1)
        pdf.cell(35, 6, safe(approver_name), border=1)
        pdf.cell(25, 6, safe(decided_at), border=1)
        pdf.cell(0, 6, safe(checklist_str), border=1, new_x="LMARGIN", new_y="NEXT")

    pdf.ln(3)

    # Detailed checklist per gate
    pdf.set_font(family, "B", 10)
    pdf.set_text_color(30, 27, 75)
    pdf.cell(0, 6, safe("Phase Gate Checklists"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)

    for gate in phase_gates:
        gate_status = "Signed Off" if gate["reached"] else ("Pending" if gate["phase"] == release.status else "Upcoming")
        pdf.set_font(family, "B", 9)
        pdf.set_text_color(51, 51, 51)
        pdf.cell(0, 5, safe(f"{gate['phase']} Gate - {gate['role']} ({gate_status})"), new_x="LMARGIN", new_y="NEXT")

        pdf.set_font(family, "", 8)
        pdf.set_text_color(80, 80, 80)
        for item in gate["checklist"]:
            mark = "[x]" if item["checked"] else "[ ]"
            pdf.cell(5, 4, "")
            pdf.cell(0, 4, safe(f"{mark} {item['text']}"), new_x="LMARGIN", new_y="NEXT")

        pdf.ln(1)

    # Release items
    if items:
        pdf.ln(2)
        pdf.set_font(family, "B", 10)
        pdf.set_text_color(30, 27, 75)
        pdf.cell(0, 6, safe(f"Release Items ({len(items)})"), new_x="LMARGIN", new_y="NEXT")

        pdf.set_fill_color(240, 240, 245)
        pdf.set_font(family, "B", 8)
        pdf.cell(15, 5, safe("ID"), border=1, fill=True)
        pdf.cell(60, 5, safe("Title"), border=1, fill=True)
        pdf.cell(25, 5, safe("Type"), border=1, fill=True)
        pdf.cell(30, 5, safe("Phase"), border=1, fill=True)
        pdf.cell(0, 5, safe("Status"), border=1, fill=True, new_x="LMARGIN", new_y="NEXT")

        for item in items:
            pdf.set_font(family, "", 8)
            pdf.cell(15, 5, safe(f"#{item.id}"), border=1)
            pdf.cell(60, 5, safe(str(item.title)[:40]), border=1)
            pdf.cell(25, 5, safe(str(item.item_type)), border=1)
            pdf.cell(30, 5, safe(str(item.current_phase)), border=1)
            pdf.cell(0, 5, safe(str(item.status)), border=1, new_x="LMARGIN", new_y="NEXT")

    # Footer
    pdf.ln(5)
    pdf.set_font(family, "I", 7)
    pdf.set_text_color(150, 150, 150)
    pdf.cell(0, 4, safe(f"This document was auto-generated by the PMO System on {datetime.now().strftime('%Y-%m-%d at %H:%M')}."), new_x="LMARGIN", new_y="NEXT")
    pdf.cell(0, 4, safe("Sign-offs are captured automatically as the release advances through V-cycle approval gates per the RACI matrix."), new_x="LMARGIN", new_y="NEXT")

    output = BytesIO()
    pdf.output(output)
    output.seek(0)
    return output


def _signoff_fallback_pdf(release):
    """A minimal one-page PDF for a build that failed — the download must
    never 500 on a text-encoding problem; the page says so and carries the
    release identity."""
    from io import BytesIO

    from fpdf import FPDF

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    path = _unicode_font_path()
    supported = _unicode_supported_chars()
    family = _register_unicode_font(pdf) or "Helvetica"
    if not path:
        # No Unicode font available — the fallback text must stay cp1252-safe.
        supported = frozenset(range(0, 256))

    def safe(value):
        return _pdf_safe_text(value, supported)

    pdf.set_font(family, "B", 16)
    pdf.set_text_color(30, 27, 75)
    pdf.cell(0, 10, safe("Release Sign-off Document"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_font(family, "", 11)
    pdf.set_text_color(51, 51, 51)
    pdf.cell(0, 6, safe(f"Release: {release.name} (v{release.version})"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.set_font(family, "", 10)
    pdf.multi_cell(0, 6, safe(
        "The full sign-off layout could not be rendered for this release "
        "(a text value in the release data could not be drawn). No sign-off "
        "data was lost — please retry or contact support."
    ))
    output = BytesIO()
    pdf.output(output)
    output.seek(0)
    return output


@router.get("/releases/{release_id}/signoff-pdf")
def download_signoff_pdf(
    request: Request,
    release_id: int,
    token: str = None,
    db: Session = Depends(get_db),
):
    """Generate a PDF document with all phase sign-offs for this release."""
    from fastapi.responses import StreamingResponse

    # Authenticate via query param token (for window.open downloads)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    current_user = get_current_user(token, db)
    # window.open requests carry no Authorization header, so the tenant comes
    # from the token-derived user (same rules as the get_current_tenant
    # dependency, which would 401 before the route body ran).
    current_tenant = resolve_tenant_for_user(db, current_user)

    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Get items linked to this release — tenant-filtered (the release is
    # tenant-scoped, but the BacklogItem IN-query must be too).
    from app.models.release import ReleaseItem
    release_items = db.query(ReleaseItem).filter(ReleaseItem.release_id == release.id).all()
    item_ids = [ri.backlog_item_id for ri in release_items]
    items = tenant_scoped(db, BacklogItem, current_tenant.id).filter(
        BacklogItem.id.in_(item_ids),
    ).all() if item_ids else []

    # Compute the ladder index (the release's resolved stage list)
    project_type = getattr(project, "project_type", None)
    ladder = release_lifecycle(db, current_tenant.id, project_type)
    eff = get_effective_lifecycle(db, current_tenant.id, project_type)
    v_cycle_index = ladder["stages"].index(release.status) if release.status in ladder["stages"] else -1

    # Get phase gates
    phase_gates = _compute_phase_gates(release, [{"current_phase": i.current_phase, "is_done": i.status == "Done"} for i in items], v_cycle_index, ladder, eff)

    # Get approvals
    approval_requests = db.query(ApprovalRequest).filter(
        ApprovalRequest.release_id == release.id
    ).order_by(ApprovalRequest.id).all()

    # Build PDF — a Unicode TTF carries Arabic/emoji titles and approver
    # names (core Helvetica is cp1252-only and 500s on them); any build
    # failure degrades to a fallback page, never a 500.
    try:
        output = _build_signoff_pdf(db, release, project, items, phase_gates, approval_requests)
    except Exception:
        logging.getLogger("app.releases").exception(
            "Sign-off PDF build failed for release %s — serving the fallback page", release.id
        )
        output = _signoff_fallback_pdf(release)

    filename = f"signoff_{release.version}_{datetime.now().strftime('%Y%m%d')}.pdf"

    # Check if this is a view (inline) or download (attachment)
    view_mode = request.query_params.get("view", "0") == "1"
    disposition = "inline" if view_mode else "attachment"

    return StreamingResponse(
        output,
        media_type="application/pdf",
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"'},
    )
