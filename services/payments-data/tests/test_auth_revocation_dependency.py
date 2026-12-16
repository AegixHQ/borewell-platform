import os
import time

import jwt
import pytest

from app import deps
from app.token_revocation import TokenRevocationUnavailable

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials


def _credentials():
    token = jwt.encode(
        {
            "sub": "00000000-0000-0000-0000-000000000123",
            "role": "customer",
            "iat": int(time.time()),
            "exp": int(time.time()) + 600,
        },
        os.environ["JWT_SECRET"],
        algorithm="HS256",
    )
    return HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)


def test_revoked_sessions_are_rejected(monkeypatch):
    monkeypatch.setattr(deps, "is_token_revoked", lambda _user_id, _iat: True)
    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())
    assert exc.value.status_code == 401
    assert exc.value.detail["code"] == "TOKEN_REVOKED"


def test_revocation_store_outage_fails_closed(monkeypatch):
    def unavailable(_user_id, _iat):
        raise TokenRevocationUnavailable("offline")
    monkeypatch.setattr(deps, "is_token_revoked", unavailable)
    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())
    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "AUTH_REVOCATION_UNAVAILABLE"


def test_active_sessions_remain_usable(monkeypatch):
    monkeypatch.setattr(deps, "is_token_revoked", lambda _user_id, _iat: False)
    claims = deps.get_current_claims(_credentials())
    assert claims["sub"] == "00000000-0000-0000-0000-000000000123"
