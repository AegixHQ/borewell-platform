import pytest
import redis

from app import token_revocation


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.expiries = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value, ex):
        self.values[key] = value
        self.expiries[key] = ex


def test_revoke_user_tokens_records_timestamp_with_expiry(monkeypatch):
    store = FakeRedis()
    monkeypatch.setattr(token_revocation, "_get_client", lambda: store)

    token_revocation.revoke_user_tokens("user-123", ttl_seconds=900)

    key = f"{token_revocation.REVOCATION_KEY_PREFIX}user-123"
    assert store.expiries[key] == 900
    assert token_revocation.is_token_revoked("user-123", 1) is True
    assert token_revocation.is_token_revoked("another-user", 1) is False
    assert token_revocation.is_token_revoked("user-123", float(store.values[key]) + 1) is False


def test_revocation_rejects_invalid_user_or_ttl():
    with pytest.raises(ValueError):
        token_revocation.revoke_user_tokens("", ttl_seconds=60)
    with pytest.raises(ValueError):
        token_revocation.revoke_user_tokens("user-123", ttl_seconds=0)


def test_revocation_store_errors_are_not_treated_as_active(monkeypatch):
    class BrokenRedis:
        def get(self, _key):
            raise redis.ConnectionError("redis unavailable")

        def set(self, *_args, **_kwargs):
            raise redis.ConnectionError("redis unavailable")

    monkeypatch.setattr(token_revocation, "_get_client", lambda: BrokenRedis())

    with pytest.raises(token_revocation.TokenRevocationUnavailable):
        token_revocation.is_token_revoked("user-123", 1)
    with pytest.raises(token_revocation.TokenRevocationUnavailable):
        token_revocation.revoke_user_tokens("user-123")
