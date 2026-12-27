# Anticlock Social Studio staging

This stack uses a separate Compose project, PostgreSQL volume, Redis service and Traefik router names. The example hostnames are proposed values. Create DNS records for the chosen web and API hosts on the staging VPS, and verify they do not overlap existing production hosts before starting.

Copy `.env.staging.example` to `.env.staging` in this directory and provision staging-only credentials. The PostgreSQL password must contain URL-safe characters, such as the output of `openssl rand -hex 32`. Generate independent values for `JWT_SECRET`, `OTP_HASH_SECRET`, `FITNESS_DATA_ENCRYPTION_KEY` and `SOCIAL_STUDIO_TOKEN_KEY` with the same command. Do not copy the production database, JWT secret, private bucket or provider credentials. Configure an active AI provider key because the API requires one at startup. Use a separate private R2 bucket for staging.

Configure real OTP delivery and create an eligible test business and member using staging services. Production mode rejects development OTP bypasses. Set both R2 bucket names to staging-only buckets and restrict the staging credentials to those buckets; the application otherwise defaults its public bucket to a production name. The stack starts with Social Studio and provider writes disabled. Add the provider variables from `apps/api/.env.example` to `.env.staging` and enable them only for the test accounts after registering the exact HTTPS callbacks.

From the repository root, run the following after provisioning the VPS, Docker, the existing Traefik network and DNS.

```sh
docker compose --env-file deploy/staging/.env.staging -f deploy/staging/docker-compose.yml config --quiet
docker compose --env-file deploy/staging/.env.staging -f deploy/staging/docker-compose.yml up -d --build
docker compose --env-file deploy/staging/.env.staging -f deploy/staging/docker-compose.yml ps
```

The API entrypoint migrates the staging database at startup and disables seeding. For multiple API replicas, run migrations separately before scaling. The web app uses `https://STAGING_WEB_HOST/studio`; provider callbacks are on that host under `/api/studio/oauth/<provider>/callback`. The Meta webhook is `https://STAGING_API_HOST/webhooks/studio/meta`.

Use `docker compose --env-file deploy/staging/.env.staging -f deploy/staging/docker-compose.yml down` to stop the staging stack. Keep its volume unless intentionally retiring staging. Configure edge log redaction for callback query strings, authorization headers, request bodies and provider tokens. See the Social Studio guides in `docs/` for the permission and test checklist.
