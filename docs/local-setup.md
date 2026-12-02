# Local Development Setup

## Prerequisites

| Tool           | Version | Notes                                                                                                |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| Docker Desktop | ≥ 4.30  | On macOS, [Colima](https://github.com/abiosoft/colima) or [OrbStack](https://orbstack.dev/) work too |
| Node.js        | 22.x    | Use `nvm use` or install via [nvm](https://github.com/nvm-sh/nvm)                                    |
| pnpm           | 9.x     | Enable via `corepack enable`                                                                         |

## First-time setup

```bash
cp .env.example .env
pnpm dev:db:up
```

`pnpm dev:db:up` starts Postgres, Redis, and Mailpit in detached mode and waits until all three healthchecks pass.

## Common commands

| Command             | Description                                                    |
| ------------------- | -------------------------------------------------------------- |
| `pnpm dev:db:up`    | Start Postgres + Redis + Mailpit (detached, waits for healthy) |
| `pnpm dev:db:down`  | Stop all local infrastructure containers                       |
| `pnpm dev:db:reset` | **Destructive** — remove volumes and start fresh               |
| `pnpm dev:db:logs`  | Tail logs from all infrastructure containers                   |

## Running the dev servers

```bash
pnpm dev
```

`pnpm dev` first builds `core`, `shared-app` and `design-tokens` (no prior `pnpm build` is needed: turbo `dev` waits for each package build, and a watcher starts only after its own build), then starts watchers: `tsup --watch` for `core` and `shared-app`, `tsc -b --watch` for `design-tokens`, `nest start --watch` for the backend and Vite for web. Workspace packages always resolve through `dist/`, so edits in `core` or `shared-app` are rebuilt automatically and reach the running web app and backend. The backend needs `.env` (see below) with `JWT_SECRET` and `KEK_BASE64`, otherwise it logs a config error and waits. Mobile is started separately with `pnpm -F @power-budget/mobile start`. Rationale: `docs/mvp/ARCHITECTURE.md` section 4.

## Environment variables

Copy `.env.example` to `.env`. Never commit `.env`.

| Variable                          | Default                                                                    | Description                                                                                                                                                                          |
| --------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTGRES_PORT`                   | `5432`                                                                     | Host port for Postgres; change to avoid conflicts                                                                                                                                    |
| `REDIS_PORT`                      | `6379`                                                                     | Host port for Redis                                                                                                                                                                  |
| `MAILPIT_SMTP_PORT`               | `1025`                                                                     | Host port for Mailpit SMTP                                                                                                                                                           |
| `MAILPIT_UI_PORT`                 | `8025`                                                                     | Host port for Mailpit web UI                                                                                                                                                         |
| `POSTGRES_USER`                   | `power_budget`                                                             | Postgres superuser (dev-only)                                                                                                                                                        |
| `POSTGRES_PASSWORD`               | `power_budget`                                                             | Postgres password (dev-only)                                                                                                                                                         |
| `POSTGRES_DB`                     | `power_budget`                                                             | Default database name                                                                                                                                                                |
| `APP_DB_USER` / `APP_DB_PASSWORD` | `power_budget_app`                                                         | Least-privilege app role created by the compose init script                                                                                                                          |
| `DATABASE_URL`                    | `postgres://power_budget_app:power_budget_app@localhost:5432/power_budget` | Backend runtime connection (app role)                                                                                                                                                |
| `MIGRATION_DATABASE_URL`          | `postgres://power_budget:power_budget@localhost:5432/power_budget`         | Owner role for `db:migrate`, `db:roles`, drizzle-kit                                                                                                                                 |
| `REDIS_URL`                       | `redis://localhost:6379`                                                   | Full Redis connection string                                                                                                                                                         |
| `SMTP_HOST`                       | `localhost`                                                                | SMTP server host (points to Mailpit)                                                                                                                                                 |
| `SMTP_PORT`                       | `1025`                                                                     | SMTP port                                                                                                                                                                            |
| `SMTP_USER`                       | _(empty)_                                                                  | SMTP username (not required for Mailpit)                                                                                                                                             |
| `SMTP_PASSWORD`                   | _(empty)_                                                                  | SMTP password (not required for Mailpit)                                                                                                                                             |
| `SMTP_FROM`                       | `Power Budget <noreply@power-budget.local>`                                | Default sender address                                                                                                                                                               |
| `JWT_SECRET`                      | _(none, required)_                                                         | HS256 signing secret, at least 32 bytes (`openssl rand -base64 48`). The API refuses to boot without it (only `NODE_ENV=test` has a built-in test secret)                            |
| `CORS_ORIGINS`                    | `http://localhost:5173`                                                    | Comma-separated exact origins; `*.domain` allows direct HTTPS subdomains; a bare `*` is rejected at boot; unset means no cross-origin access                                         |
| `SWAGGER_ENABLED`                 | `true` (local)                                                             | Serves Swagger UI at `/docs` only when `true`; leave unset on deployments                                                                                                            |
| `RESEND_WEBHOOK_SECRET`           | _(empty)_                                                                  | Resend webhook signing secret (`whsec_...`). Unset means `POST /notifications/bounce` rejects every request                                                                          |
| `GOOGLE_OAUTH_CLIENT_ID`          | _(empty)_                                                                  | Google OAuth Web client ID (`....apps.googleusercontent.com`). Unset hides "Continue with Google" and `POST /auth/google` returns 404. No client secret needed                       |
| `TRUST_PROXY`                     | `loopback,linklocal,uniquelocal`                                           | Trusted proxies (Fastify `trustProxy`; hop counts are mapped to this default): picks the client IP for the per-IP auth rate limits. `true` trusts any `X-Forwarded-For`, so avoid it |

## Troubleshooting

**Port conflicts** — If another process is already using a port, override it in `.env`:

```dotenv
POSTGRES_PORT=5433
REDIS_PORT=6380
```

Then restart with `pnpm dev:db:down && pnpm dev:db:up`.

**Stuck or corrupted volumes** — Run the destructive reset (removes all local data):

```bash
pnpm dev:db:reset
```

**Mailpit UI** — View captured outgoing emails at <http://localhost:8025>.

**Connect to Postgres** — Use the `DATABASE_URL` from your `.env` (or `MIGRATION_DATABASE_URL` for the owner role). See [db-roles-and-migrations](runbooks/db-roles-and-migrations.md):

```bash
psql "$DATABASE_URL"
```

**Ping Redis**:

```bash
redis-cli -u "$REDIS_URL" ping
```

## Reference

- [ARCHITECTURE.md §4 — Infrastructure](./mvp/ARCHITECTURE.md) — services, ports, and credentials contract
- [ARCHITECTURE.md §10 — Local Dev](./mvp/ARCHITECTURE.md) — docker-compose topology details
