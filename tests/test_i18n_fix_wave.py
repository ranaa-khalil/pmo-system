"""I18N fix wave — regression tests for the Unicode/encoding review findings.

P0 sign-off PDF Arabic/emoji (Unicode TTF + never-500 fallback page),
P1 CSV export RFC 5987 Content-Disposition (latin-1 header 500s),
P1 report email HTML escape (stored XSS via webmail), P2 SMTP utf-8 MIME
(us-ascii default dropped every non-ASCII email), P3 upload_proof chunked
read (multi-GB buffering), P2 gate Role-lookup tenant scoping.

Arabic names and emoji in titles are the NORM in this tenant, not an edge
case — every test below exercises them as the primary path.
"""
import email as email_lib
import smtplib
import urllib.parse
from email.header import decode_header
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO = Path(__file__).resolve().parent.parent
RELEASE_SIGNOFF_PY = REPO / "app/routers/release_signoff.py"
NOTIFICATIONS_PY = REPO / "app/routers/notifications.py"
EMAIL_PY = REPO / "app/services/email.py"
REPORTS_PY = REPO / "app/routers/reports.py"
PROOFS_PY = REPO / "app/routers/proofs.py"

_PNG_BYTES = b"\x89PNG\r\n\x1a\n0123456789"


def _fn(src: str, name: str) -> str:
    """A function body: from its def line to the next top-level block."""
    import re

    m = re.search(rf"^def {name}\(.*?(?=^def |^@|^class |\Z)", src, re.S | re.M)
    assert m, f"{name} missing"
    return m.group(0)


def _world(db, auth_user, project_name, release_name="إطلاق النسخة 🎉", release_status="In Progress"):
    """Project + release with Arabic/emoji names (the tenant norm)."""
    from app.models.client import Client
    from app.models.project import Project
    from app.models.release import Release

    tenant, user = auth_user["tenant"], auth_user["user"]
    cl = Client(tenant_id=tenant.id, name="I18n Client")
    db.add(cl)
    db.commit()
    db.refresh(cl)
    project = Project(
        tenant_id=tenant.id, name=project_name, status="active",
        client_id=cl.id, project_manager_id=user.id,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    release = Release(
        tenant_id=tenant.id, project_id=project.id,
        version="1.0.0", name=release_name, status=release_status,
    )
    db.add(release)
    db.commit()
    db.refresh(release)
    return tenant, user, project, release


# ── P0 — sign-off PDF: Arabic/emoji titles must download, never 500 ──────


def test_signoff_pdf_arabic_emoji_titles_200(client, db, auth_user):
    """A release with Arabic + emoji project/release/item titles and an
    Arabic+emoji approver name downloads as a non-empty PDF — the core-font
    build raised FPDFUnicodeEncodingException → 500 on any of them."""
    from app.models.approval import ApprovalRequest, ApprovalStep
    from app.models.backlog_item import BacklogItem
    from app.models.release import ReleaseItem
    from app.models.user import User
    from app.services.auth import create_access_token, hash_password

    tenant, user, project, release = _world(db, auth_user, "مشروع الهجرة 🚀")

    item = BacklogItem(
        tenant_id=tenant.id, project_id=project.id,
        title="مهمة الهجرة 🎉", current_phase="In Progress", status="In Progress",
    )
    approver = User(
        email="ahmed@pmo.test", name="أحمد المهندس 👨‍💻",
        hashed_password=hash_password("Passw0rd!123"),
        system_role="member", active_tenant_id=tenant.id,
    )
    db.add_all([item, approver])
    db.commit()
    db.refresh(item)
    db.refresh(approver)
    db.add(ReleaseItem(release_id=release.id, backlog_item_id=item.id))
    ar = ApprovalRequest(
        tenant_id=tenant.id, project_id=project.id,
        title="اعتماد المرحلة", description="وصف البوابة",
        request_type="release", requested_by=user.id,
        release_id=release.id, target_phase="Testing",
    )
    db.add(ar)
    db.commit()
    db.refresh(ar)
    db.add(ApprovalStep(
        tenant_id=tenant.id, request_id=ar.id, step_order=1,
        role_name="Tech Lead", approver_id=approver.id,
    ))
    db.commit()

    token = create_access_token({"sub": str(user.id)})
    resp = client.get(f"/api/releases/{release.id}/signoff-pdf?token={token}")
    assert resp.status_code == 200, resp.text[:200]
    assert resp.headers.get("content-type", "").startswith("application/pdf")
    assert resp.content[:5] == b"%PDF-"
    assert len(resp.content) > 1000


def test_signoff_pdf_never_500s_on_build_failure(client, db, auth_user, monkeypatch):
    """A build failure degrades to the fallback message page — a text
    problem can never 500 the download."""
    from app.services.auth import create_access_token

    _, user, _, release = _world(db, auth_user, "Fallback P")

    def boom(*args, **kwargs):
        raise RuntimeError("simulated build failure")

    # _build_signoff_pdf moved to release_signoff.py in the releases split —
    # patch the module whose global the route body actually reads
    monkeypatch.setattr("app.routers.release_signoff._build_signoff_pdf", boom)
    token = create_access_token({"sub": str(user.id)})
    resp = client.get(f"/api/releases/{release.id}/signoff-pdf?token={token}")
    assert resp.status_code == 200, resp.text[:200]
    assert resp.content[:5] == b"%PDF-"
    assert len(resp.content) > 500


def test_signoff_build_uses_unicode_font_and_sanitizer():
    """The build registers a Unicode TTF for every cell and sanitizes cell
    text; the route wraps the build in the fallback path."""
    src = RELEASE_SIGNOFF_PY.read_text()
    build = _fn(src, "_build_signoff_pdf")
    assert "_register_unicode_font" in build, "the build must embed the Unicode TTF"
    assert 'set_font("Helvetica"' not in build, "core Helvetica is cp1252-only — it must not render cells"
    assert "_pdf_safe_text" in build, "cell text must pass the sanitizer"
    route = _fn(src, "download_signoff_pdf")
    assert "_signoff_fallback_pdf" in route and "except Exception" in route, (
        "the route must degrade a build failure to the fallback page"
    )


# ── P1 — CSV export: RFC 5987 Content-Disposition (latin-1 header 500s) ──


def test_export_backlog_csv_emoji_project_rfc5987(client, db, auth_user):
    """An emoji-named project exports 200 with a latin-1-safe header: the
    raw name rode the header and Starlette raised UnicodeEncodeError → 500."""
    from app.models.backlog_item import BacklogItem
    from app.services.auth import create_access_token

    tenant, user, project, _ = _world(db, auth_user, "🚀 Launch 🎉")
    db.add(BacklogItem(
        tenant_id=tenant.id, project_id=project.id,
        title="مهمة", current_phase="Requirements",
    ))
    db.commit()

    token = create_access_token({"sub": str(user.id)})
    resp = client.get(f"/api/export/backlog/{project.id}?token={token}")
    assert resp.status_code == 200, resp.text[:200]
    assert "text/csv" in resp.headers["content-type"]
    header = resp.headers["content-disposition"]
    header.encode("latin-1")  # the regression: a non-latin-1 header cannot even encode
    assert header.startswith("attachment;")
    expected = f"backlog_{project.name.replace(' ', '_').lower()}.csv"
    star = header.split("filename*=UTF-8''", 1)[1]
    assert urllib.parse.unquote(star) == expected
    fallback = header.split(";")[1].strip()  # filename="..." — ASCII-safe
    assert fallback.startswith('filename="')
    assert all(ord(c) < 128 for c in fallback)


def test_export_kpis_csv_arabic_project_rfc5987(client, db, auth_user):
    """An Arabic + double-quoted project name exports 200: the quote cannot
    break the header syntax and the Unicode name rides filename* intact."""
    from app.models.kpi import KPI
    from app.services.auth import create_access_token

    tenant, user, project, _ = _world(db, auth_user, 'مشروع "الهجرة" 🎯')
    db.add(KPI(
        tenant_id=tenant.id, project_id=project.id,
        name="رضا العملاء", target_value="50", current_value="40",
    ))
    db.commit()

    token = create_access_token({"sub": str(user.id)})
    resp = client.get(f"/api/export/kpis/{project.id}?token={token}")
    assert resp.status_code == 200, resp.text[:200]
    header = resp.headers["content-disposition"]
    header.encode("latin-1")  # parses as latin-1 — no UnicodeEncodeError, no broken syntax
    assert header.startswith("attachment;")
    expected = f"kpis_{project.name.replace(' ', '_').lower()}.csv"
    star = header.split("filename*=UTF-8''", 1)[1]
    assert urllib.parse.unquote(star) == expected
    fallback = header.split(";")[1].strip()
    assert all(ord(c) < 128 for c in fallback)
    inner = fallback.split('filename="', 1)[1].rstrip('"')
    assert '"' not in inner  # quotes stripped from the fallback


# ── P1 — report email: the HTML part must escape the draft ───────────────


def test_report_email_html_escapes_stored_payload(client, db, auth_user, monkeypatch):
    """A draft carrying an HTML payload renders escaped in the HTML part —
    a title like '<img src=x onerror=…>' must be text in webmail, never
    live HTML (stored XSS via email)."""
    from app.routers import reports as reports_router

    tenant, user, project, _ = _world(db, auth_user, "Escape P")

    captured = {}

    def fake_send_email(db=None, tenant_id=None, to_email=None, subject="", body="", html=""):
        captured.update({"to": to_email, "subject": subject, "body": body, "html": html})
        return True

    monkeypatch.setattr(reports_router, "send_email", fake_send_email)

    payload = '<img src=x onerror=alert(1)>'
    resp = client.post(
        f"/api/projects/{project.id}/reports/send",
        json={"markdown": f"# تقرير الحالة {payload}"},
    )
    assert resp.status_code == 201, resp.text[:200]
    assert "&lt;img src=x onerror=alert(1)&gt;" in captured["html"]
    assert "<img" not in captured["html"]
    # the plain-text part keeps the draft verbatim
    assert payload in captured["body"]


# ── P2 — SMTP: utf-8 MIME (the us-ascii default silently dropped emails) ─


class _FakeSMTP:
    sent_messages: list = []

    def __init__(self, host, port, timeout=None):
        self.host, self.port = host, port

    def starttls(self):
        pass

    def login(self, user, password):
        pass

    def sendmail(self, from_addr, to_addrs, msg_string):
        _FakeSMTP.sent_messages.append(msg_string)

    def quit(self):
        pass


def test_smtp_utf8_mime_arabic_body_and_subject(monkeypatch):
    """An Arabic/emoji body + subject constructs and sends as utf-8 MIME:
    the us-ascii MIMEText default raised UnicodeEncodeError inside
    msg.as_string(), swallowed into a silent sent: false."""
    from app.config import settings
    from app.services.email import send_email

    monkeypatch.setattr(settings, "resend_api_key", None)
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_user", "mailer")
    monkeypatch.setattr(settings, "smtp_password", "secret")
    monkeypatch.setattr(smtplib, "SMTP", _FakeSMTP)
    _FakeSMTP.sent_messages = []

    subject = "تقرير المشروع 🚀"
    text_body = "مرحبا بالعالم"
    html_body = "<p>مرحبا بالعالم</p>"

    sent = send_email(to_email="stake@pmo.test", subject=subject, body=text_body, html=html_body)

    assert sent is True, "the send must succeed — no UnicodeEncodeError swallowed"
    msg = email_lib.message_from_string(_FakeSMTP.sent_messages[-1])

    # Subject: RFC 2047 utf-8 encoded-word, decoding back to the Arabic subject
    raw_subject = msg["Subject"]
    assert "utf-8" in raw_subject.lower()
    decoded = "".join(
        part.decode(charset or "utf-8") if isinstance(part, bytes) else part
        for part, charset in decode_header(raw_subject)
    )
    assert decoded == subject

    # Parts: utf-8 charset, bodies decode back byte-identical
    plain = next(p for p in msg.walk() if p.get_content_type() == "text/plain")
    html_part = next(p for p in msg.walk() if p.get_content_type() == "text/html")
    assert plain.get_content_charset() == "utf-8"
    assert html_part.get_content_charset() == "utf-8"
    assert plain.get_payload(decode=True).decode("utf-8") == text_body
    assert html_part.get_payload(decode=True).decode("utf-8") == html_body


# ── P3 — upload_proof: chunked read aborts at the cap ────────────────────


class _CountingSpool:
    """A file-like object that counts every byte actually read."""

    def __init__(self, size):
        self._remaining = size
        self.bytes_read = 0

    def read(self, n=-1):
        if n == -1:
            n = self._remaining
        take = min(n, self._remaining)
        self._remaining -= take
        self.bytes_read += take
        return b"x" * take


def _proof_item(db, auth_user):
    from app.models.backlog_item import BacklogItem

    tenant, user, project, _ = _world(db, auth_user, "Proof P")
    item = BacklogItem(tenant_id=tenant.id, project_id=project.id, title="Proof item", status="Draft")
    db.add(item)
    db.commit()
    db.refresh(item)
    return tenant, user, item


def test_upload_proof_chunked_read_aborts_early(db, auth_user):
    """The 10 MB check happens DURING the read: an oversized upload is
    rejected after ~10 MB read instead of being fully buffered (the old
    path read the WHOLE file before checking)."""
    from fastapi import HTTPException

    from app.routers.proofs import _PROOF_CHUNK, _PROOF_MAX_SIZE, upload_proof

    tenant, user, item = _proof_item(db, auth_user)

    spool = _CountingSpool(_PROOF_MAX_SIZE + 5 * _PROOF_CHUNK)
    fake = SimpleNamespace(content_type="image/png", size=None, file=spool)
    with pytest.raises(HTTPException) as excinfo:
        upload_proof(item.id, "big proof", file=fake, file_url=None,
                     db=db, current_user=user, current_tenant=tenant)
    assert excinfo.value.status_code == 400
    # aborted at the cap — it never buffered the whole upload
    assert spool.bytes_read > _PROOF_MAX_SIZE  # the cap actually triggered
    assert spool.bytes_read <= _PROOF_MAX_SIZE + _PROOF_CHUNK

    # A declared size already over the cap is rejected unread
    fast_spool = _CountingSpool(0)
    fake2 = SimpleNamespace(content_type="image/png", size=_PROOF_MAX_SIZE + 1, file=fast_spool)
    with pytest.raises(HTTPException) as excinfo2:
        upload_proof(item.id, "declared big", file=fake2, file_url=None,
                     db=db, current_user=user, current_tenant=tenant)
    assert excinfo2.value.status_code == 400
    assert fast_spool.bytes_read == 0


def test_upload_proof_api_rejects_oversized_400(client, db, auth_user):
    """An 11 MB upload through the API is a 400, not a buffer."""
    from app.routers.proofs import _PROOF_MAX_SIZE

    _, _, item = _proof_item(db, auth_user)
    resp = client.post(
        f"/api/backlog/{item.id}/proofs",
        data={"title": "too big"},
        files={"file": ("big.png", b"x" * (_PROOF_MAX_SIZE + 1), "image/png")},
    )
    assert resp.status_code == 400
    assert "too large" in resp.json()["detail"]


def test_upload_proof_small_file_still_saves(client, db, auth_user):
    """The chunked read keeps normal uploads working (201 + a proof row)."""
    from app.models.proof import ItemProof

    _, _, item = _proof_item(db, auth_user)
    resp = client.post(
        f"/api/backlog/{item.id}/proofs",
        data={"title": "small proof"},
        files={"file": ("ok.png", _PNG_BYTES, "image/png")},
    )
    assert resp.status_code == 201, resp.text[:200]
    assert db.query(ItemProof).filter(ItemProof.item_id == item.id).count() == 1


# ── P2 — gate Role lookup is tenant-scoped ───────────────────────────────


def test_gate_role_lookup_scoped_to_tenant(db, auth_user):
    """A same-named Role in ANOTHER tenant is not picked for the gate: the
    unscoped lookup auto-assigned the other tenant's role row (and with it
    a cross-tenant assignee)."""
    from app.models.approval import ApprovalStep
    from app.models.role import Role
    from app.models.role_assignment import RoleAssignment
    from app.models.tenant import Tenant
    from app.models.user import User
    from app.routers.releases import _create_phase_approval
    from app.services.auth import hash_password
    from app.services.lifecycle import get_effective_lifecycle, release_gate

    tenant_a, owner = auth_user["tenant"], auth_user["user"]
    _, _, project, release = _world(db, auth_user, "Gate P", release_name="Launch", release_status="Planning")

    tenant_b = Tenant(name="Cross Tenant", slug="cross-tenant", plan="free", status="active")
    db.add(tenant_b)
    db.commit()
    db.refresh(tenant_b)

    eff = get_effective_lifecycle(db, tenant_a.id, getattr(project, "project_type", None))
    gate_role, _, _ = release_gate(release.status, eff)

    # Roles are per-tenant registries: BOTH tenants can carry the gate role.
    # Tenant B's row exists FIRST and carries an assignment row pointing at
    # tenant B's user ON THIS project (the corrupted-lookup scenario the old
    # unscoped .first() happily consumed). Tenant A's row has no assignment.
    other_role = Role(name=gate_role, tenant_id=tenant_b.id, description="cross-tenant row")
    db.add(other_role)
    db.commit()
    db.refresh(other_role)
    own_role = Role(name=gate_role, tenant_id=tenant_a.id, description="this tenant's row")
    db.add(own_role)
    db.commit()
    db.refresh(own_role)
    outsider = User(
        email="outsider@pmo.test", name="Outsider",
        hashed_password=hash_password("Passw0rd!123"),
        system_role="member", active_tenant_id=tenant_b.id,
    )
    db.add(outsider)
    db.commit()
    db.refresh(outsider)
    db.add(RoleAssignment(
        tenant_id=tenant_a.id, user_id=outsider.id,
        role_id=other_role.id, project_id=project.id,
    ))
    db.commit()

    result = _create_phase_approval(db, release, owner, tenant_a.id)
    assert result is not None
    step = db.query(ApprovalStep).filter(ApprovalStep.request_id == result["id"]).first()
    assert step.role_name == gate_role
    # the cross-tenant role row was NOT picked — the step stays unassigned
    assert step.approver_id is None


# ── static guards — the fixes cannot silently regress ────────────────────


def test_static_i18n_guards_in_place():
    notif = NOTIFICATIONS_PY.read_text()
    assert notif.count("_csv_content_disposition(filename)") == 2, "both CSV exports must use the RFC 5987 helper"
    assert 'Content-Disposition": f"attachment' not in notif, "no raw filename may ride a header"

    email_src = EMAIL_PY.read_text()
    assert 'MIMEText(text_body, "plain", "utf-8")' in email_src
    assert 'MIMEText(html_body, "html", "utf-8")' in email_src
    assert 'Header(subject, "utf-8")' in email_src
    assert "logger.exception" in email_src, "SMTP failures must be surfaced in the logs"

    reports = REPORTS_PY.read_text()
    assert "escape(body)" in reports, "the HTML part must escape the draft"

    proofs = PROOFS_PY.read_text()
    assert "file.file.read(_PROOF_CHUNK)" in proofs, "the upload must stream in chunks"
    assert "data = file.file.read()" not in proofs, "no whole-file buffer before the size check"
