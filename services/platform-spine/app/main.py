import logging
import os
import secrets
import time
import uuid
from contextlib import asynccontextmanager
from decimal import ROUND_HALF_UP, Decimal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import (
    bootstrap,
    events,
    google_auth,
    models,
    payment_consumer,
    quotation_client,
    schemas,
)
from app.database import get_db
from app.deps import require_role
from app.hardening import BodySizeLimitMiddleware, api_docs_kwargs, metrics_guard
from app.job_state_machine import InvalidTransitionError, validate_transition
from app.logging_config import configure_logging
from app.ratelimit import login_rate_limit, register_rate_limit
from app.security import (
    DUMMY_PASSWORD_HASH,
    create_access_token,
    hash_password,
    verify_password,
)
from app.token_revocation import TokenRevocationUnavailable, revoke_user_tokens

configure_logging()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    # Real event consumer - see app/payment_consumer.py's module docstring
    # for the full design rationale. Starting this here (not at import
    # time) means importing app.main in tests never spins up a background
    # thread/Redis connection unintentionally - it only starts when the
    # app itself actually starts (including under TestClient's `with`
    # form, which does trigger this - confirmed by running the real test
    # suite, not assumed).
    payment_consumer.start()
    payment_consumer.close_completed_jobs_without_payment()
    # Create the first admin out-of-band (no-op unless both env vars are set) -
    # public registration cannot create one. See app/bootstrap.py.
    bootstrap.bootstrap_admin_from_env()
    yield


app = FastAPI(
    title="platform-spine",
    version="0.1.0",
    description="Identity/RBAC, Job Orchestration state machine, Notifications, Gateway routing",
    lifespan=_lifespan,
    **api_docs_kwargs(),
)

_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "ALLOWED_ORIGINS", "http://localhost:5173,http://localhost:5174,http://localhost:5175"
    ).split(",")
    if o.strip()
]
app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Trace-Id"],
)
# minimum_size=500 (Starlette's own default, not overridden) - below that,
# gzip's own overhead can exceed what it saves, so small responses (most
# error bodies, a single-resource GET) pass through uncompressed, which is
# correct. PRD section 8: "customer request flow works over basic mobile
# data" - this is a real, free win for that constraint on the larger
# payloads (job lists, quotations with line items) that actually benefit.
app.add_middleware(GZipMiddleware)

# include_in_schema=False - this endpoint is deliberately NOT in
# packages/contracts/openapi/platform-spine.yaml. It's not part of this
# service's business API (no auth, no role check, not something a
# frontend ever calls) - it's operational surface for Prometheus only,
# scraped from inside the Docker network (see docker-compose.prod.yml's
# prometheus service). Putting it in the contract would make
# tools/contract-check/ flag every other service's identical /metrics
# endpoint as "undeclared" forever, for an endpoint that was never meant
# to be declared business API in the first place.
Instrumentator().instrument(app).expose(
    app, include_in_schema=False, dependencies=[Depends(metrics_guard)]
)

# Schema is managed by Alembic (`alembic upgrade head`), not by the app.
# The app deliberately does NOT call Base.metadata.create_all() - relying on
# implicit table creation is what breaks the first time migrations and model
# code drift apart. See services/platform-spine/README.md.


# ---------- shared error format (RFC 0001 section 5 / SRS section 8) ----------


def _error_body(code: str, message: str, request: Request) -> dict:
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    return {"error": {"code": code, "message": message, "trace_id": trace_id}}


@app.middleware("http")
async def add_trace_id(request: Request, call_next):
    request.state.trace_id = str(uuid.uuid4())
    start = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:
        # Anything that escapes the route or a dependency (a DB outage in
        # get_db, say) used to bypass this middleware entirely: Starlette
        # answered with a bare 500 and nothing was logged here. Log the real
        # traceback server-side, keyed by trace_id, and return the shared
        # error format with NO internals - the client gets only the trace_id
        # to quote to support.
        logger.exception(
            "request.failed method=%s path=%s",
            request.method,
            request.url.path,
            extra={"trace_id": request.state.trace_id},
        )
        response = JSONResponse(
            status_code=500,
            content=_error_body(
                "INTERNAL_ERROR",
                "An unexpected error occurred. Quote the trace_id if you contact support.",
                request,
            ),
        )
    duration_ms = round((time.monotonic() - start) * 1000, 2)
    response.headers["X-Trace-Id"] = request.state.trace_id
    # One line per request, INFO for anything under 500 (expected 4xx
    # included - a customer hitting a validation error isn't a service
    # problem), WARNING for 5xx (this service's own bug, worth a human
    # noticing at a glance while scrolling raw logs). extra={} is how
    # trace_id reaches JsonFormatter (see logging_config.py) without
    # changing every existing logger.info("...", x) call site's %s-style
    # signature elsewhere in this file - this is the one new call site,
    # not a rewrite of the rest.
    level = logging.WARNING if response.status_code >= 500 else logging.INFO
    logger.log(
        level,
        "request.completed method=%s path=%s status=%s duration_ms=%s",
        request.method,
        request.url.path,
        response.status_code,
        duration_ms,
        extra={"trace_id": request.state.trace_id},
    )
    return response


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    detail = exc.detail
    if isinstance(detail, dict) and "code" in detail:
        code, message = detail["code"], detail["message"]
    else:
        code, message = "ERROR", str(detail)
    return JSONResponse(
        status_code=exc.status_code,
        content=_error_body(code, message, request),
        headers=getattr(exc, "headers", None),  # e.g. Retry-After on 429
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content=_error_body("VALIDATION_ERROR", str(exc.errors()), request),
    )


# ---------- health ----------


@app.get("/healthz")
def healthz():
    """Liveness check - does the process respond at all."""
    return {"status": "ok"}


@app.get("/readyz")
def readyz(db: Session = Depends(get_db)):
    """Readiness check - can we actually reach the database."""
    db.execute(text("SELECT 1"))
    return {"status": "ready"}


# ---------- auth (FR-AUTH-01 .. FR-AUTH-04) ----------


def _user_by_email(db: Session, email: str) -> models.User | None:
    return db.query(models.User).filter(func.lower(models.User.email) == email.lower()).first()


def _require_role_open_for_signup(role: str) -> None:
    if role == "contractor" and os.getenv("ALLOW_PUBLIC_CONTRACTOR_REGISTRATION", "1") == "0":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CONTRACTOR_REGISTRATION_CLOSED",
                "message": "Contractor accounts are created by the platform administrator.",
            },
        )


@app.post(
    "/v1/auth/register",
    response_model=schemas.TokenResponse,
    status_code=201,
    dependencies=[Depends(register_rate_limit)],
    responses={202: {"description": "Contractor application submitted; no access token is issued"}},
)
def register(payload: schemas.RegisterRequest, db: Session = Depends(get_db)):
    # A contractor can see every customer's jobs and payments (the MVP data model
    # is single-contractor), so once the pilot contractor exists, public
    # sign-up for that role must be closed: ALLOW_PUBLIC_CONTRACTOR_REGISTRATION=0.
    # New contractors are then created by an operator: python -m app.bootstrap create-user.
    _require_role_open_for_signup(payload.role)
    existing = _user_by_email(db, payload.email)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_TAKEN", "message": "An account with this email already exists."},
        )
    user = models.User(
        email=payload.email,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role=payload.role,
        approval_status="pending" if payload.role == "contractor" else "active",
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_TAKEN", "message": "An account with this email already exists."},
        )
    db.refresh(user)
    if user.role == "contractor":
        return JSONResponse(
            status_code=202,
            content={
                "application_status": "pending",
                "message": "Your contractor application is awaiting admin approval.",
            },
        )
    token = create_access_token(str(user.id), user.role)
    return schemas.TokenResponse(access_token=token, role=user.role)


@app.post(
    "/v1/auth/login",
    response_model=schemas.TokenResponse,
    dependencies=[Depends(login_rate_limit)],
)
def login(payload: schemas.LoginRequest, db: Session = Depends(get_db)):
    user = _user_by_email(db, payload.email)
    # Always spend one bcrypt check, even for an email with no account. Without
    # this an unknown email answered in ~1 ms and a known one in ~280 ms, which
    # tells an attacker exactly which emails are registered.
    password_ok = verify_password(
        payload.password, user.password_hash if user else DUMMY_PASSWORD_HASH
    )
    if not user or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_CREDENTIALS", "message": "Email or password is incorrect."},
        )
    if user.role == "contractor" and user.approval_status != "active":
        code = (
            "CONTRACTOR_APPLICATION_REJECTED"
            if user.approval_status == "rejected"
            else "CONTRACTOR_PENDING_APPROVAL"
        )
        message = (
            "This contractor application was rejected."
            if user.approval_status == "rejected"
            else "Your contractor application is awaiting admin approval."
        )
        raise HTTPException(status_code=403, detail={"code": code, "message": message})
    token = create_access_token(str(user.id), user.role)
    return schemas.TokenResponse(access_token=token, role=user.role)


@app.post(
    "/v1/auth/google",
    response_model=schemas.TokenResponse,
    dependencies=[Depends(login_rate_limit)],
    responses={202: {"description": "Contractor application submitted; no access token is issued"}},
)
def google_sign_in(payload: schemas.GoogleLoginRequest, db: Session = Depends(get_db)):
    """Sign in (or sign up) with a Google ID token. The token is verified
    here - signature, audience, issuer, expiry, verified email - and only then
    is an account found or created. Admin accounts cannot use this route."""
    try:
        claims = google_auth.verify_google_id_token(payload.id_token)
    except google_auth.GoogleNotConfigured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "GOOGLE_NOT_CONFIGURED",
                "message": "Google sign-in is not switched on for this server.",
            },
        )
    except google_auth.GoogleUnavailable:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "GOOGLE_UNAVAILABLE",
                "message": "Could not reach Google to check the sign-in. Try again.",
            },
        )
    except google_auth.GoogleTokenInvalid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_GOOGLE_TOKEN",
                "message": "Google sign-in could not be verified.",
            },
        )

    google_sub = str(claims["sub"])
    email = str(claims["email"]).lower()

    user = db.query(models.User).filter(models.User.google_sub == google_sub).first()
    linked_now = False
    if user is None:
        user = db.query(models.User).filter(func.lower(models.User.email) == email).first()
        if user is not None:
            if user.google_sub and user.google_sub != google_sub:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "GOOGLE_ACCOUNT_MISMATCH",
                        "message": "This email is already linked to a different Google account.",
                    },
                )
            linked_now = True

    if user is not None and user.role == "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ADMIN_GOOGLE_SIGNIN_DISABLED",
                "message": "Admin accounts sign in with email and password.",
            },
        )

    if user is not None:
        if user.role == "contractor" and user.approval_status != "active":
            code = (
            "CONTRACTOR_APPLICATION_REJECTED"
            if user.approval_status == "rejected"
            else "CONTRACTOR_PENDING_APPROVAL"
        )
            message = (
            "This contractor application was rejected."
            if user.approval_status == "rejected"
            else "Your contractor application is awaiting admin approval."
        )
            raise HTTPException(status_code=403, detail={"code": code, "message": message})
        if linked_now:
            # A password account made with this email may have been created by
            # someone who never owned the email (registration does not verify
            # it). Google has now proven who owns it, so claim the account for
            # them and retire any password that was set earlier.
            user.google_sub = google_sub
            user.password_hash = hash_password(secrets.token_urlsafe(32))
            db.commit()
            logger.info("auth.google_linked user_id=%s", user.id)
        token = create_access_token(str(user.id), user.role)
        return schemas.TokenResponse(access_token=token, role=user.role)

    # No account yet.
    if payload.role is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ROLE_REQUIRED",
                "message": "No account exists for this Google email yet. "
                "Choose a role to create one.",
            },
        )
    _require_role_open_for_signup(payload.role)
    user = models.User(
        email=email,
        # Random and never shown: this account signs in with Google only.
        password_hash=hash_password(secrets.token_urlsafe(32)),
        role=payload.role,
        google_sub=google_sub,
        approval_status="pending" if payload.role == "contractor" else "active",
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_TAKEN", "message": "An account with this email already exists."},
        )
    db.refresh(user)
    if user.role == "contractor":
        return JSONResponse(
            status_code=202,
            content={
                "application_status": "pending",
                "message": "Your contractor application is awaiting admin approval.",
            },
        )
    token = create_access_token(str(user.id), user.role)
    return schemas.TokenResponse(access_token=token, role=user.role, new_account=True)


# ---------- jobs (FR-JOB-01 .. FR-JOB-05) ----------


def _user_to_summary(user: models.User) -> schemas.UserSummary:
    return schemas.UserSummary(
        user_id=user.id,
        email=user.email,
        phone=user.phone,
        role=user.role,
        status=user.approval_status,
        created_at=user.created_at,
    )


@app.post(
    "/v1/admin/contractors",
    response_model=schemas.UserSummary,
    status_code=201,
)
def admin_create_contractor(
    payload: schemas.AdminCreateContractorRequest,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("admin")),
):
    """An administrator adds a contractor. Works whether or not public
    contractor sign-up is open (ALLOW_PUBLIC_CONTRACTOR_REGISTRATION), which is
    the point: once it is closed this is how new contractors get in. The
    password is set by the admin and handed to the contractor out of band; it
    is never returned."""
    if _user_by_email(db, payload.email):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_TAKEN", "message": "An account with this email already exists."},
        )
    user = models.User(
        email=payload.email,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role="contractor",
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_TAKEN", "message": "An account with this email already exists."},
        )
    db.refresh(user)
    logger.info("admin.contractor_created admin=%s user_id=%s", claims["sub"], user.id)
    return _user_to_summary(user)


@app.get("/v1/admin/users", response_model=list[schemas.UserSummary])
def admin_list_users(
    role: str | None = None,
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("admin")),
):
    """Every account, newest first, optionally one role. Never includes
    password hashes."""
    if role is not None and role not in models.ROLES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "VALIDATION_ERROR", "message": f"role must be one of {models.ROLES}"},
        )
    query = db.query(models.User)
    if role is not None:
        query = query.filter(models.User.role == role)
    query = query.order_by(models.User.created_at.desc())
    if limit is not None:
        query = query.offset(offset).limit(limit)
    return [_user_to_summary(u) for u in query.all()]


@app.post("/v1/admin/users/{user_id}/revoke-sessions", status_code=204)
def admin_revoke_user_sessions(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("admin")),
):
    """Invalidate tokens issued before this point without deleting the account."""
    user = db.query(models.User).filter(models.User.id == str(user_id)).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "USER_NOT_FOUND", "message": "No account with this ID exists."},
        )
    try:
        revoke_user_tokens(user.id)
    except TokenRevocationUnavailable:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_REVOCATION_UNAVAILABLE",
                "message": (
                    "Sessions could not be revoked because the shared security "
                    "store is unavailable."
                ),
            },
            headers={"Retry-After": "5"},
        )
    logger.info("admin.user_sessions_revoked admin=%s user_id=%s", claims["sub"], user.id)


@app.get("/v1/admin/contractor-applications", response_model=list[schemas.UserSummary])
def list_contractor_applications(
    db: Session = Depends(get_db), claims: dict = Depends(require_role("admin"))
):
    applications = db.query(models.User).filter(
        models.User.role == "contractor", models.User.approval_status == "pending"
    ).order_by(models.User.created_at.asc()).all()
    return [_user_to_summary(user) for user in applications]


@app.post("/v1/admin/contractor-applications/{user_id}/approve", response_model=schemas.UserSummary)
def approve_contractor_application(
    user_id: uuid.UUID, db: Session = Depends(get_db), claims: dict = Depends(require_role("admin"))
):
    user = (
        db.query(models.User)
        .filter(models.User.id == str(user_id), models.User.role == "contractor")
        .first()
    )
    if user is None or user.approval_status != "pending":
        raise HTTPException(
            status_code=404,
            detail={
                "code": "APPLICATION_NOT_FOUND",
                "message": "Pending contractor application not found.",
            },
        )
    user.approval_status = "active"
    db.commit()
    db.refresh(user)
    logger.info("admin.contractor_approved admin=%s user_id=%s", claims["sub"], user.id)
    return _user_to_summary(user)


@app.post("/v1/admin/contractor-applications/{user_id}/reject", response_model=schemas.UserSummary)
def reject_contractor_application(
    user_id: uuid.UUID, db: Session = Depends(get_db), claims: dict = Depends(require_role("admin"))
):
    user = (
        db.query(models.User)
        .filter(models.User.id == str(user_id), models.User.role == "contractor")
        .first()
    )
    if user is None or user.approval_status != "pending":
        raise HTTPException(
            status_code=404,
            detail={
                "code": "APPLICATION_NOT_FOUND",
                "message": "Pending contractor application not found.",
            },
        )
    user.approval_status = "rejected"
    db.commit()
    db.refresh(user)
    logger.info("admin.contractor_rejected admin=%s user_id=%s", claims["sub"], user.id)
    return _user_to_summary(user)


def _job_to_response(job: models.Job) -> schemas.JobResponse:
    return schemas.JobResponse(
        job_id=job.id,
        customer_id=job.customer_id,
        status=job.status,
        job_type=job.job_type,
        location=schemas.Location(lat=job.location_lat, lng=job.location_lng),
        created_at=job.created_at,
        walk_in=bool(job.walk_in),
        customer_name=job.customer_name,
        customer_phone=job.customer_phone,
    )


@app.post("/v1/jobs", response_model=schemas.JobResponse, status_code=201)
def create_job(
    payload: schemas.JobCreateRequest,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("customer")),
):
    job = models.Job(
        customer_id=claims["sub"],
        location_lat=payload.location.lat,
        location_lng=payload.location.lng,
        job_type=payload.job_type,
        status="lead",
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    # Fire-and-forget (see app/events.py) - a dropped event means quotation
    # service won't auto-react to this job, not that the job wasn't created.
    # The job row (just committed) is the authoritative record either way.
    events.job_created(
        job_id=job.id,
        customer_id=job.customer_id,
        location={"lat": job.location_lat, "lng": job.location_lng},
        created_at=job.created_at,
    )
    return _job_to_response(job)


@app.post("/v1/jobs/walk-in", response_model=schemas.JobResponse, status_code=201)
def create_walk_in_job(
    payload: schemas.WalkInJobCreateRequest,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("contractor", "admin")),
):
    """A contractor opens a job for a customer standing in front of them who
    has no account. The job gets a fresh customer_id that belongs to no user,
    so no one can ever sign in as this customer and the job never shows up in
    any real customer's list; quotation and payments-data let the contractor
    approve the quote and record the cash for walk-in jobs ONLY."""
    job = models.Job(
        customer_id=models.new_uuid(),
        contractor_id=claims["sub"],
        location_lat=payload.location.lat,
        location_lng=payload.location.lng,
        job_type=payload.job_type,
        status="lead",
        walk_in=True,
        customer_name=payload.customer_name,
        customer_phone=payload.customer_phone,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    events.job_created(
        job_id=job.id,
        customer_id=job.customer_id,
        location={"lat": job.location_lat, "lng": job.location_lng},
        created_at=job.created_at,
    )
    return _job_to_response(job)


@app.get("/v1/jobs", response_model=list[schemas.JobResponse])
def list_jobs(
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("customer", "contractor", "admin")),
    limit: int | None = Query(
        default=None,
        ge=1,
        le=200,
        description="Max rows to return. Omit for the full list (today's "
        "behavior, unchanged) - this is additive pagination, not a "
        "breaking change to the existing contract. 200 is a ceiling, "
        "not a target: pass a smaller limit for a real paged UI.",
    ),
    offset: int = Query(
        default=0,
        ge=0,
        description="Rows to skip, for the next page. Ignored unless "
        "limit is also set - offset alone with no limit would still "
        "return everything after that point, which is rarely what a "
        "caller wants and silently hides the missing limit as a bug.",
    ),
):
    query = db.query(models.Job)
    if claims["role"] == "customer":
        query = query.filter(models.Job.customer_id == claims["sub"])
    # Contractor/admin see all jobs - single-contractor MVP assumption (PRD section 8).
    query = query.order_by(models.Job.created_at.desc())
    if limit is not None:
        query = query.offset(offset).limit(limit)
    return [_job_to_response(j) for j in query.all()]


@app.get("/v1/jobs/{job_id}", response_model=schemas.JobResponse)
def get_job(
    job_id: uuid.UUID,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("customer", "contractor", "admin")),
):
    job = db.query(models.Job).filter(models.Job.id == str(job_id)).first()
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "JOB_NOT_FOUND", "message": "No job with this ID exists."},
        )
    if claims["role"] == "customer" and job.customer_id != claims["sub"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FORBIDDEN", "message": "You can only view your own jobs."},
        )
    return _job_to_response(job)


@app.patch("/v1/jobs/{job_id}/status", response_model=schemas.JobResponse)
def advance_job_status(
    job_id: uuid.UUID,
    payload: schemas.JobStatusUpdateRequest,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("contractor", "admin")),
):
    job = db.query(models.Job).filter(models.Job.id == str(job_id)).first()
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "JOB_NOT_FOUND", "message": "No job with this ID exists."},
        )
    try:
        validate_transition(
            job.status, payload.status, payments_enabled=payment_consumer.payments_enabled()
        )
    except InvalidTransitionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "INVALID_TRANSITION", "message": str(exc)},
        )
    # A job may not leave "completion" without its actual depth and cost on
    # record - the quoted-vs-actual variance (BR-04) is the point of the stage.
    if job.status == "completion" and payload.status == "payment":
        has_completion = (
            db.query(models.JobCompletion.id)
            .filter(models.JobCompletion.job_id == str(job_id))
            .first()
        )
        if not has_completion:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "COMPLETION_REQUIRED",
                    "message": (
                        "Record the actual depth and cost for this job before "
                        "moving it to payment."
                    ),
                },
            )
    job.status = payload.status
    db.commit()
    db.refresh(job)
    return _job_to_response(job)


# ---------- job completion (FR-TRACK-03, FR-TRACK-04) ----------


def _completion_to_response(c: models.JobCompletion) -> schemas.JobCompletionResponse:
    return schemas.JobCompletionResponse(
        job_id=c.job_id,
        actual_depth_ft=c.actual_depth_ft,
        depth_overage_ft=c.depth_overage_ft,
        actual_cost=c.actual_cost,
        quoted_total=c.quoted_total,
        variance=c.variance,
        depth_overage_charge=c.depth_overage_charge,
        completed_at=c.completed_at,
    )


@app.post(
    "/v1/jobs/{job_id}/completion",
    response_model=schemas.JobCompletionResponse,
    status_code=201,
)
def log_job_completion(
    job_id: uuid.UUID,
    payload: schemas.JobCompletionRequest,
    request: Request,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("contractor", "admin")),
):
    """Log actual depth and cost at completion. Only valid when status is
    'completion'. Only writable once (SRS section 5, BR-04). Fetches the
    approved quotation to compute variance and depth overage (BR-04/05)."""
    job = db.query(models.Job).filter(models.Job.id == str(job_id)).first()
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "JOB_NOT_FOUND", "message": "No job with this ID exists."},
        )

    # FR-TRACK-03 acceptance criterion: reject if job isn't at completion.
    if job.status != "completion":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "JOB_NOT_AT_COMPLETION",
                "message": (
                    f"Job status is '{job.status}'. Completion can only be "
                    "logged when the job has reached the 'completion' stage."
                ),
            },
        )

    # BR-04: only writable once.
    existing = (
        db.query(models.JobCompletion).filter(models.JobCompletion.job_id == str(job_id)).first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ALREADY_COMPLETED",
                "message": (
                    "A completion record already exists for this job "
                    "and cannot be overwritten (BR-04)."
                ),
            },
        )

    # Fetch approved quotation to get quoted_total + depth range for
    # variance (BR-04) and depth overage (BR-05). The auth header is
    # forwarded so the quotation service can verify job ownership.
    auth_header = request.headers.get("Authorization", "")
    try:
        quotation = quotation_client.fetch_approved_quotation(str(job_id), auth_header)
    except quotation_client.QuotationNotFound:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "NO_APPROVED_QUOTATION",
                "message": (
                    "No approved quotation found. A quotation must be "
                    "approved before logging completion."
                ),
            },
        )
    except quotation_client.QuotationNotApproved as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "QUOTATION_NOT_APPROVED", "message": str(exc)},
        )
    except quotation_client.QuotationServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "QUOTATION_SERVICE_ERROR", "message": str(exc)},
        )

    quoted_total = quotation["total_estimate"]
    actual_cost = Decimal(str(payload.actual_cost))

    # BR-04: variance = actual_cost - quoted_total (negative = under budget).
    variance = actual_cost - quoted_total

    # BR-05: depth overage is priced at the contractor's configured
    # per-foot overage rate, applied transparently (SRS section 4) - the
    # rate snapshotted on the quotation at generation/edit time (quotation
    # service's models.Quotation docstring explains why it's a snapshot,
    # not a live lookup). Missing only for quotations that predate that
    # snapshot field (quotation service migration 0003) - for those, the
    # overage feet are still recorded and shown (never hidden), but the
    # charge honestly cannot be computed rather than silently defaulting
    # to 0 and looking like "no overage occurred" when one did.
    depth_overage_ft = max(0.0, payload.actual_depth_ft - quotation["max_ft"])
    overage_rate = quotation.get("depth_overage_rate_per_ft")
    if depth_overage_ft > 0 and overage_rate is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "OVERAGE_RATE_UNAVAILABLE",
                "message": (
                    f"Actual depth ({payload.actual_depth_ft} ft) exceeds the quoted "
                    f"max ({quotation['max_ft']} ft), but this quotation predates "
                    "per-foot overage rate tracking and has no rate to charge "
                    "against. Completion cannot be logged accurately - contact "
                    "an admin to resolve this specific quotation."
                ),
            },
        )
    depth_overage_charge = (
        (Decimal(str(depth_overage_ft)) * overage_rate).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        if depth_overage_ft > 0
        else Decimal("0")
    )

    from datetime import datetime, timezone

    completed_at = datetime.now(timezone.utc)

    completion = models.JobCompletion(
        job_id=str(job_id),
        actual_depth_ft=payload.actual_depth_ft,
        depth_overage_ft=depth_overage_ft,
        actual_cost=actual_cost,
        quoted_total=quoted_total,
        variance=variance,
        depth_overage_charge=depth_overage_charge,
        completed_at=completed_at,
    )
    db.add(completion)
    try:
        db.commit()
    except IntegrityError:
        # Two submissions raced past the check above; unique(job_id) let
        # exactly one through (BR-04).
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ALREADY_COMPLETED",
                "message": (
                    "A completion record already exists for this job "
                    "and cannot be overwritten (BR-04)."
                ),
            },
        )
    db.refresh(completion)

    # job.completed event - now we have the real data the schema requires.
    events.job_completed(
        job_id=str(job_id),
        actual_depth_ft=payload.actual_depth_ft,
        actual_cost=actual_cost,
        completed_at=completed_at,
    )

    # With payments enabled, a prior payment receipt advances the job to
    # "payment". With payments suspended, completion advances directly to
    # service history without representing the job as paid.
    # The completion record is already durable; advancement failure must not
    # turn a saved completion into an error response.
    try:
        if payment_consumer.advance_to_payment_if_ready(db, job):
            logger.info("job_id=%s advanced after completion logged to %s", job_id, job.status)
    except Exception:
        db.rollback()
        logger.exception("could not advance job_id=%s after completion", job_id)

    return _completion_to_response(completion)


@app.get(
    "/v1/jobs/{job_id}/completion/result",
    response_model=schemas.JobCompletionResponse,
)
def get_job_completion(
    job_id: uuid.UUID,
    db: Session = Depends(get_db),
    claims: dict = Depends(require_role("customer", "contractor", "admin")),
):
    """Read completion record and variance (FR-TRACK-04). Customers can
    read their own job's record; contractor/admin can read any."""
    job = db.query(models.Job).filter(models.Job.id == str(job_id)).first()
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "JOB_NOT_FOUND", "message": "No job with this ID exists."},
        )
    if claims["role"] == "customer" and job.customer_id != claims["sub"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "FORBIDDEN",
                "message": "You can only view your own job's completion record.",
            },
        )
    completion = (
        db.query(models.JobCompletion).filter(models.JobCompletion.job_id == str(job_id)).first()
    )
    if not completion:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "COMPLETION_NOT_FOUND",
                "message": "No completion record for this job yet.",
            },
        )
    return _completion_to_response(completion)
