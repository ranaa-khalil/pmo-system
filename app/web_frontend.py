"""Serves the design-built frontend (web/out, a static Next.js export).

Every non-API path maps to its exported page:
  /                      → index.html
  /projects              → projects.html
  /projects/<id>         → projects/_.html  (one shell page; the id is read from the address)
  /_next/..., /icon.svg  → the file itself
Unknown paths get the 404 page.
"""
import base64
import hashlib
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse

OUT = Path(__file__).resolve().parent.parent / "web" / "out"
# Routes with an id in the address: their shell page is exported as "_".
DYNAMIC = [("projects",), ("clients",), ("admin", "tenants"), ("reports", "sent")]

router = APIRouter(include_in_schema=False)
_INLINE = re.compile(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.S)


@lru_cache(maxsize=256)
def _csp(path: str, mtime: float) -> str:
    """A strict policy for one exported page: only its own inline scripts (by hash) and same-origin files."""
    html = Path(path).read_text(encoding="utf-8")
    hashes = sorted({"'sha256-" + base64.b64encode(hashlib.sha256(m.encode("utf-8")).digest()).decode() + "'" for m in _INLINE.findall(html)})
    return (
        "default-src 'self'; "
        f"script-src 'self' {' '.join(hashes)}; "
        "style-src 'self' 'unsafe-inline'; "
        "font-src 'self' data:; "
        "img-src 'self' data: blob: https:; "
        "connect-src 'self'; "
        "frame-ancestors 'self'; "
        "base-uri 'self'; form-action 'self'"
    )


def _resolve(path: str) -> Path | None:
    clean = path.strip("/")
    if not clean:
        return OUT / "index.html"
    if ".." in clean.split("/"):
        return None
    direct = OUT / clean
    if direct.is_file():
        return direct
    html = OUT / f"{clean}.html"
    if html.is_file():
        return html
    index = OUT / clean / "index.html"
    if index.is_file():
        return index
    parts = clean.split("/")
    for prefix in DYNAMIC:
        n = len(prefix)
        if tuple(parts[:n]) != prefix or len(parts) <= n:
            continue
        rest = parts[n + 1:]
        if not rest:
            # /projects/<id> → _.html; its data file /projects/<id>.txt → _.txt
            name = "_.txt" if parts[n].endswith(".txt") else "_.html"
            cand = OUT.joinpath(*prefix, name)
        else:
            cand = OUT.joinpath(*prefix, "_", *rest)
        if cand.is_file():
            return cand
    return None


@router.api_route("/{path:path}", methods=["GET", "HEAD"])
def serve(path: str, request: Request):
    if path.startswith("api/") or path == "api":
        raise HTTPException(404)
    f = _resolve(path)
    if f is None:
        nf = OUT / "404.html"
        if nf.is_file():
            return HTMLResponse(nf.read_text(encoding="utf-8"), status_code=404, headers={"Content-Security-Policy": _csp(str(nf), nf.stat().st_mtime)})
        raise HTTPException(404)
    headers = {}
    if "/_next/static/" in str(f):
        headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif f.suffix == ".html":
        headers["Cache-Control"] = "no-cache"
        headers["Content-Security-Policy"] = _csp(str(f), f.stat().st_mtime)
    return FileResponse(f, headers=headers)
