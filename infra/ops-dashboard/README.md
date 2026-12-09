# Operations dashboard

The production operations landing page is served at `/ops/`. It links to Grafana and Prometheus and documents the internal application/data services. The dashboard and monitoring UIs share one Traefik BasicAuth gate; Grafana additionally retains its own login.

## One-time server setup

On the production VM, from `~/borewell-platform`:

```bash
mkdir -p secrets
docker run --rm -it httpd:2.4-alpine htpasswd -nB opsadmin
```

Enter a strong unique password when prompted. Put the complete output line into:

`secrets/ops-dashboard.htpasswd`

Keep this file private; it is ignored by Git. The username in the output can be changed from `opsadmin`.

Then deploy with the existing production wrapper:

```bash
make prod-deploy
```

Open `https://<PUBLIC_DOMAIN>/ops/`. The browser first prompts for the operations username/password. Grafana then prompts for its separate `admin` login using `GRAFANA_ADMIN_PASSWORD`.

## URLs

- `/ops/` — operations landing page
- `/ops/grafana/` — Grafana (same provisioned Borewell overview dashboard)
- `/ops/prometheus/` — Prometheus targets and PromQL UI

## Database and Redis access

PostgreSQL and Redis remain on the private Docker network and are not published through Traefik. This is intentional: the operations page identifies them, but does not provide a public SQL console. For direct database work, use a controlled server-side session; never publish ports 5432 or 6379 to the internet.

## Security

- Do not commit `secrets/ops-dashboard.htpasswd`.
- Use a unique long password; do not reuse the Grafana password.
- The operations UI and both monitoring interfaces are protected by Traefik BasicAuth.
- Keep Grafana's own authentication enabled.
- Do not expose PostgreSQL or Redis ports publicly.
