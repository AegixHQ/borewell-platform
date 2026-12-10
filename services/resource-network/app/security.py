import os

import jwt

# Verification-only, same as quotation service - platform-spine is the only
# issuer (RFC 0001 section 5). Must share the same JWT_SECRET value.
# F-03: no insecure fallback - service refuses to start without this.
# Tests set it via os.environ.setdefault() in conftest.py before importing.
JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = "HS256"


def decode_access_token(token: str) -> dict:
    return jwt.decode(
        token,
        JWT_SECRET,
        algorithms=[JWT_ALGORITHM],
        # A validly-signed token missing any of these is malformed: reject it here
        # rather than letting a KeyError surface later as a 500, and never
        # accept a token that cannot expire.
        options={"require": ["exp", "sub", "role", "iat"]},
    )
