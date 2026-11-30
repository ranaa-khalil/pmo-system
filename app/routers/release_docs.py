"""Release docs routes & builders — notes, DOCX download, share.

Extracted from app/routers/releases.py (the route bodies are a VERBATIM move):
- _build_release_notes / generate_release_notes — the structured release notes
  (Release_Notes_Template_v1.1 shape)
- _get_signoffs / _build_docx / download_release_notes — the DOCX download
  (query-param token auth, tenant resolved from the token-derived user)
- share_release_notes — mark notes shared with stakeholders

Included by the app/routers/releases.py aggregator in the original
registration order; every helper is re-exported from it.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.milestone import Milestone
from app.models.project import Project
from app.models.release import Release
from app.models.role import Role
from app.models.tenant import Tenant
from app.models.user import User
from app.services.lifecycle import release_done_phases
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant, resolve_tenant_for_user

router = APIRouter(prefix="/api", tags=["releases"])


def _build_release_notes(release, project, items, milestone, prev_tag, db):
    """Build release notes matching Release_Notes_Template_v1.1.docx exactly."""
    from datetime import date

    # The done set is template-derived (the dynamic release lifecycle) —
    # the software family keeps today's verbatim list.
    done_phases = release_done_phases(db, release.tenant_id, getattr(project, "project_type", None))
    completed = [i for i in items if i.current_phase in done_phases]
    in_progress = [i for i in items if i.current_phase not in done_phases]

    # Determine release type from version
    ver_parts = release.version.lstrip("v").split(".")
    release_type = "Minor / Feature"
    if len(ver_parts) >= 3:
        try:
            patch = int(ver_parts[2])
            minor = int(ver_parts[1])
            major = int(ver_parts[0])
            if patch > 0:
                release_type = "Patch / Hotfix"
            elif minor == 0 and major > 0:
                release_type = "Major / Breaking"
        except (ValueError, IndexError):
            pass

    # Categorize items
    new_features = [i for i in completed if i.item_type and i.item_type.lower() in ("feature", "story", "user story")]
    enhancements = [i for i in completed if i.item_type and i.item_type.lower() in ("enhancement", "improvement", "task")]
    bug_fixes = [i for i in completed if i.item_type and i.item_type.lower() in ("bug", "defect", "fix")]
    # If no item_type set, use priority as fallback categorization
    if not new_features and not enhancements and not bug_fixes:
        new_features = [i for i in completed if i.priority in ("Critical", "High")]
        enhancements = [i for i in completed if i.priority == "Medium"]
        bug_fixes = [i for i in completed if i.priority == "Low"]

    today = release.release_date or date.today().isoformat()
    prepared_by = ""
    pm = db.query(User).filter(User.id == project.project_manager_id).first() if project.project_manager_id else None
    if pm:
        prepared_by = pm.name

    L = []  # lines

    # ── Header metadata ──────────────────────────────────────────────
    L.append(f"# {project.name}")
    L.append("## Release Notes")
    L.append("")
    L.append("| Field | Value |")
    L.append("|---|---|")
    L.append(f"| Product | {project.name} |")
    L.append(f"| Release Version | v{release.version.lstrip('v')} |")
    L.append(f"| Release Type | {release_type} |")
    L.append(f"| Release Date | {today} |")
    L.append("| Environment | Production |")
    L.append(f"| Git Tag / Image Tag | v{release.version.lstrip('v')} |")
    L.append(f"| Prepared By (PM) | {prepared_by or '—'} |")
    L.append(f"| Status | {release.status} |")
    L.append(f"| Release Cycle / Train | {today[:7]} monthly train |")
    L.append(f"| Previous Stable Tag | {prev_tag or '—'} |")
    L.append("")

    # ── 1. Release Summary ───────────────────────────────────────────
    L.append("## 1. Release Summary")
    if release.description:
        L.append(release.description)
    else:
        summary_parts = []
        if new_features:
            summary_parts.append(f"{len(new_features)} new feature(s)")
        if enhancements:
            summary_parts.append(f"{len(enhancements)} enhancement(s)")
        if bug_fixes:
            summary_parts.append(f"{len(bug_fixes)} bug fix(es)")
        if in_progress:
            summary_parts.append(f"{len(in_progress)} item(s) carried over")
        summary = ", ".join(summary_parts) if summary_parts else "No items in this release."
        L.append(f"This release delivers {summary}.")
    L.append("")

    # ── 2. New Features ──────────────────────────────────────────────
    L.append("## 2. New Features")
    L.append("Customer-visible new capabilities. Reference the BRD / story ID.")
    L.append("")
    L.append("| Ref / Story ID | Feature | User Impact |")
    L.append("|---|---|---|")
    if new_features:
        for item in new_features:
            impact = (item.description or "")[:100]
            L.append(f"| {item.id} | {item.title} | {impact} |")
    else:
        L.append("| — | No new features in this release | — |")
    L.append("")

    # ── 3. Enhancements & Improvements ───────────────────────────────
    L.append("## 3. Enhancements & Improvements")
    L.append("Changes to existing behaviour — performance, UX, usability.")
    L.append("")
    L.append("| Ref / Story ID | Enhancement | User Impact |")
    L.append("|---|---|---|")
    if enhancements:
        for item in enhancements:
            impact = (item.description or "")[:100]
            L.append(f"| {item.id} | {item.title} | {impact} |")
    else:
        L.append("| — | No enhancements in this release | — |")
    L.append("")

    # ── 4. Bug Fixes ─────────────────────────────────────────────────
    L.append("## 4. Bug Fixes")
    L.append("Defects resolved in this release. Severity: Critical / High / Medium / Low.")
    L.append("")
    L.append("| Ref / Bug ID | Description | Severity |")
    L.append("|---|---|---|")
    if bug_fixes:
        for item in bug_fixes:
            L.append(f"| {item.id} | {item.title} | {item.priority or 'Medium'} |")
    else:
        L.append("| — | No bug fixes in this release | — |")
    L.append("")

    # ── 5. Hotfixes Included ─────────────────────────────────────────
    hotfix_items = [i for i in completed if "hotfix" in (i.item_type or "").lower()]
    L.append("## 5. Hotfixes Included")
    L.append("Only if this release rolls up prior emergency hotfixes. Otherwise delete this section.")
    L.append("")
    if hotfix_items:
        L.append("| Hotfix Tag | Description | Original Incident |")
        L.append("|---|---|---|")
        for item in hotfix_items:
            L.append(f"| v{release.version.lstrip('v')} | {item.title} | {item.id} |")
    else:
        L.append("_No hotfixes rolled up in this release._")
    L.append("")

    # ── 6. Breaking Changes & Migration Notes ────────────────────────
    breaking = [i for i in completed if "breaking" in (i.item_type or "").lower() or "migration" in (item.description or "").lower()]
    L.append("## 6. Breaking Changes & Migration Notes")
    L.append("Anything that requires action from consumers/integrators, config changes, or data migration. State 'None' if not applicable.")
    L.append("")
    if breaking:
        for item in breaking:
            L.append(f"- **{item.title}**: {item.description or ''}")
    else:
        L.append("None.")
    L.append("")

    # ── 7. Known Issues & Limitations ────────────────────────────────
    known = in_progress  # items still in progress are known limitations
    L.append("## 7. Known Issues & Limitations")
    L.append("Known defects or limitations shipping with this release, with a workaround if one exists.")
    L.append("")
    L.append("| Ref | Known Issue | Workaround / Planned Fix |")
    L.append("|---|---|---|")
    if known:
        for item in known:
            L.append(f"| {item.id} | {item.title} — {item.current_phase} ({item.status}) | Targeted for next release |")
    else:
        L.append("| — | No known issues | — |")
    L.append("")

    # ── 8. Deployment Details ────────────────────────────────────────
    L.append("## 8. Deployment Details")
    L.append("Filled by DevOps at release time. These fields make the release traceable and rollback-ready.")
    L.append("")
    L.append("| Field | Value |")
    L.append("|---|---|")
    L.append(f"| Git Commit / SHA | {'—'} |")
    L.append(f"| Container Image Tag | {'—'} |")
    L.append(f"| ArgoCD App / Sync Status | {'—'} |")
    L.append(f"| Previous Stable Tag (rollback target) | {prev_tag or '—'} |")
    L.append("| Config / Secret Changes (Vault) | None |")
    L.append("| DB Migrations (reversible?) | None |")
    L.append("| Monitoring Dashboards | Prometheus / Sentry / Uptime |")
    L.append("")

    # ── 9. Rollback Reference ────────────────────────────────────────
    L.append("## 9. Rollback Reference")
    L.append("Link to the tested rollback script/plan for this release (SHIP repo).")
    L.append("")
    L.append(f"_Rollback runbook to be linked by DevOps at release time. Previous stable tag: {prev_tag or '—'}._")
    L.append("")

    # ── 10. Sign-Offs ────────────────────────────────────────────────
    L.append("## 10. Sign-Offs")
    L.append("Aligned to the RACI gates. All four must be captured before a Production release is marked Released.")
    L.append("")
    L.append("| Role | Name | Date / Approval |")
    L.append("|---|---|---|")
    signoffs = _get_signoffs(release, db)
    for s in signoffs:
        status_icon = "✅" if s["status"] == "Approved" else "⏳"
        L.append(f"| {s['role']} | {s['name']} | {status_icon} {s['date']} |")
    L.append("")
    L.append("---")
    L.append("*Document version: Release Notes Template v1.1 · aligned to Release Process v3.4, Versioning & Release Cadence v1.2*")

    return "\n".join(L)


@router.post("/releases/{release_id}/generate-notes", response_model=dict)
def generate_release_notes(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Auto-generate structured release notes matching Release_Notes_Template_v1.1.docx."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Gather backlog items
    items = []
    for ri in release.items:
        bi = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == ri.backlog_item_id).first()
        if bi:
            items.append(bi)

    # Milestone
    milestone = None
    if release.milestone_id:
        ms = db.query(Milestone).filter(Milestone.id == release.milestone_id).first()
        if ms:
            milestone = {"id": ms.id, "title": ms.title, "target_date": str(ms.target_date) if ms.target_date else None}

    # Find previous stable tag
    all_releases = tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == release.project_id).all()
    prev_tag = None
    def parse_version(v):
        try:
            parts = v.lstrip("v").split(".")
            return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0, int(parts[2]) if len(parts) > 2 else 0)
        except (ValueError, IndexError):
            return (0, 0, 0)
    released = [r for r in all_releases if r.status == "Released" and r.id != release.id]
    if released:
        prev_tag = f"v{max(released, key=lambda r: parse_version(r.version)).version.lstrip('v')}"

    notes = _build_release_notes(release, project, items, milestone, prev_tag, db)
    release.release_notes = notes
    db.commit()

    done_phases = release_done_phases(db, current_tenant.id, getattr(project, "project_type", None))
    completed = len([i for i in items if i.current_phase in done_phases])
    return {"release_notes": notes, "total_items": len(items), "completed": completed}


def _get_signoffs(release, db):
    """Collect sign-off data from actual approval records for this release.

    Maps the V-cycle phase gate approvals to the 4 sign-off roles in the template:
    - QA Lead (QA sign-off)        ← Testing gate
    - Product Manager (UAT sign-off) ← UAT gate
    - Tech Lead (version/tag)       ← In Progress / Pre-Release gate
    - DevOps Lead (deployment)      ← Released gate
    """
    # Template sign-off roles (in order) — aligned to RACI Matrix v2.3
    signoff_roles = [
        ("QA Lead (QA sign-off)", "QA Lead"),
        ("Product Manager (UAT sign-off)", "Product Manager"),
        ("Tech Lead (version/tag)", "Tech Lead"),
        ("DevOps Lead (deployment)", "DevOps Lead"),
    ]

    # Fetch all approval steps for this release
    approval_requests = db.query(ApprovalRequest).filter(
        ApprovalRequest.release_id == release.id,
    ).all()

    # Build a map: role_name → (approver_name, date, status)
    approval_map = {}
    for ar in approval_requests:
        steps = db.query(ApprovalStep).filter(
            ApprovalStep.request_id == ar.id,
        ).order_by(ApprovalStep.step_order).all()
        for s in steps:
            approver_name = "—"
            if s.approver_id:
                u = db.query(User).filter(User.id == s.approver_id).first()
                if u:
                    approver_name = u.name
            # Only record approved steps, prefer the latest
            if s.status == "Approved":
                key = s.role_name
                approval_map[key] = (approver_name, s.decided_at or "—", "Approved")

    # Build the sign-off rows
    result = []
    for template_role, gate_role in signoff_roles:
        if gate_role in approval_map:
            name, date_str, status = approval_map[gate_role]
            # Clean up date format
            if date_str and date_str != "—":
                # Try to format nicely
                try:
                    from datetime import datetime
                    dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
                    date_str = dt.strftime("%d-%b-%Y")
                except (ValueError, TypeError):
                    pass
            result.append({"role": template_role, "name": name, "date": date_str, "status": status})
        else:
            result.append({"role": template_role, "name": "—", "date": "—", "status": "Pending"})

    return result


def _build_docx(release, project, items, prev_tag, db):
    """Build a DOCX that matches Release_Notes_Template_v1.1.docx exactly."""
    from datetime import date, datetime
    from io import BytesIO

    from docx import Document
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    # The done set is template-derived (the dynamic release lifecycle) —
    # the software family keeps today's verbatim list.
    done_phases = release_done_phases(db, release.tenant_id, getattr(project, "project_type", None))
    completed = [i for i in items if i.current_phase in done_phases]
    in_progress = [i for i in items if i.current_phase not in done_phases]

    # Determine release type
    ver_parts = release.version.lstrip("v").split(".")
    release_type = "Minor / Feature"
    if len(ver_parts) >= 3:
        try:
            patch_n = int(ver_parts[2])
            minor_n = int(ver_parts[1])
            major_n = int(ver_parts[0])
            if patch_n > 0:
                release_type = "Patch / Hotfix"
            elif minor_n == 0 and major_n > 0:
                release_type = "Major / Breaking"
        except (ValueError, IndexError):
            pass

    # Categorize items
    new_features = [i for i in completed if i.item_type and i.item_type.lower() in ("feature", "story", "user story")]
    enhancements = [i for i in completed if i.item_type and i.item_type.lower() in ("enhancement", "improvement", "task")]
    bug_fixes = [i for i in completed if i.item_type and i.item_type.lower() in ("bug", "defect", "fix")]
    if not new_features and not enhancements and not bug_fixes:
        new_features = [i for i in completed if i.priority in ("Critical", "High")]
        enhancements = [i for i in completed if i.priority == "Medium"]
        bug_fixes = [i for i in completed if i.priority == "Low"]

    # Prepared by
    prepared_by = "—"
    if project.project_manager_id:
        pm = db.query(User).filter(User.id == project.project_manager_id).first()
        if pm:
            prepared_by = pm.name

    today = release.release_date or date.today().isoformat()
    try:
        dt = datetime.fromisoformat(today)
        today_fmt = dt.strftime("%d-%b-%Y")
    except (ValueError, TypeError):
        today_fmt = today

    # ── Create document ──────────────────────────────────────────────
    doc = Document()

    # Set margins
    for section in doc.sections:
        section.top_margin = Cm(2)
        section.bottom_margin = Cm(2)
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(2.5)

    # Set default font
    style = doc.styles['Normal']
    font = style.font
    font.name = 'Calibri'
    font.size = Pt(11)

    def _set_cell_shading(cell, color_hex):
        """Set cell background color."""
        shading = cell._element.get_or_add_tcPr()
        shd = shading.makeelement(qn('w:shd'), {
            qn('w:val'): 'clear',
            qn('w:color'): 'auto',
            qn('w:fill'): color_hex,
        })
        shading.append(shd)

    def _set_cell_text(cell, text, bold=False, size=10, color=None, italic=False):
        """Set cell text with formatting."""
        cell.text = ""
        p = cell.paragraphs[0]
        run = p.add_run(str(text) if text else "")
        run.bold = bold
        run.italic = italic
        run.font.size = Pt(size)
        run.font.name = 'Calibri'
        if color:
            run.font.color.rgb = RGBColor(*color)

    def _add_field_value_table(rows):
        """Add a 2-column field/value table like the template header."""
        table = doc.add_table(rows=len(rows), cols=2)
        table.style = 'Table Grid'
        table.alignment = WD_TABLE_ALIGNMENT.LEFT
        for idx, (field, value) in enumerate(rows):
            _set_cell_text(table.rows[idx].cells[0], field, bold=True, size=10, color=(0x4a, 0x55, 0x68))
            _set_cell_text(table.rows[idx].cells[1], value, size=10)
            _set_cell_shading(table.rows[idx].cells[0], 'F3F4F6')
        # Set column widths
        for row in table.rows:
            row.cells[0].width = Cm(5.5)
            row.cells[1].width = Cm(11)
        return table

    def _add_data_table(headers, rows, col_widths=None):
        """Add a data table with styled header row and optional grey example row."""
        table = doc.add_table(rows=1 + len(rows), cols=len(headers))
        table.style = 'Table Grid'
        # Header row
        for c_idx, h in enumerate(headers):
            _set_cell_text(table.rows[0].cells[c_idx], h, bold=True, size=9, color=(0xFF, 0xFF, 0xFF))
            _set_cell_shading(table.rows[0].cells[c_idx], '4F46E5')
        # Data rows
        for r_idx, row in enumerate(rows):
            for c_idx, val in enumerate(row):
                _set_cell_text(table.rows[r_idx + 1].cells[c_idx], val, size=9)
        # Column widths
        if col_widths:
            for row in table.rows:
                for c_idx, w in enumerate(col_widths):
                    if c_idx < len(row.cells):
                        row.cells[c_idx].width = Cm(w)
        return table

    # ── Title ────────────────────────────────────────────────────────
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title.add_run(project.name)
    run.bold = True
    run.font.size = Pt(20)
    run.font.color.rgb = RGBColor(0x4F, 0x46, 0xE5)

    subtitle = doc.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = subtitle.add_run("Release Notes")
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

    doc.add_paragraph("")

    # ── Header metadata table ────────────────────────────────────────
    header_rows = [
        ("Product", project.name),
        ("Release Version", f"v{release.version.lstrip('v')}"),
        ("Release Type", release_type),
        ("Release Date", today_fmt),
        ("Environment", "Production"),
        ("Git Tag / Image Tag", f"v{release.version.lstrip('v')}"),
        ("Prepared By (PM)", prepared_by),
        ("Status", release.status),
        ("Release Cycle / Train", f"{today[:7]} monthly train"),
        ("Previous Stable Tag", prev_tag or "—"),
    ]
    _add_field_value_table(header_rows)

    doc.add_paragraph("")

    # ── 1. Release Summary ───────────────────────────────────────────
    doc.add_heading("1. Release Summary", level=2)
    p = doc.add_paragraph()
    if release.description:
        p.add_run(release.description)
    else:
        parts = []
        if new_features: parts.append(f"{len(new_features)} new feature(s)")
        if enhancements: parts.append(f"{len(enhancements)} enhancement(s)")
        if bug_fixes: parts.append(f"{len(bug_fixes)} bug fix(es)")
        if in_progress: parts.append(f"{len(in_progress)} item(s) carried over")
        summary = ", ".join(parts) if parts else "No items in this release."
        p.add_run(f"This release delivers {summary}.")

    # ── 2. New Features ──────────────────────────────────────────────
    doc.add_heading("2. New Features", level=2)
    doc.add_paragraph("Customer-visible new capabilities. Reference the BRD / story ID.")
    if new_features:
        rows = [(str(i.id), i.title, (i.description or "")[:100]) for i in new_features]
    else:
        rows = [("—", "No new features in this release", "—")]
    _add_data_table(["Ref / Story ID", "Feature", "User Impact"], rows, col_widths=[3, 6, 7])

    # ── 3. Enhancements & Improvements ───────────────────────────────
    doc.add_heading("3. Enhancements & Improvements", level=2)
    doc.add_paragraph("Changes to existing behaviour — performance, UX, usability.")
    if enhancements:
        rows = [(str(i.id), i.title, (i.description or "")[:100]) for i in enhancements]
    else:
        rows = [("—", "No enhancements in this release", "—")]
    _add_data_table(["Ref / Story ID", "Enhancement", "User Impact"], rows, col_widths=[3, 6, 7])

    # ── 4. Bug Fixes ─────────────────────────────────────────────────
    doc.add_heading("4. Bug Fixes", level=2)
    doc.add_paragraph("Defects resolved in this release. Severity: Critical / High / Medium / Low.")
    if bug_fixes:
        rows = [(str(i.id), i.title, i.priority or "Medium") for i in bug_fixes]
    else:
        rows = [("—", "No bug fixes in this release", "—")]
    _add_data_table(["Ref / Bug ID", "Description", "Severity"], rows, col_widths=[3, 9, 4])

    # ── 5. Hotfixes Included ─────────────────────────────────────────
    hotfix_items = [i for i in completed if "hotfix" in (i.item_type or "").lower()]
    doc.add_heading("5. Hotfixes Included", level=2)
    doc.add_paragraph("Only if this release rolls up prior emergency hotfixes. Otherwise delete this section.")
    if hotfix_items:
        rows = [(f"v{release.version.lstrip('v')}", i.title, str(i.id)) for i in hotfix_items]
        _add_data_table(["Hotfix Tag", "Description", "Original Incident"], rows, col_widths=[3, 8, 5])
    else:
        p = doc.add_paragraph()
        run = p.add_run("No hotfixes rolled up in this release.")
        run.italic = True
        run.font.size = Pt(10)

    # ── 6. Breaking Changes & Migration Notes ────────────────────────
    doc.add_heading("6. Breaking Changes & Migration Notes", level=2)
    doc.add_paragraph("Anything that requires action from consumers/integrators, config changes, or data migration. State 'None' if not applicable.")
    breaking = [i for i in completed if "breaking" in (i.item_type or "").lower() or "migration" in (i.description or "").lower()]
    if breaking:
        for item in breaking:
            p = doc.add_paragraph(style='List Bullet')
            run = p.add_run(f"{item.title}: ")
            run.bold = True
            p.add_run(item.description or "")
    else:
        doc.add_paragraph("None.")

    # ── 7. Known Issues & Limitations ────────────────────────────────
    doc.add_heading("7. Known Issues & Limitations", level=2)
    doc.add_paragraph("Known defects or limitations shipping with this release, with a workaround if one exists.")
    if in_progress:
        rows = [(str(i.id), f"{i.title} — {i.current_phase} ({i.status})", "Targeted for next release") for i in in_progress]
    else:
        rows = [("—", "No known issues", "—")]
    _add_data_table(["Ref", "Known Issue", "Workaround / Planned Fix"], rows, col_widths=[2, 8, 6])

    # ── 8. Deployment Details ────────────────────────────────────────
    doc.add_heading("8. Deployment Details", level=2)
    doc.add_paragraph("Filled by DevOps at release time. These fields make the release traceable and rollback-ready.")
    deploy_rows = [
        ("Git Commit / SHA", "—"),
        ("Container Image Tag", "—"),
        ("ArgoCD App / Sync Status", "—"),
        ("Previous Stable Tag (rollback target)", prev_tag or "—"),
        ("Config / Secret Changes (Vault)", "None"),
        ("DB Migrations (reversible?)", "None"),
        ("Monitoring Dashboards", "Prometheus / Sentry / Uptime"),
    ]
    _add_field_value_table(deploy_rows)

    # ── 9. Rollback Reference ────────────────────────────────────────
    doc.add_heading("9. Rollback Reference", level=2)
    doc.add_paragraph("Link to the tested rollback script/plan for this release (SHIP repo).")
    p = doc.add_paragraph()
    run = p.add_run(f"Rollback runbook to be linked by DevOps at release time. Previous stable tag: {prev_tag or '—'}.")
    run.italic = True

    # ── 10. Sign-Offs ────────────────────────────────────────────────
    doc.add_heading("10. Sign-Offs", level=2)
    doc.add_paragraph("Aligned to the RACI gates. All four must be captured before a Production release is marked Released.")

    signoffs = _get_signoffs(release, db)
    signoff_rows = [(s["role"], s["name"], s["date"]) for s in signoffs]
    signoff_table = _add_data_table(["Role", "Name", "Date / Approval"], signoff_rows, col_widths=[6, 5, 5])
    # Color-code the status column — shade approved rows green, pending rows amber
    for r_idx, s in enumerate(signoffs):
        row = signoff_table.rows[r_idx + 1]
        if s["status"] == "Approved":
            _set_cell_shading(row.cells[2], 'D1FAE5')  # emerald-100
        else:
            _set_cell_shading(row.cells[2], 'FEF3C7')  # amber-100

    # ── Footer ───────────────────────────────────────────────────────
    doc.add_paragraph("")
    p = doc.add_paragraph()
    run = p.add_run("Document version: Release Notes Template v1.1  ·  aligned to Release Process v3.4, Versioning & Release Cadence v1.2")
    run.italic = True
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor(0x9C, 0xA3, 0xAF)

    # Save to BytesIO
    buf = BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf


@router.get("/releases/{release_id}/download-notes")
def download_release_notes(
    release_id: int,
    token: str = None,
    db: Session = Depends(get_db),
):
    """Download release notes as a DOCX file matching Release_Notes_Template_v1.1.docx."""
    # Authenticate via query param token (for window.open downloads)
    from app.dependencies import get_current_user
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
    if not release.release_notes:
        raise HTTPException(status_code=400, detail="Generate release notes first")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Gather items
    items = []
    for ri in release.items:
        bi = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == ri.backlog_item_id).first()
        if bi:
            items.append(bi)

    # Find previous stable tag
    all_releases = tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == release.project_id).all()
    prev_tag = None
    def parse_version(v):
        try:
            parts = v.lstrip("v").split(".")
            return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0, int(parts[2]) if len(parts) > 2 else 0)
        except (ValueError, IndexError):
            return (0, 0, 0)
    released = [r for r in all_releases if r.status == "Released" and r.id != release.id]
    if released:
        prev_tag = f"v{max(released, key=lambda r: parse_version(r.version)).version.lstrip('v')}"

    buf = _build_docx(release, project, items, prev_tag, db)

    from fastapi.responses import StreamingResponse
    filename = f"Release_Notes_v{release.version.lstrip('v')}_{project.name.replace(' ', '_')}.docx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@router.post("/releases/{release_id}/share", response_model=dict)
def share_release_notes(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Mark release notes as shared with project stakeholders."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    if not release.release_notes:
        raise HTTPException(status_code=400, detail="Generate release notes first")

    # Get project stakeholders
    from app.models.stakeholder import Stakeholder
    stakeholders = tenant_scoped(db, Stakeholder, current_tenant.id).filter(Stakeholder.project_id == release.project_id).all()

    # Get assigned users (RACI roles)
    from app.models.role_assignment import RoleAssignment
    assignments = db.query(RoleAssignment).filter(RoleAssignment.project_id == release.project_id).all()

    shared_with = []
    for s in stakeholders:
        shared_with.append({"name": s.name, "role": s.role_name or "Stakeholder", "email": s.email or ""})
    for a in assignments:
        u = db.query(User).filter(User.id == a.user_id).first()
        role = db.query(Role).filter(Role.id == a.role_id).first() if hasattr(a, 'role_id') else None
        if u:
            role_name = role.name if role else (getattr(a, 'role_name', None) or "Team Member")
            shared_with.append({"name": u.name, "role": role_name, "email": u.email})

    return {
        "message": f"Release notes shared with {len(shared_with)} stakeholder(s)",
        "shared_with": shared_with,
        "release_version": release.version,
        "release_name": release.name,
    }
