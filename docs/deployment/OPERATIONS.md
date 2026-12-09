# Production operations runbook

This runbook covers day-to-day operation of the Borewell pilot VM, including the protected operations tools, safe deployments, service checks, backups, and Google Compute Engine power states.

**Production entry point:** [https://borewelladi.duckdns.org](https://borewelladi.duckdns.org)  
**Operations dashboard:** [https://borewelladi.duckdns.org/ops/](https://borewelladi.duckdns.org/ops/)

The production stack is a single Ubuntu VM running Docker Compose. It is not a managed or multi-zone deployment. Keep the VM, its persistent disks, DNS, and backups in mind when making operational changes.

## 1. Operations URLs and access layers

All operations tools are routed through Traefik and the shared HTTP BasicAuth middleware.

| URL | Tool | Additional login |
|---|---|---|
| `/ops/` | Operations landing page | Shared BasicAuth |
| `/ops/grafana/` | Grafana dashboards | Grafana's own login |
| `/ops/prometheus/` | Prometheus UI, targets and PromQL | Shared BasicAuth |
| `/ops/db/` | Adminer (PostgreSQL administration) | PostgreSQL login |
| `/ops/redis/` | RedisInsight | No separate RedisInsight login in this image; shared BasicAuth is the access gate |

Use the full HTTPS URLs on the production domain. The operations tools are not intended to be exposed on separate public ports.

### Credentials are separate

1. **Operations BasicAuth:** username `opsadmin`; password is the one used to generate the bcrypt entry in `secrets/ops-dashboard.htpasswd`.
2. **Grafana:** its own account (normally `admin`) and the existing `GRAFANA_ADMIN_PASSWORD` in the VM's `.env.prod`.
3. **Adminer / PostgreSQL:** use the database credentials below. Adminer does not use the BasicAuth password as its database password.
4. **RedisInsight:** connects internally to Redis. Redis currently has no Redis password configured; do not expose RedisInsight or Redis itself outside the authenticated gateway.

Never paste credentials into tickets, commits, chat, or shell command arguments. Do not commit `.env.prod`, `secrets/ops-dashboard.htpasswd`, database dumps, or generated credentials.

### One-time BasicAuth setup

Run on the production VM from the repository root only if the htpasswd file has not already been created:

```bash
mkdir -p secrets
docker run --rm -it httpd:2.4-alpine htpasswd -nB opsadmin
```

Enter a strong, unique password and save the complete generated line to `secrets/ops-dashboard.htpasswd`, then:

```bash
chmod 600 secrets/ops-dashboard.htpasswd
```

Do not overwrite an existing working file unless intentionally rotating the operations password.

## 2. PostgreSQL and Redis administration

### Adminer

Open `https://borewelladi.duckdns.org/ops/db/`, pass the operations BasicAuth prompt, then choose **PostgreSQL**.

| Field | Value |
|---|---|
| System | PostgreSQL |
| Server | One of the Docker hostnames below |
| Username | `borewell` |
| Password | Existing `POSTGRES_PASSWORD` value from `.env.prod` |
| Database | Matching database name below |

| Server hostname | Database |
|---|---|
| `postgres-platform-spine` | `platform_spine` |
| `postgres-quotation` | `quotation` |
| `postgres-resource-network` | `resource_network` |
| `postgres-payments-data` | `payments_data` |

The database hostnames resolve only on the Docker network. Do not substitute `localhost` in Adminer and do not publish PostgreSQL port 5432.

**Before destructive SQL, schema edits, or manual data repair:** take a fresh backup, identify the affected service and table, and verify the intended change. Prefer application APIs and Alembic migrations over manual schema edits.

### RedisInsight

Open `https://borewelladi.duckdns.org/ops/redis/`. The deployment preconfigures RedisInsight to use:

- Host: `redis`
- Port: `6379`
- Database: `0`
- Password: none in the current stack

RedisInsight's data is stored in the persistent `redisinsight_data` volume. The encryption key is `RI_ENCRYPTION_KEY`, falling back to `JWT_SECRET` if no dedicated value is set. If a dedicated key is configured, preserve it for the lifetime of that volume. Changing or losing the key can make stored RedisInsight credentials unreadable.

Do not expose Redis port 6379 publicly. Redis has no authentication in this deployment and relies on private Docker-network access.

## 3. Monitoring and Grafana

Grafana is available at `/ops/grafana/`; Prometheus is available at `/ops/prometheus/`.

Prometheus scrapes the four backend services every 15 seconds:

- `platform-spine:8000`
- `quotation:8000`
- `resource-network:8000`
- `payments-data:8000`

The Prometheus server is configured with the `/ops/prometheus/` route prefix. Grafana's provisioned datasource must therefore use:

```text
http://prometheus:9090/ops/prometheus/
```

This is configured in `infra/monitoring/grafana/provisioning/datasources/prometheus.yml`. Do not change it back to the unprefixed `http://prometheus:9090` URL while Prometheus is running with that route prefix.

### Quick checks

Run from `~/borewell-platform` on the VM:

```bash
# Service/container state
docker compose --env-file .env.prod -f docker-compose.prod.yml ps

# Scraper and monitoring logs
docker compose --env-file .env.prod -f docker-compose.prod.yml logs --tail=100 prometheus grafana

# Prometheus target health, queried from inside the Prometheus container
docker compose --env-file .env.prod -f docker-compose.prod.yml exec prometheus \
  wget -qO- http://localhost:9090/ops/prometheus/api/v1/targets

# Confirm the Prometheus up metric
docker compose --env-file .env.prod -f docker-compose.prod.yml exec prometheus \
  wget -qO- 'http://localhost:9090/ops/prometheus/api/v1/query?query=up'
```

All four backend targets should report `health: up`; the `up` query should return value `1` for each healthy target. A target can be UP while a Grafana panel still shows no data: check Grafana's datasource health and the panel's PromQL query before changing scrape configuration.

A newly provisioned Grafana datasource is loaded when Grafana starts. After changing the datasource YAML, recreate Grafana:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml \
  up -d --force-recreate grafana
```

Some rate and latency panels need request traffic over their query window before they show values. An empty panel immediately after deployment is not, by itself, proof that scraping is broken.

## 4. Routine deployment

The preferred deployment path is the repository's guarded script:

```bash
cd ~/borewell-platform
git checkout main
git pull --ff-only origin main
make prod-check
make prod-deploy
```

The deploy script reads the existing `.env.prod`, runs preflight checks, builds/starts the production stack with the TLS overlay, and performs smoke tests. Review its output; do not regenerate production secrets as part of a normal deploy.

For a targeted restart after a configuration-only change, direct Compose commands must explicitly load `.env.prod`:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml \
  up -d --force-recreate grafana
```

Without `--env-file .env.prod`, Compose may treat required production variables as unset. The helper scripts under `tools/go-live/` load the production environment for the Make targets.

After deployment:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml ps
make prod-smoke
```

Confirm the APIs, databases, Redis, gateway, monitoring tools and admin tools are running. For a complete runbook and rollback procedure, see [PRODUCTION.md](PRODUCTION.md).

## 5. Stop and start the production VM

Stopping or suspending the Google Compute Engine VM is different from stopping the Docker stack.

### Stop — recommended when the pilot is not needed

A stopped VM does not incur normal vCPU/RAM runtime charges. Persistent disks and any reserved/static external IP can still incur charges. An ephemeral external IP can be released when the VM is stopped and may change on the next start.

Before stopping:

1. Confirm there is no deployment, migration, backup, or active customer operation in progress.
2. Take/verify a recent database backup if the data matters.
3. Stop the VM from Google Cloud Console, or use `gcloud compute instances stop` with the correct instance and zone.

Start it again with the Console or `gcloud compute instances start`. Docker's restart policies bring the services back after the VM and Docker daemon start; verify them with the commands in section 4.

**DNS check after start:** if the VM uses an ephemeral external IP, check the VM's current external IP and update the DuckDNS A record before expecting the domain to work. A reserved static IP avoids this address change but has its own billing implications; check current GCP pricing before reserving one.

### Suspend — use only when preserving memory state matters

Suspend saves the VM's memory state so it can resume rather than perform a fresh OS boot. It is not the cost-saving default: saved-memory storage is billable, and disks/network resources continue to have their own charges. Suspension can also be subject to capacity and supported-configuration limits.

For this Docker Compose deployment, preserving RAM is normally unnecessary. Use **Stop** for an ordinary pause; use **Suspend** only when there is a specific need to resume the same in-memory processes.

### What remains billable while stopped

- Persistent boot and data disks.
- Reserved/static external IP resources, according to their attachment/use state.
- Other separately provisioned resources that remain allocated.

Stopping the VM does not delete its disks or database volumes. Do not delete disks or Docker volumes as a way to stop compute billing; that can destroy production data.

## 6. Backups and recovery

Create a database backup from the repository root:

```bash
make prod-backup
```

The backup script dumps all four PostgreSQL databases. Read [the backup guide](../../infra/backup/README.md) for retention, restore, and off-VM copy considerations.

A backup stored only on the production VM is not protection against VM/disk loss. Keep a separate, access-controlled copy somewhere outside the VM before treating the deployment as recoverable.

Do not run `docker compose down -v` on production: `-v` removes named volumes and can delete the live databases and monitoring state.

## 7. Troubleshooting checklist

| Symptom | First checks |
|---|---|
| `/ops/` returns 404/502 | Check Traefik and `ops-dashboard` container logs and router labels. |
| Adminer loads but cannot connect | Check the selected Docker hostname, database name, username and existing DB password. |
| RedisInsight cannot connect | Check Redis health and confirm host `redis`, port `6379`; do not expose Redis publicly. |
| Grafana says “No data” | Check Prometheus targets, datasource health, the `/ops/prometheus/` datasource URL, then panel PromQL and traffic volume. |
| Domain stops resolving after VM restart | Check the VM's current external IP and DuckDNS A record. |
| Services do not return after VM start | Check Docker daemon status, then `docker compose ... ps` and service logs. |
| Compose reports missing passwords/domain | Include `--env-file .env.prod` in direct Compose commands; do not recreate the env file. |

Useful logs:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml logs --tail=100 gateway
docker compose --env-file .env.prod -f docker-compose.prod.yml logs --tail=100 ops-dashboard adminer redisinsight
docker compose --env-file .env.prod -f docker-compose.prod.yml logs --tail=100 prometheus grafana
```

## 8. Security rules

- Keep the operations BasicAuth gate enabled for every `/ops/*` route.
- Keep Adminer and RedisInsight internal to the Docker network; never publish their container ports.
- Never publish PostgreSQL 5432 or Redis 6379 to the internet.
- Keep `.env.prod`, `secrets/ops-dashboard.htpasswd`, database dumps, and encryption keys out of Git.
- Keep the RedisInsight encryption key stable while its data volume exists.
- Take a backup before manual database changes or destructive operations.
- Rotate credentials deliberately and update the relevant service configuration; do not regenerate all secrets during routine deployment.
