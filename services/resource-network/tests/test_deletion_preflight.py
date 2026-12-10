"""Deletion preflight: accepted bookings block; pending ones are counted separately."""
import uuid

from app.models import BookingRequest

from tests.conftest import make_token

_NAMESPACE = uuid.UUID("12345678-1234-5678-1234-567812345678")


def _id(value: str) -> str:
    return str(uuid.uuid5(_NAMESPACE, value))


def _seed_booking(client, *, owner_id, contractor_id, status):
    with client.test_session_local() as db:
        db.add(
            BookingRequest(
                resource_id=str(uuid.uuid4()),
                owner_id=owner_id,
                contractor_id=contractor_id,
                status=status,
            )
        )
        db.commit()


def test_owner_preflight_counts_accepted_and_pending_only(client):
    owner_id = _id("delete-owner")
    contractor_id = _id("delete-contractor")
    _seed_booking(client, owner_id=owner_id, contractor_id=contractor_id, status="accepted")
    _seed_booking(client, owner_id=owner_id, contractor_id=contractor_id, status="pending")
    _seed_booking(client, owner_id=owner_id, contractor_id=contractor_id, status="completed")
    token = make_token("delete-owner", "resource_owner")

    response = client.get(
        f"/v1/bookings/deletion-check/{owner_id}?role=resource_owner",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "user_id": owner_id,
        "active_booking_count": 1,
        "pending_booking_count": 1,
    }


def test_contractor_preflight_is_scoped_to_the_contractor(client):
    owner_id = _id("delete-owner-2")
    contractor_id = _id("delete-contractor-2")
    _seed_booking(client, owner_id=owner_id, contractor_id=contractor_id, status="accepted")
    token = make_token("delete-contractor-2", "contractor")

    response = client.get(
        f"/v1/bookings/deletion-check/{contractor_id}?role=contractor",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json()["active_booking_count"] == 1
    assert response.json()["pending_booking_count"] == 0


def test_customer_preflight_returns_zero(client):
    customer_id = _id("delete-customer")
    token = make_token("delete-customer", "customer")
    response = client.get(
        f"/v1/bookings/deletion-check/{customer_id}?role=customer",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    assert response.json()["active_booking_count"] == 0
    assert response.json()["pending_booking_count"] == 0


def test_user_cannot_check_another_users_bookings(client):
    target_id = _id("another-owner")
    token = make_token("not-the-owner", "resource_owner")
    response = client.get(
        f"/v1/bookings/deletion-check/{target_id}?role=resource_owner",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 403


def test_admin_can_check_target_users_bookings(client):
    owner_id = _id("admin-check-owner")
    contractor_id = _id("admin-check-contractor")
    _seed_booking(client, owner_id=owner_id, contractor_id=contractor_id, status="pending")
    token = make_token("admin-delete-check", "admin")
    response = client.get(
        f"/v1/bookings/deletion-check/{owner_id}?role=resource_owner",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    assert response.json()["pending_booking_count"] == 1
