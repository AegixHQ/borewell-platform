import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Float, Numeric, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy import false as sa_false

from app.database import Base

# INR money columns - same MONEY convention as quotation service (Bug 2 fix).
# Decimal stored as Numeric(12,2), serialized as a string on the wire.
MONEY = Numeric(precision=12, scale=2)

ROLES = ("customer", "contractor", "admin", "resource_owner")
# Roles anyone may pick at self-registration. "admin" is deliberately absent:
# it is created only via app/bootstrap.py. (Tokens and DB rows still carry
# the full ROLES set - this narrows what the public endpoint will grant.)
PUBLIC_ROLES = ("customer", "contractor", "resource_owner")
JOB_STATUSES = (
    "lead", "site_location", "requirement", "estimation", "price_calculation",
    "quotation", "customer_approval", "booking", "resource_allocation",
    "drilling", "progress", "completion", "payment", "service_history",
)


def new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=new_uuid)
    email = Column(String, unique=True, nullable=False, index=True)
    phone = Column(String, nullable=True)
    password_hash = Column(String, nullable=False)
    role = Column(SAEnum(*ROLES, name="user_role"), nullable=False)
    approval_status = Column(String(16), nullable=False, default="active", server_default="active")
    # Google's stable account ID ("sub"), set the first time this user signs
    # in with Google. Null for accounts that have only ever used a password.
    google_sub = Column(String, unique=True, nullable=True, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Job(Base):
    __tablename__ = "jobs"

    id = Column(String(36), primary_key=True, default=new_uuid)
    customer_id = Column(String(36), nullable=False, index=True)
    contractor_id = Column(String(36), nullable=True, index=True)
    location_lat = Column(Float, nullable=False)
    location_lng = Column(Float, nullable=False)
    job_type = Column(String, nullable=False)
    status = Column(SAEnum(*JOB_STATUSES, name="job_status"), nullable=False, default="lead")
    # Walk-in: a customer who came to the contractor in person and has no
    # account. The contractor created the job; customer_id is a fresh id with
    # no users row (nobody can sign in as it), and the contractor acts for the
    # customer on this job only - see quotation/payments-data. The name and
    # phone live here because there is no users row to hold them.
    walk_in = Column(Boolean, nullable=False, default=False, server_default=sa_false())
    customer_name = Column(String(100), nullable=True)
    customer_phone = Column(String(20), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class JobCompletion(Base):
    """Written once at job completion (FR-TRACK-03/04, BR-04, BR-05).
    Never updated - altering a completion record would destroy the audit
    trail (BR-04: "both are stored, never overwritten").
    """
    __tablename__ = "job_completions"

    id = Column(String(36), primary_key=True, default=new_uuid)
    job_id = Column(String(36), nullable=False, unique=True, index=True)
    # Geometry
    actual_depth_ft = Column(Float, nullable=False)
    depth_overage_ft = Column(Float, nullable=False, default=0.0)
    # Financials - MONEY type (Numeric) not Float for the same reason as
    # quotation and payments-data: these values will be compared and
    # displayed as exact INR figures. Float on a money column is Bug 2.
    actual_cost = Column(MONEY, nullable=False)
    quoted_total = Column(MONEY, nullable=False)
    variance = Column(MONEY, nullable=False)
    depth_overage_charge = Column(MONEY, nullable=False, default=0)
    completed_at = Column(
        DateTime,
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class PaymentReceipt(Base):
    """Remembers that payments-data announced payment.completed for a job.

    Redis pub/sub is fire-and-forget and the customer normally pays long
    before the job reaches "completion", so the event cannot be acted on when
    it arrives. This row is what lets the job advance to "payment" later,
    once its completion record exists (BR-03), without losing the event.
    One row per job: redelivered events are no-ops.
    """
    __tablename__ = "payment_receipts"

    id = Column(String(36), primary_key=True, default=new_uuid)
    job_id = Column(String(36), nullable=False, unique=True, index=True)
    received_at = Column(
        DateTime,
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
