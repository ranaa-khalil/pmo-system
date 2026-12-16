"""Shared display-code helpers (handoff 18 item codes, e.g. PNU-12)."""


def item_code(project_name: str, item_id: int) -> str:
    """Project key + item id (e.g. PNU-12) — same format as the app."""
    words = (project_name or "").split()
    if words and len(words[0]) >= 2 and words[0].isupper():
        key = words[0][:5]
    else:
        key = "".join(w[0] for w in words if w).upper()[:3] or "ITEM"
    return f"{key}-{item_id}"
