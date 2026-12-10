import os
import time

import redis


REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
REVOCATION_KEY_PREFIX = "auth:revoked:"
DEFAULT_TOKEN_TTL_SECONDS = max(60, int(os.getenv("JWT_EXPIRY_MINUTES", "60")) * 60)
_client = None


class TokenRevocationUnavailable(Exception):
    """Raised when shared revocation state cannot be checked or updated."""


def _get_client():
    global _client
    if _client is None:
        _client = redis.Redis.from_url(
            REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
        )
    return _client


def is_token_revoked(user_id: str, issued_at: int | float) -> bool:
    try:
        revoked_at = _get_client().get(f"{REVOCATION_KEY_PREFIX}{user_id}")
    except redis.RedisError as exc:
        raise TokenRevocationUnavailable("Shared token revocation store is unavailable.") from exc
    return revoked_at is not None and float(issued_at) <= float(revoked_at)


def revoke_user_tokens(user_id: str, ttl_seconds: int = DEFAULT_TOKEN_TTL_SECONDS) -> None:
    if not user_id or ttl_seconds < 1:
        raise ValueError("A user ID and positive TTL are required.")
    try:
        _get_client().set(
            f"{REVOCATION_KEY_PREFIX}{user_id}",
            repr(time.time()),
            ex=ttl_seconds,
        )
    except redis.RedisError as exc:
        raise TokenRevocationUnavailable("Shared token revocation store is unavailable.") from exc
