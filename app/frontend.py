"""
PMO System — Frontend UI
A clean, modern single-page app served by FastAPI.
Uses Tailwind CSS + Alpine.js for reactivity.
"""
import secrets
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

router = APIRouter(tags=["ui"])

templates = Jinja2Templates(directory=str(Path(__file__).parent / "templates"))


def _index_response(request: Request):
    """The SPA shell — one template for every app route (screens 02/03/05).

    The SPA boots and initFromURL() picks the view from the real path
    (/tasks, /decisions, /projects/{id}…), so every route is shareable
    without a page reload.
    """
    # Get tenant branding from subdomain middleware (if any)
    branding = getattr(request.state, "tenant_branding", None) or {}
    tenant_slug = getattr(request.state, "tenant_slug", None) or ""

    # Per-response CSP nonce — strict CSP: every <script> in the shell carries
    # nonce="{{ csp_nonce }}"; inline/eval are NOT allowed globally.
    nonce = secrets.token_urlsafe(16)
    request.state.csp_nonce = nonce

    response = templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "tenant_branding": branding,
            "tenant_slug": tenant_slug,
            "csp_nonce": nonce,
        },
    )
    # Prevent browser caching — always serve the latest version
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    response.headers["X-PMO-Version"] = datetime.now().strftime("%Y%m%d%H%M%S")
    return response


# App routes (screens 02/03/05): real URL paths for the workspace views.
# /projects/{id}/{tab} fall through to the SPA — the project hash deep-link
# (#/p/{id}/{tab}) opens the project once data loads.
@router.get("/", response_class=HTMLResponse)
async def dashboard(request: Request):
    """Main dashboard page — SPA entry point."""
    return _index_response(request)


@router.get("/home", response_class=HTMLResponse)
@router.get("/login", response_class=HTMLResponse)
@router.get("/portal", response_class=HTMLResponse)
@router.get("/tasks", response_class=HTMLResponse)
@router.get("/work", response_class=HTMLResponse)
@router.get("/roadmap", response_class=HTMLResponse)
@router.get("/decisions", response_class=HTMLResponse)
@router.get("/reports", response_class=HTMLResponse)
@router.get("/projects", response_class=HTMLResponse)
@router.get("/projects/{project_id}", response_class=HTMLResponse)
@router.get("/projects/{project_id}/{tab}", response_class=HTMLResponse)
@router.get("/clients", response_class=HTMLResponse)
@router.get("/team", response_class=HTMLResponse)
@router.get("/profile", response_class=HTMLResponse)
@router.get("/settings", response_class=HTMLResponse)
@router.get("/docs", response_class=HTMLResponse)
@router.get("/dashboard", response_class=HTMLResponse)
@router.get("/admin", response_class=HTMLResponse)
@router.get("/admin/tenants", response_class=HTMLResponse)
@router.get("/admin/plans", response_class=HTMLResponse)
@router.get("/admin/users", response_class=HTMLResponse)
@router.get("/admin/roles", response_class=HTMLResponse)
@router.get("/admin/reporting", response_class=HTMLResponse)
@router.get("/admin/audit", response_class=HTMLResponse)
@router.get("/admin/settings", response_class=HTMLResponse)
async def app_page(request: Request, project_id: int | None = None, tab: str | None = None):
    """Workspace routes — the SPA resolves the view from the path."""
    return _index_response(request)


@router.get("/guest/approval/{token}", response_class=HTMLResponse)
async def guest_approval_page(request: Request, token: str):
    """Public guest approval page — tokenized link, no login."""
    nonce = secrets.token_urlsafe(16)
    request.state.csp_nonce = nonce
    response = templates.TemplateResponse(
        request=request,
        name="guest_approval.html",
        context={"csp_nonce": nonce, "token": token},
    )
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


@router.get("/share/{token}", response_class=HTMLResponse)
async def share_view_page(request: Request, token: str):
    """Public read-only shared view — tokenized link, optional password."""
    nonce = secrets.token_urlsafe(16)
    request.state.csp_nonce = nonce
    response = templates.TemplateResponse(
        request=request,
        name="share_view.html",
        context={"csp_nonce": nonce, "token": token},
    )
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


@router.get("/dev/components", response_class=HTMLResponse)
async def dev_components(request: Request):
    """Hidden design-system page: every base component in both themes.

    Not in the navigation — reached by URL only. Pure static markup (no
    Alpine): the component classes render from tokens.css + components.css.
    """
    nonce = secrets.token_urlsafe(16)
    request.state.csp_nonce = nonce
    response = templates.TemplateResponse(
        request=request,
        name="dev_components.html",
        context={"csp_nonce": nonce},
    )
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


@router.get("/api/branding")
async def get_branding(request: Request):
    """Public endpoint returning tenant branding for the current subdomain."""
    branding = getattr(request.state, "tenant_branding", None)
    if branding:
        return branding
    return {"slug": "", "name": "", "logo_url": "", "primary_color": "", "app_name": "", "hide_powered_by": False}
