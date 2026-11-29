"""Release API router — the AGGREGATOR of the releases family.

The former 1,914-line god-module was split by subdomain into sibling modules
(the route bodies are a VERBATIM move — same paths, methods, status codes,
response models, dependency wiring, and registration order):

- app/routers/release_crud.py — project release CRUD + gate-path advance +
  item links + drift radar + next-version
- app/routers/release_docs.py — release notes (markdown/DOCX) + share
- app/routers/release_signoff.py — the sign-off PDF
- app/routers/release_gates.py — gate computation + approval-chain helpers (no routes)
- app/routers/_releases_shared.py — the release-advance side effects (item sync + forms)

This module keeps the `router` object app/main.py includes (include order
below preserves the original registration order) and re-exports the family's
helpers so every `from app.routers.releases import X` path stays valid.
The full route table is pinned by tests/test_releases_route_table.py.
"""
from fastapi import APIRouter

from app.routers import release_crud, release_docs, release_signoff
from app.routers._releases_shared import (
    PHASE_FORM_MAP,
    _auto_generate_form_for_phase,
    _get_or_create_form_template,
    _sync_release_items_to_phase,
)
from app.routers.release_crud import (
    _CYCLE_COLORS,
    CANCELLED,
    add_item_to_release,
    advance_phase,
    create_release,
    delete_release,
    get_next_version,
    get_release,
    list_releases,
    release_drift_radar,
    remove_item_from_release,
    update_release,
)
from app.routers.release_docs import (
    _build_docx,
    _build_release_notes,
    _get_signoffs,
    download_release_notes,
    generate_release_notes,
    share_release_notes,
)
from app.routers.release_gates import (
    _compute_phase_gates,
    _create_phase_approval,
    _is_checklist_item_satisfied,
    _release_readiness_signals,
    _seed_gate_checklist,
)
from app.routers.release_signoff import (
    _UNICODE_FONT_CANDIDATES,
    _build_signoff_pdf,
    _pdf_safe_text,
    _register_unicode_font,
    _signoff_fallback_pdf,
    _unicode_font_cache,
    _unicode_font_path,
    _unicode_supported_chars,
    download_signoff_pdf,
)

# The sub-routers carry the /api prefix + the releases tag; the include order
# preserves the original route registration order (path-conflict resolution
# depends on it — /releases/{id}/gates/... style paths vs /releases/{id}/...).
router = APIRouter()
router.include_router(release_crud.router)
router.include_router(release_docs.router)
router.include_router(release_signoff.router)

__all__ = [
    # constants
    "CANCELLED",
    "PHASE_FORM_MAP",
    "_CYCLE_COLORS",
    "_UNICODE_FONT_CANDIDATES",
    # route handlers
    "add_item_to_release",
    "advance_phase",
    "create_release",
    "delete_release",
    "download_release_notes",
    "download_signoff_pdf",
    "generate_release_notes",
    "get_next_version",
    "get_release",
    "list_releases",
    "release_drift_radar",
    "remove_item_from_release",
    "share_release_notes",
    "update_release",
    # helpers — release gates & approval chain
    "_compute_phase_gates",
    "_create_phase_approval",
    "_is_checklist_item_satisfied",
    "_release_readiness_signals",
    "_seed_gate_checklist",
    # helpers — release-advance side effects & forms
    "_auto_generate_form_for_phase",
    "_get_or_create_form_template",
    "_sync_release_items_to_phase",
    # helpers — release docs
    "_build_docx",
    "_build_release_notes",
    "_get_signoffs",
    # helpers — sign-off PDF
    "_build_signoff_pdf",
    "_pdf_safe_text",
    "_register_unicode_font",
    "_signoff_fallback_pdf",
    "_unicode_font_cache",
    "_unicode_font_path",
    "_unicode_supported_chars",
]
