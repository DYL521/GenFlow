"""Native bcrypt password hashing compatible with existing passlib $2b$ hashes."""
import bcrypt

_BCRYPT_MAX_BYTES = 72


def hash_password(password: str) -> str:
    """Hash a UTF-8 password with bcrypt (matching bcrypt 4.x 72-byte behavior)."""
    raw = password.encode("utf-8")[:_BCRYPT_MAX_BYTES]
    return bcrypt.hashpw(raw, bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash."""
    if not password or not password_hash:
        return False
    try:
        raw = password.encode("utf-8")[:_BCRYPT_MAX_BYTES]
        return bcrypt.checkpw(raw, password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False
