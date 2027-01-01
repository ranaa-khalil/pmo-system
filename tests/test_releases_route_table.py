"""Static pin for the releases router split — the full route table (2026-11-29).

The releases module is an AGGREGATOR (app/routers/releases.py) that includes
the sub-routers (release_crud / release_docs / release_signoff) in the
original registration order. FastAPI resolves include_router lazily:
the aggregator's .routes holds _IncludedRouter wrappers whose
``original_router`` is the sub-router — walking them in order and
enumerating each sub-router's own routes with its ``prefix`` is the same
resolution the router performs at request time, so the flattened table is
pinned with the TRUE registration order (the OpenAPI paths dict groups by
path and cannot express it for shared paths). Any path/method/status/
handler/tag/order drift in the releases family fails here.
"""
from fastapi import FastAPI
from fastapi.routing import APIRoute

from app.routers import releases

# The original app/routers/releases.py registration order (captured from the
# pre-split tree; byte-identical after the split).
EXPECTED_ROUTES = [
    ("POST", "/api/projects/{project_id}/releases", 201, "create_release"),
    ("GET", "/api/projects/{project_id}/releases", 200, "list_releases"),
    ("GET", "/api/releases/{release_id}", 200, "get_release"),
    ("PUT", "/api/releases/{release_id}", 200, "update_release"),
    ("POST", "/api/releases/{release_id}/advance", 200, "advance_phase"),
    ("POST", "/api/releases/{release_id}/freeze-scope", 200, "freeze_scope"),
    ("POST", "/api/releases/{release_id}/send-back", 200, "send_back"),
    ("DELETE", "/api/releases/{release_id}", 204, "delete_release"),
    ("POST", "/api/releases/{release_id}/items/{backlog_item_id}", 201, "add_item_to_release"),
    ("DELETE", "/api/releases/{release_id}/items/{backlog_item_id}", 204, "remove_item_from_release"),
    ("GET", "/api/projects/{project_id}/releases/drift", 200, "release_drift_radar"),
    ("GET", "/api/projects/{project_id}/releases/next-version", 200, "get_next_version"),
    ("POST", "/api/releases/{release_id}/generate-notes", 200, "generate_release_notes"),
    ("GET", "/api/releases/{release_id}/download-notes", 200, "download_release_notes"),
    ("POST", "/api/releases/{release_id}/share", 200, "share_release_notes"),
    ("GET", "/api/releases/{release_id}/signoff-pdf", 200, "download_signoff_pdf"),
]

HTTP_METHODS = ("get", "post", "put", "delete", "patch")


def _release_route_rows() -> list[tuple]:
    """(method, path, primary status, handler name) in true registration order.

    Each element of releases.router.routes is either an _IncludedRouter
    wrapper (lazy include — ``original_router`` is the sub-router, whose
    routes carry prefix-less paths) or an already-copied APIRoute (eager
    include, full paths). Both shapes resolve to the same flattened table.
    """
    rows = []
    for wrapped in releases.router.routes:
        sub = getattr(wrapped, "original_router", None) or wrapped
        for route in sub.routes:
            if not isinstance(route, APIRoute):
                continue
            # route.path already carries the sub-router's /api prefix (this
            # FastAPI applies APIRouter.prefix at route-creation time)
            # route.status_code is None for the default-200 routes (the
            # include applies the 200 default) — normalize for the pin
            status = route.status_code if route.status_code is not None else 200
            for method in sorted(route.methods):
                rows.append((method, route.path, status,
                             route.endpoint.__name__, list(route.tags)))
    return rows


def test_releases_route_table_is_byte_identical():
    """Same paths, methods, status codes, handler names, tags, and
    registration order as the pre-split releases.py — a 1-row diff fails."""
    rows = _release_route_rows()
    assert len(rows) == len(EXPECTED_ROUTES), (
        f"expected {len(EXPECTED_ROUTES)} release routes, got {len(rows)}: {rows}"
    )
    for got, expected in zip(rows, EXPECTED_ROUTES, strict=True):
        method, path, status, name, tags = got
        e_method, e_path, e_status, e_name = expected
        assert (method, path, status) == (e_method, e_path, e_status), (
            f"route drift: got {(method, path, status)}, expected {(e_method, e_path, e_status)}"
        )
        assert name == e_name, f"handler drift: got {name!r}, expected {e_name!r}"
        assert tags == ["releases"], f"tag drift on {name}"


def test_openapi_serves_exactly_the_pinned_table():
    """The public OpenAPI serialization shows exactly the pinned (method,
    path) pairs, each tagged releases (order-insensitive — the paths dict
    groups by path)."""
    tmp = FastAPI()
    tmp.include_router(releases.router)
    spec = tmp.openapi()
    got = set()
    for path, ops in spec["paths"].items():
        for method, op in ops.items():
            if method in HTTP_METHODS:
                assert op.get("tags") == ["releases"], f"tag drift on {path}"
                got.add((method.upper(), path))
    expected = {(m, p) for m, p, *_ in EXPECTED_ROUTES}
    assert got == expected, f"openapi drift: missing {expected - got}, extra {got - expected}"


def test_main_still_routes_every_release_path():
    """app/main.py's include of the aggregator resolves through the lazy
    include — every pinned route is served by the real app. An unauthenticated
    probe must reach the route (401 from the auth/token gate today), never 404
    (unrouted)."""
    from fastapi.testclient import TestClient

    from app.main import app

    client = TestClient(app)
    for method, path, _status, _name in EXPECTED_ROUTES:
        resp = client.request(method, path)
        assert resp.status_code != 404, f"{method} {path} is not routed by the app"
