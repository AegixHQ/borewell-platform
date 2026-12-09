def test_register_creates_user_and_returns_token(client):
    resp = client.post(
        "/v1/auth/register",
        json={"email": "customer@example.com", "password": "supersecret123", "role": "customer"},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["role"] == "customer"
    assert body["access_token"]


def test_register_duplicate_email_rejected(client):
    payload = {"email": "dupe@example.com", "password": "supersecret123", "role": "customer"}
    first = client.post("/v1/auth/register", json=payload)
    assert first.status_code == 201
    second = client.post("/v1/auth/register", json=payload)
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "EMAIL_TAKEN"


def test_contractor_registration_waits_for_admin_approval(client):
    registered = client.post(
        "/v1/auth/register",
        json={"email": "a@example.com", "password": "supersecret123", "role": "contractor"},
    )
    assert registered.status_code == 202
    assert registered.json()["application_status"] == "pending"
    assert "access_token" not in registered.json()

    login = client.post(
        "/v1/auth/login", json={"email": "a@example.com", "password": "supersecret123"}
    )
    assert login.status_code == 403
    assert login.json()["error"]["code"] == "CONTRACTOR_PENDING_APPROVAL"

    from app.bootstrap import ensure_user
    with client.test_session_local() as db:
        ensure_user(db, "admin@example.com", "admin-password-123", "admin")
    admin_login = client.post(
        "/v1/auth/login",
        json={"email": "admin@example.com", "password": "admin-password-123"},
    )
    admin = admin_login.json()["access_token"]
    headers = {"Authorization": f"Bearer {admin}"}
    applications = client.get("/v1/admin/contractor-applications", headers=headers)
    assert applications.status_code == 200
    user_id = applications.json()[0]["user_id"]
    approved = client.post(
        f"/v1/admin/contractor-applications/{user_id}/approve", headers=headers
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "active"

    login = client.post(
        "/v1/auth/login", json={"email": "a@example.com", "password": "supersecret123"}
    )
    assert login.status_code == 200
    assert login.json()["role"] == "contractor"



def test_contractor_application_can_be_rejected(client):
    registered = client.post(
        "/v1/auth/register",
        json={"email": "reject-me@example.com", "password": "supersecret123", "role": "contractor"},
    )
    assert registered.status_code == 202

    from app.bootstrap import ensure_user

    with client.test_session_local() as db:
        ensure_user(db, "admin-reject@example.com", "admin-password-123", "admin")
    admin = client.post(
        "/v1/auth/login",
        json={"email": "admin-reject@example.com", "password": "admin-password-123"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {admin}"}
    applications = client.get("/v1/admin/contractor-applications", headers=headers)
    application = next(
        item for item in applications.json() if item["email"] == "reject-me@example.com"
    )
    rejected = client.post(
        f"/v1/admin/contractor-applications/{application['user_id']}/reject",
        headers=headers,
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"

    login = client.post(
        "/v1/auth/login",
        json={"email": "reject-me@example.com", "password": "supersecret123"},
    )
    assert login.status_code == 403
    assert login.json()["error"]["code"] == "CONTRACTOR_APPLICATION_REJECTED"


def test_login_wrong_password_rejected(client):
    client.post(
        "/v1/auth/register",
        json={"email": "b@example.com", "password": "supersecret123", "role": "customer"},
    )
    login_payload = {"email": "b@example.com", "password": "wrongpassword"}
    resp = client.post("/v1/auth/login", json=login_payload)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_resource_owner_can_register_and_login(client):
    # 4th role. Registration/login working is the whole scope of this
    # addition right now - it does NOT grant access to any service's data
    # endpoints yet. See the isolation tests in quotation/resource-network/
    # payments-data for proof every existing endpoint still rejects it.
    register_resp = client.post(
        "/v1/auth/register",
        json={
            "email": "rigowner@example.com",
            "password": "supersecret123",
            "role": "resource_owner",
        },
    )
    assert register_resp.status_code == 201
    assert register_resp.json()["role"] == "resource_owner"

    login_resp = client.post(
        "/v1/auth/login", json={"email": "rigowner@example.com", "password": "supersecret123"}
    )
    assert login_resp.status_code == 200
    assert login_resp.json()["role"] == "resource_owner"


def test_protected_endpoint_without_token_rejected(client):
    resp = client.get("/v1/jobs")
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "MISSING_TOKEN"


def test_protected_endpoint_with_garbage_token_rejected(client):
    resp = client.get("/v1/jobs", headers={"Authorization": "Bearer not-a-real-token"})
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_TOKEN"
