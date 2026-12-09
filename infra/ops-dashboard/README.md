# Operations dashboard

The production operations landing page is served at `/ops/`. It links to monitoring and database administration tools. Every tool is routed through the shared Traefik BasicAuth gate.

## One-time server setup

On the production VM, from `~/borewell-platform`:

```bash
mkdir -p secrets
docker run --rm -it httpd:2.4-alpine htpasswd -nB opsadmin
```

Enter a strong unique password. Save the complete output line to `secrets/ops-dashboard.htpasswd` and run `chmod 600 secrets/ops-dashboard.htpasswd`. Do not commit this file.

For an existing installation, RedisInsight uses `JWT_SECRET` as its initial encryption-key fallback. You can create a separate key and add `RI_ENCRYPTION_KEY=<64 hex characters>` to `.env.prod`:

```bash
openssl rand -hex 32
```

Keep the same key for the lifetime of the RedisInsight data volume. Losing/changing it can make stored RedisInsight credentials unreadable.

## Deploy

```bash
make prod-deploy
```

Open `https://<PUBLIC_DOMAIN>/ops/`. The browser asks for the operations username/password. Grafana keeps its separate `admin` login using `GRAFANA_ADMIN_PASSWORD`.

## Tools

- `/ops/` — operations landing page
- `/ops/grafana/` — Grafana service dashboards
- `/ops/prometheus/` — Prometheus targets and PromQL
- `/ops/db/` — Adminer for PostgreSQL
- `/ops/redis/` — RedisInsight, preconfigured to connect to the internal Redis service

### PostgreSQL

Adminer supports all four database containers. On its login screen choose PostgreSQL and enter one of these Docker hostnames:

- `postgres-platform-spine` — database `platform_spine`
- `postgres-quotation` — database `quotation`
- `postgres-resource-network` — database `resource_network`
- `postgres-payments-data` — database `payments_data`

Username is `borewell`; the password is the existing `POSTGRES_PASSWORD` in `.env.prod`. Adminer does not receive or store that password from the environment.

### Redis

RedisInsight is preconfigured for host `redis`, port `6379`, database 0. Redis currently has no password configured in this stack. Access to its browser interface is protected by the operations BasicAuth gateway and its container has no published host port.

## Security

- The dashboard, Grafana, Prometheus, Adminer and RedisInsight are behind Traefik BasicAuth.
- Grafana has its own login as a second layer.
- Adminer requires the PostgreSQL credentials on its login page.
- RedisInsight has no built-in login in its Docker image; do not publish its port or bypass the Traefik BasicAuth route.
- PostgreSQL and Redis ports remain private. Never publish 5432 or 6379 to the public internet.
- Direct database edits can permanently alter production records. Take a backup before destructive SQL or schema changes.


## Monitoring note

Prometheus is served with the `/ops/prometheus/` route prefix. Grafana's
provisioned Prometheus datasource must therefore point to
`http://prometheus:9090/ops/prometheus/`. If the datasource configuration is
changed, recreate Grafana so provisioning is reloaded:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml \
  up -d --force-recreate grafana
```

If Grafana panels show “No data”, check that all four Prometheus scrape targets
are UP, then check datasource health and the panel's PromQL expression. Some
rate/latency panels need recent request traffic before they display a value.
See [the production operations runbook](../../docs/deployment/OPERATIONS.md)
for complete checks and troubleshooting.

## VM lifecycle

For the recommended Google Compute Engine stop/start procedure, ephemeral-IP
and DNS considerations, persistent-disk billing, and why Stop is normally
preferable to Suspend for this Docker deployment, see
[Production Operations — Stop and start the VM](../../docs/deployment/OPERATIONS.md#5-stop-and-start-the-production-vm).
