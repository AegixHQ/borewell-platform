import uuid
from decimal import Decimal

from tests.conftest import DEFAULT_JOB_ID, access_denied_fetcher, make_token, not_found_fetcher

CUST_TOKEN = make_token("cust-1", "customer")


def _payment_payload(**overrides):
    payload = {
        "job_id": DEFAULT_JOB_ID,
        "quotation_id": str(uuid.uuid4()),
        "amount": 95450.0,
        "idempotency_key": str(uuid.uuid4()),
    }
    payload.update(overrides)
    return payload


def test_customer_can_create_payment_for_approved_quotation(client):
    resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["status"] == "pending"
    # amount is now a numeric string on the wire (Decimal, not float - see
    # app/schemas.py), compared via Decimal rather than against a hardcoded
    # string so this actually verifies precision, not just formatting.
    assert Decimal(body["amount"]) == Decimal("95450.00")


def test_contractor_cannot_create_payment(client):
    token = make_token("contractor-1", "contractor")
    resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 403


def test_duplicate_idempotency_key_returns_same_payment_not_a_new_one(client):
    key = str(uuid.uuid4())
    payload = _payment_payload(idempotency_key=key)

    first = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    second = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["payment_id"] == second.json()["payment_id"]

    # FR-PAY-03, verified by counting actual rows, not just comparing IDs.
    listing = client.get("/v1/payments", headers={"Authorization": f"Bearer {CUST_TOKEN}"})
    matching = [p for p in listing.json() if p["payment_id"] == first.json()["payment_id"]]
    assert len(matching) == 1


def test_duplicate_idempotency_key_still_results_in_exactly_one_completed_payment(client):
    # SRS section 11's exact wording: "...results in exactly one
    # `completed` payment record" - not just "one record" (the test above
    # never advances past 'pending', since confirm is admin-only). This is
    # the literal criterion: submit twice, confirm, count completed rows.
    key = str(uuid.uuid4())
    payload = _payment_payload(idempotency_key=key)

    first = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    second = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert first.json()["payment_id"] == second.json()["payment_id"]
    payment_id = first.json()["payment_id"]

    admin_token = make_token("admin-fr-pay", "admin")
    confirm_resp = client.post(
        f"/v1/payments/{payment_id}/confirm", headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert confirm_resp.status_code == 200
    assert confirm_resp.json()["status"] == "completed"

    # A third submission with the same key, after confirmation, must still
    # not create a second row - idempotency doesn't stop applying once a
    # payment moves past 'pending'.
    third = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert third.status_code == 201
    assert third.json()["payment_id"] == payment_id

    listing = client.get("/v1/payments", headers={"Authorization": f"Bearer {CUST_TOKEN}"})
    completed = [p for p in listing.json() if p["status"] == "completed"]
    assert len(completed) == 1
    assert completed[0]["payment_id"] == payment_id



def test_missing_idempotency_key_rejected(client):
    payload = _payment_payload()
    del payload["idempotency_key"]
    resp = client.post(
        "/v1/payments", json=payload, headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 422


def test_unapproved_quotation_rejects_payment(client_factory):
    c = client_factory(status="draft", total_estimate=95450.0)
    resp = c.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "QUOTATION_NOT_APPROVED"


def test_amount_mismatch_rejects_payment(client_factory):
    c = client_factory(status="approved", total_estimate=95450.0)
    resp = c.post(
        "/v1/payments",
        json=_payment_payload(amount=1.0),
        headers={"Authorization": f"Bearer {CUST_TOKEN}"},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "AMOUNT_MISMATCH"


def test_amount_matching_to_the_paisa_is_accepted_not_a_float_near_miss(client_factory):
    """Regression test for the Payment.amount Float->Numeric fix. 0.1 + 0.2
    != 0.3 in float; a quotation total and a payment amount that are
    genuinely equal to the paisa must not be rejected (or, in the other
    direction, a genuinely different amount must not slip through) just
    because both went through float arithmetic somewhere upstream. This is
    the specific case a "just check total_estimate == 95450.0" assertion
    would not catch - see test_customer_can_create_payment_for_approved_quotation
    for the happy-path check this one is deliberately narrower than."""
    c = client_factory(status="approved", total_estimate=Decimal("10000.30"))
    resp = c.post(
        "/v1/payments",
        json=_payment_payload(amount=10000.30),
        headers={"Authorization": f"Bearer {CUST_TOKEN}"},
    )
    assert resp.status_code == 201
    assert Decimal(resp.json()["amount"]) == Decimal("10000.30")


def test_amount_one_paisa_off_is_still_rejected(client_factory):
    """The inverse of the above: a one-paisa difference must still be a
    real mismatch, not swallowed by Decimal comparison being 'too loose'."""
    c = client_factory(status="approved", total_estimate=Decimal("10000.30"))
    resp = c.post(
        "/v1/payments",
        json=_payment_payload(amount=10000.31),
        headers={"Authorization": f"Bearer {CUST_TOKEN}"},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "AMOUNT_MISMATCH"


def test_get_own_payment(client):
    create_resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    payment_id = create_resp.json()["payment_id"]
    resp = client.get(
        f"/v1/payments/{payment_id}", headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 200


def test_other_customer_cannot_view_payment(client):
    create_resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    payment_id = create_resp.json()["payment_id"]
    other_token = make_token("cust-2", "customer")
    resp = client.get(
        f"/v1/payments/{payment_id}", headers={"Authorization": f"Bearer {other_token}"}
    )
    assert resp.status_code == 403


def test_admin_can_confirm_payment(client):
    create_resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    payment_id = create_resp.json()["payment_id"]
    admin_token = make_token("admin-1", "admin")
    resp = client.post(
        f"/v1/payments/{payment_id}/confirm", headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "completed"


def test_customer_cannot_confirm_own_payment(client):
    create_resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    payment_id = create_resp.json()["payment_id"]
    resp = client.post(
        f"/v1/payments/{payment_id}/confirm", headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 403


def test_admin_can_fail_payment(client):
    create_resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    payment_id = create_resp.json()["payment_id"]
    admin_token = make_token("admin-2", "admin")
    resp = client.post(
        f"/v1/payments/{payment_id}/fail", headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "failed"


def test_resource_owner_cannot_create_payment(client):
    token = make_token("rigowner-1", "resource_owner")
    resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 403


# ---------- F-06 regression tests ----------


def test_job_id_quotation_id_mismatch_rejects_payment(client):
    resp = client.post(
        "/v1/payments",
        json=_payment_payload(job_id=str(uuid.uuid4())),  # doesn't match DEFAULT_JOB_ID
        headers={"Authorization": f"Bearer {CUST_TOKEN}"},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "JOB_QUOTATION_MISMATCH"


def test_quotation_not_found_returns_404_not_502(client_factory):
    c = client_factory(fetcher=not_found_fetcher)
    resp = c.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "QUOTATION_NOT_FOUND"


def test_quotation_access_denied_returns_403_not_502(client_factory):
    # Proves the cascade from F-01: if quotation service 403s the
    # forwarded token, payments-data surfaces a real 403, not 502.
    c = client_factory(fetcher=access_denied_fetcher)
    resp = c.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "FORBIDDEN"


def test_new_payment_creation_is_suspended_when_feature_is_off(client, monkeypatch):
    monkeypatch.setenv("PAYMENTS_ENABLED", "0")
    resp = client.post(
        "/v1/payments", json=_payment_payload(), headers={"Authorization": f"Bearer {CUST_TOKEN}"}
    )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "PAYMENTS_SUSPENDED"
