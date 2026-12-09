# Borewell Platform — Development Handbook

This handbook is the practical technical reference for contributors. It describes the repository's current working rules and points to the authoritative documents. When documentation disagrees, use the precedence rules below instead of guessing.

## 1. Read this first

1. [Root README](../README.md) — product scope, active applications, services and current setup.
2. [AGENTS.md](../AGENTS.md) — mandatory repository-wide coding and AI-agent instructions.
3. [CONTRIBUTING.md](../CONTRIBUTING.md) — branch, implementation, testing and pull-request workflow.
4. [AI Guidelines](AI_GUIDELINES.md) — additional rules for LLMs and autonomous coding agents.
5. [STRUCTURE.md](../STRUCTURE.md) — repository layout and structural-change policy.
6. [RFC 0001](rfc/0001-microservices-architecture.md) and accepted [ADRs](adr/) — architectural history and decisions.
7. The relevant service/app/contracts `AGENTS.md` and service docs before changing that area.

## 2. Source-of-truth hierarchy

Use the most specific current authority:

1. Actual implementation, tests, migrations and runtime configuration for what the software currently does.
2. Accepted ADRs for decisions that supersede older proposals.
3. `packages/contracts/` for cross-service API and event boundaries.
4. Root and nested `AGENTS.md` files for mandatory contributor/agent rules.
5. Current service-specific documentation and this handbook.
6. RFCs, PRDs, SRS documents and older planning notes as historical proposals unless an accepted ADR or implementation confirms them.

An RFC marked Proposed is not an accepted implementation requirement. An example schema in a proposal is not an API contract. If two authoritative sources conflict, stop, identify the conflict, and propose a documentation/ADR correction rather than silently selecting one.

## 3. Product and domain model

Borewell is a location-aware marketplace connecting customers, contractors and independent resource owners. The backend is split into four bounded services:

| Service | Domain ownership | Owns |
|---|---|---|
| `platform-spine` | Identity, roles, job lifecycle | Its application code, API contract and database |
| `quotation` | Pricing and location-aware estimation | Its application code, API contract and database |
| `resource-network` | Resource inventory, search and booking | Its application code, API contract and database |
| `payments-data` | Payments and analytics | Its application code, API contract and database |

The active frontend surfaces and their current status are listed in the root README. Do not revive deprecated app scaffolds or assume an old RFC's proposed app structure is still current.

### Domain boundaries

- A service owns its business rules, persistence, migrations and data.
- A service must not query another service's database or import its private implementation.
- Cross-service communication uses published, versioned contracts and documented authentication.
- Keep business logic in the owning service. Shared packages should contain genuinely shared contracts or utilities, not hidden cross-domain coupling.
- Do not infer ownership or permissions from a UI role label; verify server-side authorization in the owning service.

## 4. Contract-first integration

The canonical integration surface is `packages/contracts/`.

Before implementing a cross-service call, event, field or payload:

1. Read the exact OpenAPI YAML or JSON Schema file.
2. Confirm the path, method, request/response fields, auth requirements, status codes and event version.
3. If the contract is missing or insufficient, propose a contract-only PR first.
4. Get review from affected producer/consumer owners and merge the contract change.
5. Implement the producer/consumer in a follow-up PR and run the contract checker.
6. Never silently change the meaning of an existing version. Add a new version for breaking changes and document compatibility/deprecation.

Do not treat README examples, frontend assumptions, generated types or a similarly named endpoint as proof that a contract exists.

## 5. Data, migrations and persistence

- Each service owns its own PostgreSQL database and Alembic migration history.
- A service migration may modify only that service's schema/database.
- Never edit production schema manually as a substitute for a reviewed migration.
- Migrations should be forward-safe and should consider old and new application versions during rollout.
- Avoid destructive or irreversible migrations without a documented backup, rollout and recovery plan.
- Do not add personal data to logs, fixtures, screenshots or test snapshots unless strictly necessary and safely synthetic.
- Use transactions and database constraints for invariants that must hold under concurrency (for example payment idempotency).
- Treat event delivery and webhook handling as retryable and potentially duplicated; use idempotency and replay protection where required by the contract.

## 6. Backend implementation standards

- Follow the existing service's framework, dependency versions, formatting, typing and error conventions. Do not introduce a second framework without an ADR/owner review.
- Validate untrusted input at the boundary and enforce authorization in the service, not only in the frontend.
- Apply explicit timeouts to outbound network calls. Retries must be bounded and safe for the operation.
- Do not retry non-idempotent financial or state-changing operations unless the operation is protected by an idempotency design.
- Return the established error envelope and stable error codes defined by the service contract.
- Avoid logging passwords, tokens, payment secrets, full personal records or raw authorization headers.
- Keep health/readiness behavior consistent with the service's current implementation and deployment probes.

## 7. Frontend implementation standards

- Read the relevant app's nested `AGENTS.md` before editing.
- Treat frontend validation as usability only; backend validation and authorization remain mandatory.
- Use the established API client, auth/session helpers, design tokens and navigation conventions.
- Represent loading, empty, error, success and permission-denied states explicitly.
- Do not invent backend fields or silently fall back to mock/demo behavior in production builds.
- Keep demo fixtures clearly separated from production API responses and ensure release configuration cannot accidentally enable demo mode.
- Do not place secrets or privileged API credentials in client bundles.

## 8. Estimation engine — explainability and scope

The quotation/estimation engine must follow the explicit scope in RFC 0001 §6 and the service's current contracts and tests.

- Treat outputs as estimates, not guarantees.
- Preserve range-based output and confidence labeling where specified.
- Do not add trained ML, computer vision, autonomous pricing, or unrelated AI features by implication.
- Contractors retain the review/override decision where the product rules require it.
- Any proposal to expand estimation scope needs a written product/architecture decision and an auditable data-quality rationale before implementation.

## 9. Security and privacy baseline

Read [SECURITY.md](../SECURITY.md) before changing authentication, authorization, payments, webhooks, secrets, networking or deployment.

At minimum:

- Deny by default; authorize every protected operation on the server.
- Scope reads and writes to the authenticated principal and domain ownership model.
- Validate webhook signatures and enforce replay/idempotency rules.
- Keep secrets out of Git, images, logs, client bundles and issue comments.
- Keep databases, Redis and administrative tools on private networks behind the intended authenticated gateway.
- Use HTTPS for real customer traffic and follow the production checklist.
- Do not weaken a security control to make a test or demo pass; create an explicit, narrowly scoped test-only configuration instead.
- Report vulnerabilities privately using the process in SECURITY.md; do not publish exploit details in an ordinary issue.

## 10. Tests and quality gates

Run the narrowest relevant tests while iterating, then the repository-wide checks required by the root `AGENTS.md` and CI.

Typical checks (confirm exact commands in the service's current pyproject/README and CI workflow):

```bash
# Python lint
ruff check .

# Contract validation for each changed backend service
python tools/contract-check/check_contract.py <service>

# Backend tests — run from the relevant service directory
pytest

# Frontend — run from the relevant app directory
npm ci
npm test
npm run build
```

Do not copy/paste a command blindly if the service uses a different script or test runner. Report what was actually executed and its real result. If a check cannot be run, state why and what remains unverified. Never convert a skipped test into a passing claim.

## 11. Observability and operations

- Preserve structured logs, useful error context and request/trace correlation where already implemented.
- Metrics must not expose secrets or personal data.
- Keep production operations tools behind the intended authentication middleware.
- Use [Production Operations Runbook](deployment/OPERATIONS.md) for deployment, Grafana/Prometheus checks, Adminer/RedisInsight access, backups, VM lifecycle and troubleshooting.
- Use [Production Deployment Runbook](deployment/PRODUCTION.md) for first deployment, environment setup and rollback.

## 12. Documentation expectations

Every meaningful change should update the documentation that its users or operators rely on:

- New/changed endpoint or event → contract docs and integration guide.
- New config/env variable → example env file, setup docs, defaults and secret classification.
- New service behavior → service README, tests and relevant architecture docs.
- New migration or operational dependency → deployment/backup/recovery docs.
- New security control or accepted risk → SECURITY.md.
- Accepted architectural change → ADR and any affected handbook/README references.
- User-visible workflow change → relevant app/service guide and release notes where maintained.

Documentation must distinguish current behavior from proposed/future behavior and must not claim tests, deployment or external integrations were verified when they were not.

## 13. Architecture changes

Read `STRUCTURE.md` before changing top-level layout. Read the relevant ADR template and existing decisions before proposing a new architectural pattern. Structural changes require the documented ADR and owner approvals; do not smuggle them into a feature PR.

## 14. Production change discipline

Production is a live environment, not a test fixture.

- Never run destructive commands (for example volume deletion, database reset, broad prune, or disk deletion) without explicit scope and verified backups.
- Preserve the existing production `.env.prod`; do not regenerate secrets during routine deploys.
- Direct Compose commands must explicitly load `.env.prod`.
- Prefer the documented deployment scripts and smoke tests.
- Separate code merge from production deployment. A merged documentation-only change does not need a VM redeploy.
- Confirm the target environment, backup state, rollback path and expected service impact before a production mutation.
