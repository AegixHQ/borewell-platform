# Go live in 8 steps

You enter keys and secrets in **one file** (`.env.prod`); everything else is
generated, defaulted or checked for you. Details and background:
[PRODUCTION.md](PRODUCTION.md).

## What you need first

- A Linux server (2 vCPU / 4 GB, Ubuntu is fine) with **Docker + Docker Compose v2**, `git`, `make`, `python3`.
- A domain you control, e.g. `api.yourdomain.in`, with an **A record pointing at the server**. Open **ports 80 and 443** in the server's firewall — nothing else (`8001-8004` and Grafana stay private).
- Optional: a Google Cloud project (Google sign-in). The current app has no
  cash or online payment flow; keep `PAYMENTS_ENABLED=0` and leave Razorpay
  credentials blank for the pilot. Razorpay remains an optional backend-only
  integration and is not needed by the app.

## No domain yet? Start with a free hostname

HTTPS needs a hostname (Let's Encrypt cannot issue certificates for a bare IP,
Android blocks plain `http://` in release apps, and Google sign-in expects
HTTPS; an optional backend-only Razorpay integration also requires HTTPS).
It does **not** have to be one you buy. Two free options that work with everything below, unchanged:

- **sslip.io** (zero sign-up): for a server at `34.1.2.3` use `PUBLIC_DOMAIN=34-1-2-3.sslip.io`. It resolves to that IP automatically. Fine for a first test; its certificates share a rate limit with every other sslip.io user, so it can occasionally refuse.
- **DuckDNS** (free account at duckdns.org): pick `borewell.duckdns.org`, point it at the server's IP. More reliable for a pilot.

Move to a real domain later without losing data: set the new `PUBLIC_DOMAIN`,
`make prod-deploy` (new certificate; databases untouched), update the
Razorpay webhook URL only if the optional backend-only integration is enabled,
change the GitHub variable `API_DOMAIN` and **rebuild and reinstall the APK**
(the address is baked into the app).

A free-trial VM is fine for the same reason: nothing in the repo is tied to one provider. Use 4 GB RAM if you can (it runs 4 databases, 4 services, Redis, the gateway and monitoring); give it a **static IP** so the hostname keeps working.

## 0. A fresh Ubuntu server (skip if you already have Docker on one)

Any Ubuntu 22.04/24.04 VM with 4 GB RAM, a **static public IP** and ports 22, 80
and 443 open in the provider's firewall (not your home laptop - the router and
ISP get in the way). On it:

```bash
git clone https://github.com/AegixHQ/borewell-platform && cd borewell-platform
bash tools/go-live/bootstrap-vm.sh     # Docker, git, make, 2 GB swap; prints your IP
```

Log out and back in once, point your DuckDNS name at the printed IP, then continue
below. (On Oracle Cloud's Ubuntu image also open 80/443 in the server's own
iptables: `sudo iptables -I INPUT 5 -p tcp --dport 80 -j ACCEPT`, same for 443,
then `sudo netfilter-persistent save`.)

## 1. Get the code and create `.env.prod`

```bash
git clone https://github.com/AegixHQ/borewell-platform.git && cd borewell-platform
git checkout main
make prod-init DOMAIN=api.yourdomain.in EMAIL=you@yourdomain.in
```

This writes `.env.prod` (mode 600) and **generates the database password, JWT secret and Grafana password**. It never overwrites an existing file.

## 2. Fill in the `>>> YOU ENTER <<<` part of `.env.prod`

| Setting | Where it comes from |
|---|---|
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | **Optional backend-only integration; not required for the app pilot.** Leave blank while `PAYMENTS_ENABLED=0`. Only configure after a separate decision to operate the backend payment API. |
| `RAZORPAY_WEBHOOK_SECRET` | **Optional backend-only integration.** Leave blank while payments are disabled. If separately enabled, configure the webhook URL `https://api.yourdomain.in/v1/payments/webhook` for `payment.captured` and `payment.failed`. |
| `GOOGLE_CLIENT_IDS` | Step 6 below. Looks like `123456789012-abcdefghijklmnopqrstuvwxyz123456.apps.googleusercontent.com`. |
| `BOOTSTRAP_ADMIN_EMAIL` / `_PASSWORD` | Your admin login (12+ char password). Delete the password line after the first deploy. |

Every variable in `.env.prod` has a comment saying what it is, where to get it,
and a made-up `Example:` of the format. `make prod-check` rejects an example
pasted in unchanged. Leave Google blank to switch sign-in off. For the current
pilot, keep `PAYMENTS_ENABLED=0` and leave all Razorpay values blank; when
separately approved for backend-only use, Razorpay credentials are all-three-or-none.

## 3. Check it

```bash
make prod-check
```

Prints every mistake it can find (http origin, half-filled Razorpay, DNS not pointing yet, …) and the exact webhook URL. Fix until it says **Preflight passed**.

## 4. Deploy

```bash
make prod-deploy
```

Preflight → build → start with HTTPS (Let's Encrypt certificate is issued
automatically) → smoke test from the public address (routes, TLS, HSTS, port
80 redirect, closed ports, and configured optional integrations). For the
current pilot, payments should remain disabled. Re-run it any time
(`git pull && make prod-deploy`) to update.

If something fails: `tools/go-live/stack.sh logs --tail 100 gateway` (certificate) or `… platform-spine`. First time, you can add `LETSENCRYPT_CA_SERVER=https://acme-staging-v02.api.letsencrypt.org/directory` to `.env.prod` to avoid Let's Encrypt rate limits — phones won't trust that certificate; remove it for the real run.

## 5. Accounts

- Admin: created by step 2 on the first start. Then **delete `BOOTSTRAP_ADMIN_PASSWORD` from `.env.prod`** and `make prod-deploy` again.
- Contractor (public sign-up is closed on purpose): `make prod-contractor EMAIL=owner@yourdomain.in` (asks for a password).
- Customers and rig owners register in the app.

## 6. Google sign-in (optional)

In Google Cloud Console → APIs & Services → Credentials:
1. Configure the OAuth consent screen (External; add yourself as a test user while testing).
2. **Create OAuth client ID → Web application.** Copy the Client ID into `GOOGLE_CLIENT_IDS` in `.env.prod`, then `make prod-deploy`.
3. **Create OAuth client ID → Android**: package name `in.aegix.borewell`, SHA-1 = the one printed in the APK release notes (step 7; for CI-built APKs it is the same every time).

## 7. Build the phone app

GitHub repo → Settings → Secrets and variables → Actions → **Variables**: add `API_DOMAIN` = `api.yourdomain.in` and (if using Google) `GOOGLE_WEB_CLIENT_ID` = the *Web* client ID. Then Actions → **Build demo APK** → Run workflow (inputs can stay blank). The APK appears on a draft release; install it on an arm64 Android phone (allow "install unknown apps").

## 8. Verify the pilot app

1. Register a customer and submit a job. As the contractor, generate a
   quotation and request a rig; as the rig owner, accept the booking; then
   have the customer review and approve the quotation.
2. As the contractor, advance the job through its stages and record actual
   depth/cost at completion. Confirm the customer can view job progress and
   the completed result.
3. Confirm the app has no payment, cash-received or payment-status controls.
   Settlement is external. Keep `PAYMENTS_ENABLED=0`; do not enable live
   Razorpay keys or run a real-money test for this app pilot.
4. Run `make prod-backup` once and schedule it:
   `0 2 * * * cd /path/to/borewell-platform && ./infra/backup/backup.sh`
   (see [infra/backup/README.md](../../infra/backup/README.md); copy backups
   off the server too).

## Not covered (be aware)

- **Play Store release:** the CI APK is signed with Expo's debug key — fine to install directly, not for the Play Store (needs your own upload keystore).
- The legacy backend cash-confirmation API has no per-contractor ownership
  ([SECURITY.md](../../SECURITY.md) #10); it is not exposed by the current app.
- Single server, no high availability. Razorpay KYC/settlement is relevant only
  if its optional backend-only integration is separately enabled.
- No live server or physical-phone test is claimed by repository CI. The
  tooling is tested (`tools/go-live/tests`, CI), and the compose files are
  validated; the first live run must still be checked on the target VM.
