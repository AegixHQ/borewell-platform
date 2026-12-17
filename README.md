<div align="center">

<img src="docs/assets/wordmark.svg" alt="PROJECT METAL" width="420" />

# 🛠️ Borewell Platform

**A location-aware marketplace connecting borewell customers, contractors, and independent resource owners in Tamil Nadu.**

*Piloting in Madurai district (Virudhunagar and neighboring villages) — expandable from there.*

[![Backend CI](https://img.shields.io/badge/backend-4%20services-blue)]()
[![Tests](https://img.shields.io/badge/tests-258%20passing-brightgreen)]()
[![Frontend](https://img.shields.io/badge/frontend-web%20%2B%20native-orange)]()
[![License](https://img.shields.io/badge/status-pilot-lightgrey)]()

</div>

---

## 📍 What this is

Customers request a borewell and get a **location-aware quote**. Contractors manage leads, generate quotes, and find nearby rigs and equipment through a **real cross-owner marketplace search** — not just their own fleet. Resource owners list their own equipment and accept or reject booking requests directly, independent of any single contractor.

```mermaid
flowchart LR
    C([👤 Customer]) -->|1. submits job + location| PS[platform-spine]
    PS -->|2. lead created| K([👷 Contractor])
    K -->|3. searches nearby resources| RN[resource-network]
    RN -->|4. finds rig, sends request| O([🏗️ Resource Owner])
    O -->|5. accepts booking| RN
    K -->|6. generates quote| Q[quotation]
    Q -->|location-aware pricing lookup| RN
    Q -->|7. quote ready| C
    C -->|8. approves quotation| PS
    K -->|9. advances stage, logs completion| PS
```

> **📖 Read the docs in this order:** `docs/rfc/0001-microservices-architecture.md` for the original architecture decision → `docs/adr/*` for every real change since then → `AGENTS.md` for how to work in this codebase without guessing. **The ADRs are the source of truth where they conflict with the original PRD/SRS** — most notably `ADR-0002` (one unified frontend, not three) and `ADR-0004` (a real multi-owner marketplace, not a single contractor's fleet — the "Zomato for drilling rigs" pivot).

> **🔀 Frontend has moved.** The real mobile + desktop frontend is now being built in a separate repository and integrated against this backend, not developed here. `apps/web-app` (and the dead scaffolds `apps/customer-app`, `apps/contractor-app`, `apps/resource-owner-app`) remain in this repo as a **working reference implementation** — real, tested, calling real endpoints — useful to see an existing call site for any flow, but no longer the app users will actually run. **`docs/BACKEND_INTEGRATION.md` is the actual integration guide** for whoever is building that separate frontend: base URL, auth contract, error format and CORS. It explicitly keeps payment APIs backend-only; there is no payment flow in the app.

> 🤖 **AI coding agents: read `AGENTS.md` first**, then the nested `AGENTS.md` files under `services/*/`, `apps/*/`, and `packages/contracts/`. They exist specifically to stop hallucinated endpoints and unverified "done" claims.

> **🧭 Contributor resources:** [`CONTRIBUTING.md`](CONTRIBUTING.md) explains the branch/review workflow; [`docs/DEVELOPMENT_HANDBOOK.md`](docs/DEVELOPMENT_HANDBOOK.md) is the technical textbook; [`docs/AI_GUIDELINES.md`](docs/AI_GUIDELINES.md) defines LLM/agent safety and verification guardrails; [`docs/deployment/OPERATIONS.md`](docs/deployment/OPERATIONS.md) is the live operations runbook.

---

## 🧩 Services & Current State

### Backend — 4 independent services, one database each

| # | Service | Owner | Port | What it does |
|---|---|:---:|:---:|---|
| 🔐 | **`platform-spine`** | Dev A | `8001` | Identity/RBAC (`customer` · `contractor` · `resource_owner` · `admin`; `admin` is created out-of-band, never self-registered), rate-limited auth, job lifecycle state machine, job completion + quoted-vs-actual variance |
| 💰 | **`quotation`** | Dev B | `8002` | Configurable pricing engine, **location-aware depth estimation** for pilot service areas, append-only versioned quotations (older versions read as `superseded` and can't be approved or paid) |
| 🗺️ | **`resource-network`** | Dev C | `8003` | Multi-owner resource inventory, **cross-owner nearest-resource search**, booking request → accept/reject flow, pilot service-area data |
| 💳 | **`payments-data`** | Dev D | `8004` | Backend-only legacy payment API/integration. Not exposed in the current app; keep `PAYMENTS_ENABLED=0` for the pilot. |

### Frontend — two active surfaces, one reference set

| | App | Stack | Status |
|---|---|---|---|
| 🌐 | **`apps/web-app`** | React + Vite | One unified app for all 4 roles (`ADR-0002`) — real dashboards, real API wiring |
| 📱 | **`apps/borewell-native`** | Expo / React Native | Customer, contractor and rig-owner flows with real API wiring, map-based site picking and a no-backend demo mode. Requires a development build or APK (not Expo Go). App settlement is outside the product. See its own `AGENTS.md`. |
| 🧰 | **`apps/shared-ui`** | Plain JS | API client + auth helpers shared by `web-app` — **not** in the same npm workspace as `borewell-native` (Metro doesn't hoist well; see that app's `AGENTS.md`) |
| 🗄️ | `apps/contractor-app`, `customer-app`, `resource-owner-app` | React | **Deprecated**, kept as reference only — see each folder's `DEPRECATED.md`. Don't build here. |

---

## 🚀 Quick Start — Local Development

**Prerequisites:** Docker/Podman · Docker Compose · Python 3.11+ · Node.js 20+

```bash
# 1️⃣  Clone the repo

# 2️⃣  Set the one required secret
cp services/platform-spine/.env.example services/platform-spine/.env
#    → edit JWT_SECRET to any long random string
#    → optional: set BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD to get an admin
#      (admin can't be registered through the API; see SECURITY.md)

# 3️⃣  Bring up all 4 backend services + web-app + Postgres + Redis
make up

# 4️⃣  Confirm every service is healthy
curl localhost:8001/healthz   # platform-spine
curl localhost:8002/healthz   # quotation
curl localhost:8003/healthz   # resource-network
curl localhost:8004/healthz   # payments-data

# 5️⃣  Open the app
open http://localhost:5173
```

**Working on the native app instead?**

```bash
cd apps/borewell-native
cp .env.example .env          # use your machine's real LAN IP, not localhost
npm install
npm run web                   # browser preview
npm start                     # connect an installed Expo development build
```

Expo Go is not supported because this app uses native modules. For a phone,
install a project development build or the current installable APK first.

**Just want to see the app?** With no `.env` file it runs against an in-memory demo backend — `npm install && npm run web` and sign in as any demo account. See `docs/guides/HOW-TO-RUN.md` (and `docs/guides/RUN-ON-PHONE.md` for a phone without Docker).

💡 **Set up pre-commit hooks once**, so lint and contract-drift issues get caught before you commit, not just in CI:

```bash
pip install pre-commit && pre-commit install
```

---

## ☁️ Production Deployment

Single-VM deployment via `docker-compose.prod.yml` — a deliberate choice per `Architecture §10`: no managed orchestration until there's real multi-contractor load to justify it.

**Env files at a glance** (every `*.example` has comments saying where each value comes from; real `.env` / `.env.prod` are gitignored):

| File | For | You fill in |
|---|---|---|
| `.env.prod.example` → `.env.prod` | the live server (`make prod-init` creates it and generates the secrets) | domain and admin login; Google sign-in is optional. Leave Razorpay blank and `PAYMENTS_ENABLED=0` for the app pilot. |
| `apps/borewell-native/.env.example` → `.env` | the mobile app against a real backend (no file = demo mode) | your server URLs |
| `services/*/.env.example` → `.env` | running one service by hand | usually nothing for local |

**🚀 Go live:** [`docs/deployment/GO-LIVE.md`](docs/deployment/GO-LIVE.md) — `make prod-init` → fill in `.env.prod` → `make prod-check` → `make prod-deploy` (HTTPS, smoke test and all).

**📘 Full runbook: [`docs/deployment/PRODUCTION.md`](docs/deployment/PRODUCTION.md)** — secrets setup, first deploy, verification, HTTPS, optional backend-only payment integration, redeploys and rollback.
**🧭 Production operations: [`docs/deployment/OPERATIONS.md`](docs/deployment/OPERATIONS.md)** — operations URLs, access layers, PostgreSQL/Redis administration, Grafana/Prometheus checks, redeploys, VM stop vs suspend, backups and recovery.
**🔒 Security posture and what is deliberately not fixed: [`SECURITY.md`](SECURITY.md)** — read it before real customers are on.

```bash
make prod-up     # 🏗️  build + start the production stack
make prod-logs   # 📜  follow logs
make prod-down   # 🛑  stop it
```

**HTTPS is opt-in** (`docker-compose.tls.yml`: Let's Encrypt, HTTP→HTTPS redirect, HSTS and security headers). Set `PUBLIC_DOMAIN` and `LETSENCRYPT_EMAIL` in `.env.prod`, do a staging-CA run first, then:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml --env-file .env.prod up -d --build
```

**Production defaults worth knowing:** containers run as a non-root user; API docs are off (`ENABLE_API_DOCS=0`); public **contractor sign-up is closed** (`ALLOW_PUBLIC_CONTRACTOR_REGISTRATION=0` — create contractors with `python -m app.bootstrap create-user`); login/register are rate limited; request bodies are capped at 1 MiB; direct service ports can be bound to loopback with `SERVICE_BIND_ADDR=127.0.0.1`.

---

## 🔄 Using the App — a full walkthrough

Register as a customer or resource owner from the registration screen (contractor sign-up is open in dev but closed by default in production; `admin` is never self-registered). Each role routes to its own dashboard (**client-side routing is UX only** — the real access-control boundary is every backend service's `require_role` dependency; see e.g. `resource-network/tests/test_resources.py`).

| Step | Who | What happens |
|:---:|---|---|
| 1️⃣ | 🏗️ **Resource Owner** | Registers → lists a rig or equipment (location + hourly rate) in **My Fleet** |
| 2️⃣ | 👤 **Customer** | Submits a job request with a location |
| 3️⃣ | 👷 **Contractor** | Sees the lead → **Find Nearby Rigs** searches the real marketplace → sends a booking request |
| 4️⃣ | 🏗️ **Resource Owner** | Accepts or rejects the request in **Booking Requests** |
| 5️⃣ | 👷 **Contractor** | Generates a quotation — **location-aware** if the job falls inside a configured pilot service area, otherwise the contractor's flat assumption |
| 6️⃣ | 👤 **Customer** | Reviews the quote (depth range + confidence are shown) and approves it or asks for changes |
| 7️⃣ | 👤 **Customer** | Tracks the job through the app. Cash or online settlement is arranged externally and is not entered, collected or tracked in the app. Sign-in is email/password or **Google** (optional, `GOOGLE_CLIENT_IDS`) |
| 7b | 👷 **Contractor** | **Walk-in customer** (no account/app): *New walk-in job* on the Board takes their name, number and site; the contractor prepares the quote and records the customer's agreement. Settlement remains external; there is no in-app cash-received action. |
| 8️⃣ | 👷 **Contractor** | Advances the job through its lifecycle, logs actual depth/cost at completion — variance is computed automatically |

---

## 📸 Screenshots & Demo

Real renders of `apps/borewell-native` (390×844, demo backend) — one customer, one contractor and one resource-owner flow. All 12 are in [`docs/assets/screenshots/app/`](docs/assets/screenshots/app/).

| Customer | Contractor | Resource owner |
|:---:|:---:|:---:|
| ![Customer quotation](docs/assets/screenshots/app/03-customer-quotation.png) | ![Contractor board](docs/assets/screenshots/app/06-contractor-board.png) | ![Owner requests](docs/assets/screenshots/app/10-owner-requests.png) |

No demo video exists yet. If you add one, commit a short `.gif` (renders inline on GitHub) or link a hosted video — a large `.mp4` bloats the repo.

---

## 🧪 Raw API Developer Dashboard *(optional, secondary to `web-app`)*

`tools/demo-frontend` is a single-file, dependency-free HTML dashboard for exercising every backend endpoint directly — useful for verifying service health without going through the full product UI.

```bash
python3 -m http.server 3000 --directory tools/demo-frontend
# → http://localhost:3000
```

---

## ⚙️ Development Commands

```bash
make test             # 🧪 run every backend service's test suite
make up                # 🚀 start the dev stack (backend + web-app + DBs + redis)
make down              # 🛑 stop everything, remove volumes
make lint              # 🔍 ruff check — backend
make lint-frontend     # 🔍 eslint — web-app + shared-ui
make lint-all          # 🔍 both of the above
make check-contracts   # 📐 verify no service exposes an undeclared endpoint
make migrate           # 🗃️  alembic upgrade head, all 4 backend services
make prod-up           # ☁️  build + start the production stack (needs .env.prod)
make prod-down         # 🛑 stop the production stack
make prod-logs         # 📜 follow production logs
```

---

## ✅ Continuous Integration

Every workflow lives in `.github/workflows/`, runs on every push/PR, and is reproducible locally with the exact command it runs — no CI-only magic.

| Workflow | Checks | Scope |
|---|---|:---:|
| `ci-platform-spine.yml`<br>`ci-quotation.yml`<br>`ci-resource-network.yml`<br>`ci-payments-data.yml` | That service's `pytest` suite + `ruff check` + `check_contract.py` | 🎯 path-scoped |
| `ci-frontend.yml` | `npm install` from repo root (workspace-aware) + `npm run lint` + `npm run build --workspace=web-app` | 🎯 `apps/**` |
| `ci-borewell-native.yml` | `eslint-config-expo` lint + a real **Metro bundle** for iOS (proves every import in the app actually resolves) | 🎯 `apps/borewell-native/**` |
| `ci-security.yml` | Weekly + on dependency changes: `bandit`, `pip-audit`, `npm audit` (fails on critical). Dependabot (`.github/dependabot.yml`) opens update PRs. All workflows run with `contents: read` only | 🎯 schedule + manifests |
| `ci-deployment.yml` | Compose files (HTTP + HTTPS) validate from a generated `.env.prod`, go-live tooling tests, gateway covers every contract path, every Dockerfile builds | 🎯 compose/Dockerfile changes |
| `ci-integration.yml` | 🔥 **The one workflow that boots all 4 real services via `docker compose up`** and runs a genuine backend cross-service flow over real HTTP — registration, job creation, marketplace search, booking accept, location-aware quotation, approval, backend payment-service checks, full lifecycle, completion + variance. These backend checks do not describe or enable app payment UI. | 🌍 every push/PR, unscoped |

> **Why a separate integration workflow?** Every per-service suite mocks its cross-service calls by design (see `fake_job_fetcher` in `services/quotation/tests/conftest.py`) — correct for testing one service in isolation, but it means no other workflow ever proved the services work *together*. This was an explicit, pre-existing requirement in `Borewell_05_Development_Plan.md` ("the Milestone 2 end-to-end flow, run via Docker Compose in CI") that nothing satisfied until `ci-integration.yml`.

> ⚠️ **What CI does *not* cover:** Redis event consumption, mostly. `platform-spine` now has one real consumer (`payment.completed` → advances a job from `completion` to `payment`, enforcing `BR-03` — see `services/platform-spine/app/payment_consumer.py`), tested directly (`tests/test_payment_consumer.py`) and verified against a real Redis instance during development, but **not yet exercised by `ci-integration.yml`** (that workflow doesn't publish a real `payment.completed` event mid-flow). The other three events (`job.created`, `job.quoted`, `job.completed`) are still publish-only — confirmed by `grep -rn "subscribe" services/*/app/` returning exactly one file. A green CI run is not a claim that every event-driven reaction works, only the one that's actually wired.

---

## 📁 Before you touch the top-level structure

Read **`STRUCTURE.md`** first. New services and apps are added by following the existing template folders — not by renaming or restructuring what's already here.

## 📚 More docs

| Doc | For |
|---|---|
| [`SECURITY.md`](SECURITY.md) | What was fixed in the security audits, what is deliberately not, and the pilot operator checklist |
| [`docs/deployment/GO-LIVE.md`](docs/deployment/GO-LIVE.md) | The 8-step go-live checklist |
| [`docs/deployment/PRODUCTION.md`](docs/deployment/PRODUCTION.md) | Deploy runbook, HTTPS, optional backend-only payment integration, rollback |
| [`docs/BACKEND_INTEGRATION.md`](docs/BACKEND_INTEGRATION.md) | Auth contract, error format, CORS and backend-only payment boundary |
| [`docs/guides/HOW-TO-RUN.md`](docs/guides/HOW-TO-RUN.md), [`RUN-ON-PHONE.md`](docs/guides/RUN-ON-PHONE.md) | Run the native app (with or without Docker) |
| [`docs/adr/`](docs/adr/) | Every architecture decision since the RFC |

## 📐 Contracts

`packages/contracts/` is the source of truth for all inter-service communication — OpenAPI specs for synchronous calls, JSON Schema for events. **Change contracts there first**, in a reviewed PR, before changing any service code that depends on them.

---

<div align="center">

*Questions about a specific decision? Check `docs/adr/` before asking — it's probably already answered there.*

</div>
