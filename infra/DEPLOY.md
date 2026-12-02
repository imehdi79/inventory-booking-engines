# Deploy to the VPS

Stack: Postgres 17 (named volume, not published), both APIs, two one-shot migrate containers and two scheduler containers (nightly demo reset, 03:00 UTC), behind the VPS's existing Traefik. The web apps deploy separately to Cloudflare Pages.

## One-time setup

1. DNS: `A` records for `inventory-api.mehdify.com` and `booking-api.mehdify.com` pointing at the VPS.
2. Find your Traefik names on the VPS:
   - network: `docker network ls` (the one Traefik is attached to), or `docker inspect <traefik-container> --format '{{json .NetworkSettings.Networks}}'`
   - certresolver: the `--certificatesresolvers.<NAME>...` flag or `certificatesResolvers` key in Traefik's static config
   - entrypoint: the compose file assumes `websecure`; change the `entrypoints` labels if yours differs.
3. Clone the repo and create the env file:
   ```bash
   git clone https://github.com/imehdi79/erp-crs-engines.git && cd erp-crs-engines/infra
   cp .env.prod.example .env.prod && chmod 600 .env.prod
   # fill TRAEFIK_NETWORK, TRAEFIK_CERTRESOLVER and every secret (openssl rand -base64 36)
   ```
   The Postgres passwords are applied only when the volume is first created. Changing them later means changing the roles in Postgres too.
4. First deploy, with demo data:
   ```bash
   ./deploy.sh --seed
   ```

## Every later deploy

```bash
cd erp-crs-engines/infra && ./deploy.sh
```

It pulls, builds the images, starts Postgres, runs both migrations, restarts the APIs, and curls both `/health` endpoints.

## Operations

- Logs: `docker compose -f docker-compose.prod.yml --env-file .env.prod logs -f inventory-api`
- Manual reset now: `docker compose -f docker-compose.prod.yml --env-file .env.prod exec -w /app/apps/booking-api booking-scheduler node dist/demo/reset.js`
- Nightly reset log: `docker logs erp-crs-prod-booking-scheduler-1` (shows the job output after 03:00 UTC).
- Rate limit: `RATE_LIMIT_AVERAGE` / `RATE_LIMIT_BURST` (per client IP, shared by both APIs); edit `.env.prod`, then `./deploy.sh`.
- Backup: `docker compose ... exec -T postgres pg_dump -U postgres inventory > inventory.sql` (same for `booking`). Demo data is rebuilt nightly, so backups matter little.
- Never run `docker compose down -v` here: it deletes the database volume.

## Cloudflare Pages

Set the repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and create the Pages projects `inventory-engine` and `booking-engine`. `.github/workflows/pages.yml` then deploys on every push to `main`. Without the secrets it skips. Attach `inventory.mehdify.com` and `booking.mehdify.com` in the Pages dashboard.
