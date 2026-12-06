"""Unit tests for native bcrypt password hashing and verification."""
import pytest

from services.password import hash_password, verify_password


@pytest.fixture(autouse=True)
def setup_db():
    yield


def test_hash_and_verify_round_trip():
    hashed = hash_password("GenFlow2026!")
    assert hashed.startswith("$2b$")
    assert verify_password("GenFlow2026!", hashed) is True
    assert verify_password("wrong-password", hashed) is False


def test_long_password_over_72_bytes_does_not_raise():
    long_pw = "A" * 100
    hashed = hash_password(long_pw)
    assert verify_password(long_pw, hashed) is True
    assert verify_password("B" * 100, hashed) is False


def test_malformed_or_empty_hash_returns_false():
    assert verify_password("secret", "") is False
    assert verify_password("", "$2b$12$invalid") is False
    assert verify_password("secret", "not-a-bcrypt-hash") is False
