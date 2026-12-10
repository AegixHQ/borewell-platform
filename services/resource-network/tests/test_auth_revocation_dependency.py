import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from app import deps
from app.security import decode_access_token
from app.token_revocation import TokenRevocationUnavailable

import jwt
import time
import os


def _credentials():
    token = jwt.encode(
        {"sub": "00000000-0000-0000-0000-000000000123", "role": "customer", "exp": int(time.time()) + 600},
        os.environ["JWT_SECRET"],
        algorithm="HS256",
    )
    return HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)


def test_revoked_accounts_are_rejected(monkeypatch):
    monkeypatch.setattr(deps, "is_user_revoked", lambda _user_id: True)
    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())
    assert exc.value.status_code == 401
    assert exc.value.detail["code"] == "ACCOUNT_DEACTIVATED"


def test_revocation_store_outage_fails_closed(monkeypatch):
    def unavailable(_user_id):
        raise TokenRevocationUnavailable("offline")
    monkeypatch.setattr(deps, "is_user_revoked", unavailable)
    with pytest.raises(HTTPException) as exc:
        deps.get_current_claims(_credentials())
    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "AUTH_REVOCATION_UNAVAILABLE"


def test_active_accounts_remain_usable(monkeypatch):
    monkeypatch.setattr(deps, "is_user_revoked", lambda _user_id: False)
    claims = deps.get_current_claims(_credentials())
    assert claims["sub"] == "00000000-0000-0000-0000-000000000123"
