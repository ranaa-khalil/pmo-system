"""FastAPI application entry point."""
import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.responses import Response

import app.models  # noqa: F401 — register all models
from app.config import settings
from app.database import SessionLocal
from app.middleware import QuotaHeaderMiddleware, RateLimitMiddleware, SecurityHeadersMiddleware, SubdomainMiddleware
from app.migrate import run_migrations
from app.routers import (
    agents,
    ai,
    analytics,
    api_keys,
    approvals,
    artifacts,
    auth,
    backlog,
    clients,
    comments,
    custom_roles,
    dashboard,
    decisions,
    engagements,
    forms,
    github_sync,
    guest_links,
    infrastructure,
    item_types,
    lifecycle,
    mcp,
    notifications,
    officer,
    personas,
    planning,
    platform_admin,
    platform_console,
    portal,
    portal_actions,
    preferences,
    projects,
    proofs,
    releases,
    reports,
    reports_catalog,
    risks,
    share,
    slack,
    stakeholders,
    tags,
    tenant,
    time_entries,
    today,
    user_tasks,
    users_admin,
    views,
)

logger = logging.getLogger("app.main")

# Startup migration is compatibility-only and skipped when the deployment
# runs migrations through the dedicated k8s PreSync job
# (PMO_SKIP_STARTUP_MIGRATION=true). The job (`python -m app.migrate`,
# equivalent to run_migrations) is the single controlled migration path.
if not settings.skip_startup_migration:
    run_migrations()

import logging as _logging  # noqa: E402

# App logs (emails sent, refused changes, errors) reach the console / Render logs.
if not _logging.getLogger().handlers:
    _logging.basicConfig(level=_logging.INFO, format="%(levelname)s %(name)s: %(message)s")

app = FastAPI(
    title=settings.app_name,
    description="Project Management Office system for Obelion",
    version="0.1.0",
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None if settings.is_production else "/redoc",
    openapi_url=None if settings.is_production else "/openapi.json",
)

# Serve static files (JS/CSS) locally — no CDN dependency.
#
# Cache-Control is set on a StaticFiles subclass (get_response override),
# NOT via @app.middleware("http"). A BaseHTTPMiddleware wraps every response
# in a background streaming task; for Starlette's FileResponse/StaticFiles
# that desyncs the declared Content-Length from the bytes actually written,
# which intermittently truncates file-served assets (observed: the Obelion
# logo SVGs came back 0 bytes while JS/CSS of similar size were fine) —
# surfacing to users as "corrupted logo / blank page". Setting the header
# directly on the FileResponse keeps the response a plain stream.
static_path = Path(__file__).parent / "static"
if static_path.exists():
    class _CachedStaticFiles(StaticFiles):
        async def get_response(self, path: str, scope) -> Response:
            response = await super().get_response(path, scope)
            # Versioned URLs (?v=...) → long-lived immutable; new code always
            # ships under a fresh query string. Unversioned → short revalidate
            # so a stale copy can't survive a deploy.
            qs = scope.get("query_string", b"")
            if b"v=" in qs:
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            else:
                response.headers["Cache-Control"] = "public, max-age=300, must-revalidate"
            return response

    app.mount("/static", _CachedStaticFiles(directory=str(static_path)), name="static")

# Serve uploaded files (tenant logos, etc.)
uploads_path = Path(__file__).parent.parent / "uploads"
uploads_path.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(uploads_path)), name="uploads")

# CORS — restrict in production; explicit origin allowlist in development.
# The dev branch previously used allow_origins=["*"] WITH credentials, which
# Starlette implements by REFLECTING any request origin — effectively an
# open CORS policy even in dev (a malicious site gets credentialed reads).
def _dev_cors_origins() -> list[str]:
    origins = {
        settings.app_url,
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://localhost:3000",
        "http://localhost:5173",
    }
    return sorted(o for o in origins if o)


if settings.is_production:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.app_url],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_dev_cors_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

# Add middleware (order matters: subdomain → security → rate limit → quota)
app.add_middleware(SubdomainMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(QuotaHeaderMiddleware)
app.add_middleware(RateLimitMiddleware)

# Register API routers
app.include_router(auth.router)
app.include_router(tenant.router)
app.include_router(users_admin.router)
app.include_router(clients.router)
app.include_router(projects.router)
app.include_router(planning.router)
app.include_router(backlog.router)
app.include_router(forms.router)
app.include_router(approvals.router)
app.include_router(artifacts.router)
app.include_router(dashboard.router)
app.include_router(today.router)
app.include_router(stakeholders.router)
app.include_router(releases.router)
app.include_router(user_tasks.router)
app.include_router(views.router)
app.include_router(time_entries.router)
app.include_router(slack.router)
app.include_router(comments.router)
app.include_router(tags.router)
app.include_router(preferences.router)
app.include_router(agents.router)
app.include_router(reports.router)
app.include_router(reports_catalog.router)
app.include_router(platform_admin.router)
app.include_router(platform_console.router)
app.include_router(platform_console.announce_router)
app.include_router(custom_roles.router)
app.include_router(item_types.router)
app.include_router(proofs.router)
app.include_router(mcp.router)
app.include_router(guest_links.router)
app.include_router(guest_links.public_router)
app.include_router(share.router)
app.include_router(share.public_router)
app.include_router(personas.router)
app.include_router(notifications.router)
app.include_router(ai.router)
app.include_router(lifecycle.router)
app.include_router(risks.router)
app.include_router(github_sync.router)
app.include_router(api_keys.router)
app.include_router(analytics.router)
app.include_router(decisions.router)
app.include_router(engagements.router)
app.include_router(infrastructure.router)
app.include_router(portal.router)
app.include_router(portal.mgmt_router)
app.include_router(portal_actions.portal_router)
app.include_router(portal_actions.team_router)

# Officer beat (R1: the rules run; ADR-02)
app.include_router(officer.router)

# The design-built frontend's API (sign-in + saved data)
from app.routers import app_v2  # noqa: E402

app.include_router(app_v2.router)


@app.on_event("startup")
def start_officer_beat():
    """Start the officer beat scheduler (ADR-02). Idempotent; PMO_SCHEDULER_ENABLED=0 disables."""
    # The old screens' background jobs (rules sweep, morning brief, digests) read the
    # old tables, which the design-built frontend no longer writes. Off unless asked for.
    import os

    if os.getenv("PMO_LEGACY_JOBS") != "1":
        return
    from app.worker import start_scheduler

    start_scheduler()


@app.on_event("shutdown")
def stop_officer_beat():
    from app.worker import shutdown_scheduler

    shutdown_scheduler()


def ensure_safe_production_secret() -> None:
    """Fail fast: a production deploy must never boot with the default secret.

    Tokens minted with the default secret key are forgeable by anyone who
    has seen the source (they can sign a valid JWT for any user id). Raising
    at startup keeps a misconfigured production deploy (PMO_ENV=production,
    no PMO_SECRET_KEY) from serving at all.
    """
    if settings.is_production and settings.has_default_secret:
        raise RuntimeError(
            "Refusing to start: PMO_ENV=production with the default PMO_SECRET_KEY — "
            "tokens minted with the default secret are forgeable. Set a strong "
            "PMO_SECRET_KEY before deploying."
        )


@app.on_event("startup")
def auto_seed_on_startup():
    """Auto-seed the database on first run / each deploy on ephemeral filesystems."""
    # Production safety checks
    ensure_safe_production_secret()  # raises: production can never boot forgeable
    if settings.is_production and settings.debug:
        logger.warning("⚠️  DEBUG is True in production! Set PMO_DEBUG=false in .env.")

    # Seed guard: production deployments must never auto-seed demo data,
    # even on an empty database (PMO_AUTO_SEED=false from Vault).
    if not settings.auto_seed:
        logger.info("Auto-seed disabled (PMO_AUTO_SEED=false) — skipping seed.")
        return

    from app.models.user import User
    db = SessionLocal()
    try:
        if db.query(User).count() == 0:
            logger.info("No users found — running seed...")
            from app.seed import seed
            seed()
            logger.info("Seed complete.")
        else:
            logger.info("Database already has data — skipping seed.")
    except Exception as e:
        logger.error(f"Auto-seed error: {e}")
    finally:
        db.close()


@app.on_event("startup")
async def start_rate_limiter_cleanup():
    """Periodically prune the in-memory rate limiter to prevent memory growth.

    Sliding-window buckets accumulate one key per unique tenant/IP; without a
    sweep they are never freed. Runs every 10 minutes in the background.
    """
    import asyncio

    from app.middleware.rate_limit import rate_limiter

    async def _cleanup_loop():
        while True:
            await asyncio.sleep(600)
            try:
                rate_limiter.cleanup()
            except Exception as e:  # pragma: no cover — never kill the loop
                logger.warning(f"Rate limiter cleanup error: {e}")
            try:
                from app.routers.auth import cleanup_login_lockouts

                cleanup_login_lockouts()
            except Exception as e:  # pragma: no cover — never kill the loop
                logger.warning(f"Login lockout cleanup error: {e}")

    asyncio.create_task(_cleanup_loop())


@app.get("/health")
def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "app": settings.app_name}


# The design-built frontend (web/out). Registered last: it answers every non-API path.
from app.web_frontend import router as web_router  # noqa: E402

app.include_router(web_router)
