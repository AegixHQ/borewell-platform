import pytest

from app import deps
from app.security import create_access_token
from app.token_revocation import TokenRevocationUnavailable
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials


def _credentials(user_id="00000000-0000-0000-0000-000000000123"):
    return HTTPAuthorizationCredentials(
        scheme="Bearer",
        credentials=create_access_token(user_id, "customer"),
    )


def test_current_claims_rejects_revoked_session(monkeypatch):
    monkeypatch.setattr(deps, "is_token_revoked", lambda _user_id, _iat: True)

    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())

    assert exc.value.status_code == 401
    assert exc.value.detail["code"] == "TOKEN_REVOKED"


def test_current_claims_fails_closed_when_revocation_store_is_down(monkeypatch):
    def unavailable(_user_id, _iat):
        raise TokenRevocationUnavailable("offline")

    monkeypatch.setattr(deps, "is_token_revoked", unavailable)

    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())

    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "AUTH_REVOCATION_UNAVAILABLE"


def test_current_claims_allows_active_session(monkeypatch):
    monkeypatch.setattr(deps, "is_token_revoked", lambda _user_id, _iat: False)

    claims = deps.get_current_claims(_credentials())

    assert claims["role"] == "customer"
    assert claims["sub"] == "00000000-0000-0000-0000-000000000123"
