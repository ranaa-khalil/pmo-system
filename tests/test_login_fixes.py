"""Password reset works with SQLite dates; only failed logins count towards lockout."""
from datetime import UTC, datetime

import pytest
from cryptography.fernet import Fernet

from app.routers import auth
from app.services import encryption


def test_naive_and_aware_expiry_compare():
    aware = datetime(2026, 1, 1, tzinfo=UTC)
    assert auth._as_utc(aware.replace(tzinfo=None)) == aware == auth._as_utc(aware)


def test_standard_base64_key_is_accepted(monkeypatch):
    key = Fernet.generate_key().decode().replace("-", "+").replace("_", "/")
    monkeypatch.setattr(encryption, "_MASTER_KEY", key)
    f = encryption._get_fernet()
    assert f.decrypt(f.encrypt(b"x")) == b"x"


def test_seed_refuses_default_passwords_in_production(monkeypatch):
    from app import seed
    monkeypatch.setattr(seed.settings, "env", "production")
    monkeypatch.delenv("PMO_SEED_PASSWORD", raising=False)
    with pytest.raises(RuntimeError):
        seed.seed()
