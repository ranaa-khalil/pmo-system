"""Bugs found by the staging test plan run (rows 2.10, 8.9, 6.8)."""
from app.models.user import User
from app.services.auth import hash_password


def test_deactivated_account_cannot_sign_in(db, anon_client):
    db.add(User(email="temp.test@example.com", name="Temp", hashed_password=hash_password("Welcome2026"),
                system_role="team_member", is_active=False))
    db.commit()
    r = anon_client.post("/api/auth/login", json={"email": "temp.test@example.com", "password": "Welcome2026"})
    assert r.status_code == 403
    assert "deactivated" in r.json()["detail"]


def test_wrong_password_on_deactivated_account_stays_generic(db, anon_client):
    db.add(User(email="temp2.test@example.com", name="Temp", hashed_password=hash_password("Welcome2026"),
                system_role="team_member", is_active=False))
    db.commit()
    r = anon_client.post("/api/auth/login", json={"email": "temp2.test@example.com", "password": "nope-nope"})
    assert r.status_code == 401


def test_client_decision_notifies_gate_approvers_or_admins():
    import inspect

    from app.routers import portal_actions
    src = inspect.getsource(portal_actions.apply_release_decision)
    assert "extra_ids=approvers" in src
    assert 'TenantMembership.role.in_(("owner", "admin"))' in src
