"""Tiny Redis-backed fixed-window rate limiter for auth endpoints.

Fail-open by design: if Redis is unavailable the calls degrade to "allow"
rather than locking every user out (availability beats this best-effort
protection, and CI/dev run without Redis). Counters are per-key (e.g. per
identifier / phone) and auto-expire, so a legitimate user is unblocked after
the window even without a successful login.
"""
import logging

import redis.asyncio as aioredis

from config import settings

logger = logging.getLogger(__name__)


def _client():
    return aioredis.from_url(settings.redis_url, decode_responses=True)


async def too_many(key: str, limit: int) -> bool:
    """True when the failure count for `key` has reached `limit`."""
    try:
        r = _client()
        async with r:
            n = await r.get(key)
            return n is not None and int(n) >= limit
    except Exception as e:  # noqa: BLE001 — never let the limiter break login
        logger.warning("rate limit check skipped (redis unavailable): %s", e)
        return False


async def record_failure(key: str, window: int) -> None:
    """Increment the failure counter, (re)arming its expiry on first hit."""
    try:
        r = _client()
        async with r:
            n = await r.incr(key)
            if n == 1:
                await r.expire(key, window)
    except Exception as e:  # noqa: BLE001
        logger.warning("rate limit record skipped (redis unavailable): %s", e)


async def clear(key: str) -> None:
    """Reset the counter (called after a successful auth)."""
    try:
        r = _client()
        async with r:
            await r.delete(key)
    except Exception:  # noqa: BLE001
        pass
