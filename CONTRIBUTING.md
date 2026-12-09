# Contributing to Borewell Platform

Thank you for contributing. This repository uses contract-first microservices, explicit service ownership and security-focused review. The goal is small, verifiable changes that do not break another domain.

## Before starting

Read, in order:

1. [README.md](README.md) for current product/repository status.
2. [AGENTS.md](AGENTS.md) and any nested `AGENTS.md` in the area you will change.
3. [Development Handbook](docs/DEVELOPMENT_HANDBOOK.md).
4. [AI Guidelines](docs/AI_GUIDELINES.md) if using an LLM or coding agent.
5. [STRUCTURE.md](STRUCTURE.md) and relevant accepted ADRs for architecture work.
6. [SECURITY.md](SECURITY.md) for auth, payments, personal data, secrets or deployment changes.

Do not assume the original RFC or a stale issue describes current behavior. Verify against the current implementation, tests and accepted ADRs.

## Choose the right change boundary

- A single service's internal behavior belongs in that service.
- Cross-service fields, endpoints and events belong in `packages/contracts/` first. Follow its nested `AGENTS.md` and land contract changes separately before implementation.
- Frontend work belongs in the active app identified by the root README. Check its nested instructions; deprecated apps are reference-only.
- Top-level structural changes require the process in `STRUCTURE.md` and an ADR.
- Security-sensitive changes must update tests and `SECURITY.md` where the threat model or known risks change.

## Branch and commit conventions

- Start from an up-to-date `main`.
- Use a short descriptive branch, e.g. `feat/booking-availability`, `fix/payment-replay-check`, `docs/operations-runbook`.
- Keep commits focused and use imperative messages, e.g. `fix: reject superseded quotation approval`.
- Avoid mixing formatting-only changes with behavior changes.
- Never commit `.env`, `.env.prod`, credentials, keys, database dumps, customer data, build artifacts or local state.

## Implementation expectations

- Match existing code style, dependency versions and architecture.
- Validate inputs and enforce authorization server-side.
- Preserve service/database ownership and published contract boundaries.
- Add tests for success, validation, authorization, failure and concurrency paths as applicable.
- Use migrations for schema changes; do not edit production databases manually as the implementation.
- Document new configuration, operational requirements, security implications and user-visible behavior.
- Do not add dependencies without a concrete reason and PR explanation.

## Local validation

Use the exact commands documented by the affected service/app and its CI workflow. Common repository checks include:

```bash
ruff check .
python tools/contract-check/check_contract.py <service>
```

For Python services, run the service's test suite (commonly `pytest`) from its directory. For a frontend, use its own package scripts (commonly `npm ci`, `npm test`, and `npm run build`). Confirm the actual scripts before executing them.

Run focused checks first, then relevant broader checks. Include real command output or concise pass/fail summaries in the PR. If a check could not be run, state why. Never claim an unrun check passed.

## Pull request checklist

Before requesting review:

- [ ] Scope is focused and matches the issue/task.
- [ ] Relevant root and nested `AGENTS.md` files were followed.
- [ ] Cross-service contract changes were proposed and merged first.
- [ ] Tests cover changed behavior and important negative/failure cases.
- [ ] Contract checker, lint and relevant builds/tests were run.
- [ ] No secrets, real customer data or generated artifacts were committed.
- [ ] Configuration examples and docs are updated.
- [ ] Security, privacy, migration and operational impact are explained.
- [ ] Rollback/recovery is documented for risky schema or deployment changes.
- [ ] PR description distinguishes verified behavior from assumptions.

## Review and merge

Reviewers should inspect correctness, authorization, domain boundaries, contract compatibility, tests, observability, privacy and operational impact—not just whether the happy path works.

Do not merge with failing required checks or unresolved blocking security findings. Do not bypass branch protections. After merge, confirm the target branch contains the expected commit. Production deployment is a separate operation and must follow the production runbooks.

## Reporting a security issue

Do not open a public issue with exploit details or secrets. Follow the private reporting instructions in [SECURITY.md](SECURITY.md).
