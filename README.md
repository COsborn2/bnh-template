<!-- template-only -->
# Bun Full-Stack Starter
<!-- /template-only -->
<!-- scaffold-only
# MyApp

Built from the [Bun Full-Stack Starter](https://github.com/COsborn2/bnh-template) template.
-->

A production-ready Bun monorepo with Hono, Next.js, PostgreSQL, Redis, better-auth, and a Caddy edge proxy. It is designed to work well locally and to deploy cleanly as separate services on Railway.

<!-- template-only -->
## Quick Start

### One-time setup

The `create-bnh` command runs from a local checkout of this repo (it is not
published to npm):

```bash
git clone https://github.com/COsborn2/bnh-template.git
cd bnh-template
bun link
```

`bun link` registers the local `create-bnh` package globally, so `bun create
bnh` works from anywhere and scaffolds from this checkout.

### Create a new project

```bash
bun create bnh my-app
```

This scaffolds a new project from the template, replaces placeholder names,
installs dependencies, and initializes a git repo.

### Get the latest template source

Because the linked command copies straight from your checkout, updating it is
just:

```bash
# In the bnh-template repo
git pull
```

The next `bun create bnh` automatically uses the updated source — there is no
publish or reinstall step.

<!-- /template-only -->
## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Bun |
| API | Hono |
| Frontend | Next.js, React |
| Database | PostgreSQL, Drizzle ORM |
| Realtime | Bun WebSocket server, Redis pub/sub |
| Auth | better-auth |
| Email | Resend, React Email |
| Edge proxy | Caddy |
| Styling | Tailwind CSS |
| Monorepo | Turborepo, Bun workspaces |

## Features

- Email/password authentication with email verification. The link verifies the address and lands on sign-in: it signs nobody in, so an address someone else registered never opens their account
- Google OAuth support that can be disabled by leaving credentials unset (its buttons go with it)
- Passkey sign-in (`@better-auth/passkey`), added and removed under Settings → Passkeys; nothing to configure, but a passkey only works on the hostname it was created on (see [Passkeys](./DEPLOYMENT.md#passkeys))
- Password reset (which signs out every session) and password-changed email flows
- Self-service change-email and delete-account flows, both confirmed by email, plus connected-accounts (link/unlink Google) and a set-password path for OAuth-only users, all on the settings page
- Username support with availability checking
- Generated bot avatars: every account gets a random one at sign-up and can customize it in settings (a dependency-free SVG renderer in `packages/shared`, rendered and stored by the API, shown on the dashboard and next to chat messages)
- Admin API and built-in admin UI
- Cloudflare Turnstile on auth flows
- Have I Been Pwned password checks
- Disposable email blocking
- Redis-backed rate limiting with an in-memory fallback and per-recipient email send limits
- Standalone WebSocket service with Redis fan-out and multi-instance presence
- Structured JSON logging (winston) with request IDs and trace correlation on the API, and no query values, emailed-link tokens or addresses in logs or traces
- Opt-in OpenTelemetry tracing across web, API, WS, and per-query DB spans
- Proxy-ready deployment topology for Railway and similar platforms
- Dockerfiles for each deployable service
- Gated CI/CD: GHCR image publishing plus a single Railway environment patch per deploy
- Security headers on every web response (HSTS, COOP, a skeleton CSP, X-Frame-Options, nosniff, Referrer-Policy)
- API tests covering auth, admin, security, and usernames; component tests for the web UI

## Monorepo Structure

```text
bun-template/
├── apps/
│   ├── api/       # Hono API server
│   ├── web/       # Next.js frontend
│   ├── ws/        # Standalone WebSocket server
│   ├── migrate/   # Drizzle migration runner
│   └── cron/      # Scheduled cleanup jobs
├── packages/
│   ├── db/        # Drizzle schema + database client
│   ├── email/     # React Email templates + sender
│   ├── otel/      # OpenTelemetry tracing helpers
│   ├── shared/    # Shared TypeScript types
│   └── test-support/ # The network guard every workspace's tests preload
├── docker-compose.yml
├── turbo.json
└── package.json
```

<!-- template-only -->
The template repo also holds `bin/` (the `create-bnh` generator) and `infra/proxy/` (the Caddy reverse proxy and its loading page). Scaffolded apps get neither: they run the proxy image this repo publishes.

<!-- /template-only -->
## Getting Started

**Prerequisites:** [Bun](https://bun.sh) 1.3+ and [Docker](https://docs.docker.com/get-docker/)

<!-- template-only -->
```bash
# Create a new app (see Quick Start for the one-time bun link setup)
bun create bnh my-app
cd my-app

# Review the generated env files
#   .env
#   apps/web/.env.local
```

<!-- /template-only -->
<!-- scaffold-only
```bash
# Install dependencies
bun install

# Create the local env files from the examples, then review them
cp .env.example .env
cp apps/web/.env.local.example apps/web/.env.local
```

-->
```bash
# Start PostgreSQL and Redis
docker compose up -d postgres redis

# Run migrations
bun run db:migrate

# Start local development
bun run dev
```

`next dev` writes `apps/web/AGENTS.md` (Next's agent rules; `apps/web/CLAUDE.md` only imports it) and both `next dev` and `next build` rewrite `apps/web/next-env.d.ts`. All three are committed so the tree stays clean; re-commit them when a Next upgrade changes their content. `next build` also downloads the Space Grotesk and Space Mono fonts from Google at build time (`next/font/google`) and self-hosts them, so an offline build fails at that step.

Local dev URLs:

- Web: [http://localhost:3000](http://localhost:3000)
- API: [http://localhost:3001/api/health](http://localhost:3001/api/health)
- WebSocket: `ws://localhost:3002`
- API docs: [http://localhost:3000/api/auth/reference](http://localhost:3000/api/auth/reference)

### Local Docker Services

The included `docker-compose.yml` starts:

- PostgreSQL 18 on `localhost:5433`
- Redis 8 on `localhost:6379`
- Jaeger (optional trace viewer) with its UI on `localhost:16686` — start it only when you want local traces

Useful commands:

```bash
docker compose up -d postgres redis
docker compose up -d jaeger
docker compose down
docker compose down -v
```

The default `DATABASE_URL` in `.env.example` already matches the Compose setup.

## Environment Variables

### Root `.env`

These are used by the API locally, and several are also shared by the WebSocket service.

| Variable | Local default | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5433/myapp` | Required |
| `BETTER_AUTH_SECRET` | `dev-secret-change-in-production` | Required. A built API refuses to start with this value |
| `BETTER_AUTH_URL` | `http://localhost:3000` | Required in deployed environments. Auth callbacks and email links derive from it |
| `PORT` | `3001` | API only |
| `APP_NAME` | `MyApp` | Optional |
| `RESEND_API_KEY` | empty | Optional locally — emails log to the console when unset (in production they are not sent, and a line says so); any non-empty value is used as a real Resend key |
| `EMAIL_FROM` | `MyApp <onboarding@resend.dev>` | Optional |
| `TURNSTILE_SECRET_KEY` | Cloudflare test key | Required in deployed environments. In production a test key refuses everyone |
| `TURNSTILE_HOSTNAMES` | unset | Optional; comma-separated hostnames whose Turnstile tokens the API accepts. Defaults to `BETTER_AUTH_URL`'s hostname |
| `GOOGLE_CLIENT_ID` | empty | Optional |
| `GOOGLE_CLIENT_SECRET` | empty | Optional |
| `REDIS_URL` | `redis://localhost:6379` | Required if you use the WebSocket flow |
| `WS_AUTH_URL` | `http://localhost:3001/api/auth/get-session` | Required for `apps/ws` |
| `WS_AUTHORIZE_URL` | `http://localhost:3001/api/ws/authorize` | Required for `apps/ws` |
| `WS_EVENTS_URL` | `http://localhost:3001/api/ws/events` | Required for `apps/ws` |
| `WS_API_SECRET` | `dev-ws-secret-change-in-production` | Required for API ↔ WS internal auth. Built, both refuse to start with this value |
| `DB_QUERY_LOGGING` | unset | Optional; set to `true` to log SQL queries |
| `DB_POOL_SIZE` | unset (`10`) | Optional; database connections per process. Must be a positive integer — anything else fails fast at startup |
| `LOG_LEVEL` | unset (`info`) | Optional; winston log level for the API's structured JSON logs |
| `RATE_LIMITS_DISABLED` | `false` | Optional; set to `true` to skip app rate limits in dev. Ignored in production |
| `HONEYCOMB_API_KEY` and other `OTEL_*` vars | unset | Optional; see [Observability](#observability). Tracing is a no-op when unset |

### `apps/web/.env.local`

| Variable | Local default | Notes |
|---|---|---|
| `NEXT_PUBLIC_APP_NAME` | `MyApp` | Optional |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare test key | Required in deployed environments |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Optional; the canonical public origin (same value as `BETTER_AUTH_URL`), baked in at build time. Sets `metadataBase` so canonical/Open Graph URLs are absolute; unset or empty means no `metadataBase` |
| `NEXT_ALLOWED_DEV_ORIGINS` | unset | Optional, dev only; comma-separated extra origins allowed to reach the Next dev server (LAN/phone testing) |

### Deployment-only variables

These are not needed for local dev, but they matter in Railway:

| Variable | Used by | Notes |
|---|---|---|
| `API_INTERNAL_URL` | `apps/web` | Required in Railway. Used by `apps/web/src/lib/server-api.ts` for server-side data fetching, and by `apps/web/src/proxy.ts`, which refreshes better-auth's cookie cache (`GET /api/auth/get-session`) on SSR page loads when the session-data cookie has expired |
| `RAILWAY_DOCKERFILE_PATH` | each Railway service | Only needed for the fallback where Railway builds from source instead of pulling GHCR images |

## Scripts

| Command | Description |
|---|---|
| `bun run dev` | Start API, web, and other watch-mode tasks |
| `bun run build` | Build all packages and apps |
| `bun run lint` | Lint the repo (ESLint) and typecheck every workspace (`turbo lint`) — CI runs exactly this |
| `bun run test` | Run the test suite (`turbo test`; the API suites need `DATABASE_URL` and `REDIS_URL`) |
| `bun run test:integration` | Run the whole test suite against a disposable dockerized Postgres + Redis on off-ports (54329/63799): migrates first, needs no `.env`, tears down on exit |
| `bun run db:generate` | Generate a Drizzle migration |
| `bun run db:migrate` | Apply pending migrations |
| `bun run db:seed` | Seed local example data using `.env`: creates `alice@email.com` (admin) and `bob@email.com` with the password `MyAppSeed!2026#Local7Hq` through better-auth's real sign-up (so it needs outbound network for the Have I Been Pwned check and the DNS MX lookup). Re-running resets both users. It refuses to run unless `DATABASE_URL` is on this machine (and `NODE_ENV` isn't `production`, and it isn't running on Railway); to seed another database on purpose, set `ALLOW_SEED=true` and your own `SEED_USER_PASSWORD` |

`bun run db:migrate` runs the same migration runner (`apps/migrate/src/migrate.ts`) that the production `migrate` image runs, so local migrations exercise the exact production code path and print friendly guidance if Postgres is unreachable. `bun run db:generate` still uses drizzle-kit.

### Running individual services

```bash
bun run --filter=@app/api dev
bun run --filter=@app/web dev
bun run --filter=@app/ws dev
```

### Testing notes

- `bun test` inside a workspace runs that workspace alone. Web component tests are colocated `*.test.tsx` files that render with `renderToString` from `react-dom/server` (no DOM); `apps/web/src/test/` holds the shared helpers (`fetch-mock.ts`, `router-stub.tsx`).
- bun's `mock.module` registrations last until the end of the test file that makes them (for example `apps/api/src/lib/rate-limits.test.ts` stubs `./redis.js`); ones a preload makes apply to every file. Before Bun 1.5 they leaked into every later file in the run. A suite that must load the real module beside its mock imports it as `./module.js?real` and casts to `typeof import("./module.js")` — see `apps/api/src/types/query-specifier-imports.d.ts`.
- The API suites (`apps/api/src/__tests__`) hit the real database and Redis; `bun run test:integration` is the zero-setup way to run them locally. They never need outbound network: `apps/api/src/test-preload.ts` installs `src/__tests__/network-fakes.ts`, which fakes the DNS MX lookup, the Have I Been Pwned range API and Turnstile's siteverify. Fake a new third-party integration there.
- Every workspace's tests preload a network guard (`packages/test-support`, wired up in each `bunfig.toml`): a test that reaches for anything but this machine, over `fetch`, a socket or DNS, fails, even when the code under test swallows the error. `fakeHttpHost` and `fakeDnsHost` from `@app/test-support/network-guard` answer for a host instead. A new workspace with tests needs the same `bunfig.toml`.

## Health Checks

These are the useful endpoints when you deploy the services separately:

| Service | Path |
|---|---|
| API | `/api/health` |
| Web | `/health` |
| WebSocket | `/health` |
| Proxy | `/robots.txt` |

## Observability

Distributed tracing is built in via OpenTelemetry. A single trace can span
`browser -> web -> api -> ws`, including per-query DB spans and the Redis
pub/sub hop between `api` and `ws`.

Tracing is **off by default** (zero overhead) until an exporter is configured.
It is vendor-neutral OTLP, so any backend works.

**View traces online (Honeycomb):**

1. Create an ingest API key at [honeycomb.io](https://www.honeycomb.io)
2. Set in `.env`:

   ```bash
   HONEYCOMB_API_KEY=hcaik_your_key_here
   HONEYCOMB_DATASET=myapp   # optional
   ```

3. Run the app — traces appear at [ui.honeycomb.io](https://ui.honeycomb.io).
   Nothing to self-host.

**View traces locally (Jaeger):**

Start just the Jaeger container (it doesn't depend on Postgres/Redis):

```bash
docker compose up -d jaeger
```

Then, instead of the Honeycomb key, set:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Then open the Jaeger UI at <http://localhost:16686>.

All tracing env vars (service-name overrides, DB span tuning) are documented
in `.env.example`.

**Structured logs:** the API logs JSON lines via winston. Every line carries an
`event` name and a `requestId` (honoring sanitized inbound `x-request-id` /
`x-correlation-id` headers, echoing `x-request-id` on responses), plus
`traceId`/`spanId` whenever tracing is active. Unhandled API errors surface to
clients as `{"error": message}` JSON with the matching HTTP status; unexpected
errors return a sanitized 500 and are logged as `api.unhandled_error`.

**Nothing secret in logs or traces:** a failed query's error carries the
query's values (a password hash, a session token), so errors are logged through
`errorLogValue` (`apps/api/src/lib/logger.ts`) or `loggableError`
(`@app/otel/errors`), which keep the SQL and the reason and drop the values;
better-auth's own lines and stray `console` calls go through the same filter.
Tokens in emailed links are redacted from request paths and span URLs, and an
email that couldn't be sent is logged without its link or recipient.

## Customizing the App

| What | Where |
|---|---|
| API routes | `apps/api/src/app.ts` (inline examples) and `apps/api/src/routes/` (`admin.ts`, `account.ts`, `ws.ts` mounted with `app.route`). Helpers: `readPagination`/`readEnumParam` for list endpoints, `rateLimitedOr429(() => consumeX(...))` for per-user limits inside a handler, `isUniqueViolation(err)` to map a UNIQUE-index race loser to `conflict()`, `guardImpersonation(c.get("auth"))` before writes a support session must not perform, `containsPattern(search)` for an `ILIKE` on what someone typed |
| Realtime authorization and event handling | `apps/api/src/routes/ws.ts` |
| Frontend routes | `apps/web/src/app/`. Signed-in pages (`/dashboard`, `/settings`) are server components that gate with `serverApiOrNull("/auth/get-session")` + `redirect("/auth/login")` and render a `*-client.tsx` shell with the SSR user as `initialUser` — follow that pattern for new signed-in pages |
| Web UI kit | `apps/web/src/components/ui/`: `Modal`/`ModalOverlay` (portal, scroll lock, Escape, focus trap; `ConfirmDialog` is built on it), `Pagination` + `PAGE_SIZE`, `DataTable` (horizontal scroll, `onRowIntent`), `Toaster` (error toasts persist), `PageLoading`, `Switch` (native checkbox, drawn as a retro slide switch by `ui-overrides.css`). Hooks in `apps/web/src/hooks/`: `useDismissOnOutside`, `useFocusTrap`, `useDocumentClass`, `usePrefetchOnIntent`, `useWebSocket`. The z-index contract (banner 40, menus 50, modals 100/200, confirmations 300, toasts 400) is documented in `globals.css` |
| Database schema | `packages/db/src/schema.ts` |
| Scheduled cleanup job and retention windows | `apps/cron/src/` |
| Email templates | `packages/email/` (shared `emailStyles`/`emailColors` tokens live in `templates/layout.tsx`) |
| Icons | Named imports from `lucide-react`, in server and client components alike (ESLint refuses Font Awesome) |
| List endpoints | `apps/api/src/lib/pagination.ts` (`readPagination`, `readEnumParam`) on the API and `apps/web/src/components/ui/pagination.tsx` + `apps/web/src/lib/pagination.ts` (`PAGE_SIZE`) on the web |
| Shared protocol types | `packages/shared/` |
| Proxy behavior | `infra/proxy/Caddyfile` in the template repo — the proxy is generic and env-driven, so scaffolded apps run its published image (`ghcr.io/cosborn2/bnh-template/proxy:latest`) rather than carrying the source |

The WebSocket protocol — subscribe/unsubscribe messages, the `presence` server message, the Redis backplane envelope kinds (`event`, `disconnect-user`, `revalidate-topic`, `presence-sync`), and the `4000`-`4999` application close-code convention (no client auto-reconnect; `4001` = disconnected by server) — is documented in [apps/ws/README.md](./apps/ws/README.md).

After schema changes:

```bash
bun run db:generate
bun run db:migrate
```

Note: the cron cleanup job deletes unverified accounts after 7 days (`apps/cron/src/retention.ts`). If you disable `requireEmailVerification` in `apps/api/src/lib/auth.ts`, remove that cleanup step or it will delete legitimate users.

## Admin

The app includes:

- Admin API endpoints exposed through better-auth
- A built-in `/admin` UI for users with the `admin` role
- User search, moderation, impersonation, session revocation, and deletion flows

The users list is served by `GET /api/admin/users` (`apps/api/src/routes/admin.ts`), which combines search, role, status and verified filters server-side and returns a true total. Impersonate/stop use soft navigation (`router.push` + `router.refresh`), and the banner re-probes whenever the signed-in user changes. `bun run db:seed` creates an admin user for local development.

In a deployed app, no account is an admin to begin with: [Make yourself an admin](./DEPLOYMENT.md#make-yourself-an-admin) in DEPLOYMENT.md has the steps for the first one. An admin can then promote others from `/admin`.

## Deployment

The [Railway template](https://railway.com/deploy/bun-nextjs-hono-starter) creates the whole Railway project in one step. Follow "Quick Start" in [DEPLOYMENT.md](./DEPLOYMENT.md#quick-start-the-railway-template), which also covers Turnstile, email, Google sign-in and your first admin account. The rest of that guide includes:

- recommended service layout
- GHCR image-based Railway service setup (with a source-build fallback)
- shared vs per-service variables
- GitHub environment and `RAILWAY_TOKEN` setup for gated deploys
- migration ordering and redeploy behavior
- public domain and private networking setup
- cron and migration-service guidance
- the manual `Redeploy All Services` runbook

### Container Publishing and Deploys

On pushes to `main`, CI detects affected services with `turbo query affected`,
builds only those images, and publishes them to GHCR as:

```text
ghcr.io/<owner>/<repo>/<service>:latest
ghcr.io/<owner>/<repo>/<service>:sha-<commit>
```

The workflow attaches OCI metadata, including `org.opencontainers.image.source`, so packages stay linked back to the repository.

Publishing and deploying are gated by the `production` GitHub environment. After all affected images are pushed, a single `railway-deploy` job commits one Railway environment patch that pins every changed service to its immutable `sha-<commit>` image while preserving dashboard-managed deploy settings (replicas, regions, restart policy). The services, images, previous images, and Railway patch workflow ID appear in the run summary for rollback reference.

A manually-triggered `Redeploy All Services` workflow (`.github/workflows/redeploy.yml`) rebuilds and redeploys everything from a selected ref — useful after env var changes, base-image CVE rebuilds, or a wedged environment. See DEPLOYMENT.md for the runbook.

For branch protection, require the `Docker Images` status check — it aggregates the dynamic per-service Docker jobs into one stable check name, and it also fails whenever lint, build, or test fail, so it is safe as the sole required check.

If you want anonymous `docker pull` access, make each package public in GitHub after its first publish. Anyone can then read your server code too, because the images include its source maps:

1. Open the package from the repository owner's `Packages` tab.
2. Open `Package settings`.
3. Under `Danger Zone`, choose `Change visibility` and set it to `Public`.

### Dependabot Auto-Merge

The Dependabot workflow approves and enables auto-merge for minor and patch updates, and for base images whose tag stays the same while its digest moves, after verifying that the PR only contains commits authored by Dependabot and signed by GitHub, and changes to package manifests, the lockfile or the image versions in Dockerfiles. It decides per dependency, so one major holds its whole PR for review.<!-- template-only --> Updates to the proxy's base image always wait for a review, because other apps run the published image.<!-- /template-only -->

For this to work safely:

1. Turn on **Allow auto-merge** under `Settings -> General -> Pull Requests`.
2. Protect `main` with required CI status checks (include the `Docker Images` aggregate check — it is sufficient on its own because it fails whenever lint, build, test, or any affected image build fails, so a broken Dependabot PR can never satisfy the required checks). If you require approvals, also turn on **Dismiss stale pull request approvals when new commits are pushed**.
3. Leave **Require branches to be up to date before merging** off. Dependabot doesn't reliably rebase a PR that has only fallen behind `main` (one image update merging leaves the package PRs behind, for example), so an approved PR can wait for the next weekly run. CI on `main` still tests every merge before it deploys.
4. Add a **Dependabot** secret (`Settings -> Secrets and variables -> Dependabot`, not Actions) named `DEPENDABOT_AUTOMERGE_PAT`: a fine-grained token that can reach only this repository. DEPLOYMENT.md "`DEPENDABOT_AUTOMERGE_PAT`" has the steps.

The workflow runs on `pull_request`, where a run Dependabot starts reads only Dependabot secrets: an Actions secret of the same name is empty there. (`pull_request_target` would read Actions secrets, but GitHub blocks that event by default in public repositories.) The PAT is used for both the approval and the merge: `github-actions[bot]` approvals fail when **Allow GitHub Actions to create and approve pull requests** is disabled (the recommended hardened setting) and may not satisfy branch-protection review requirements. Using the PAT for the merge also means the resulting merge triggers the normal `push` CI and deploy workflow. If the PAT belongs to your personal account, the approval and auto-merge will be attributed to you; use a machine user PAT if you want a bot identity instead (on a personal repository, that account needs a classic token: see DEPLOYMENT.md).

Fresh releases wait before they reach the app. The root `bunfig.toml` stops Bun from resolving any package version published in the last three days (`minimumReleaseAge`; installs from `bun.lock` are unaffected), and Dependabot's `cooldown` holds version updates for four days, so those PRs always clear that gate. Two kinds of update skip the wait, and can still merge themselves: Dependabot's security updates skip its cooldown, and `@cosborn2/ui` is exempt from both. To take an urgent fix sooner, run `bun update <package> --minimum-release-age 0`.

Dependabot doesn't update `.bun-version`, `packageManager` in the root `package.json`, the action versions in `.github/workflows`, or the images in `docker-compose.yml` and `scripts/integration-test.sh`. When it moves the `oven/bun` images to a new version, move the first two to match.

Dependabot checks weekly, on Mondays, and groups updates (OpenTelemetry, lint and type tooling, everything else), so a week arrives as about three PRs. To pull one sooner, use **Check for updates** on the repository's Dependabot page.

### Dependency Pins

Every hold that keeps a dependency off a newer version (a Dependabot `ignore` rule or a root `package.json` override) has an entry in `.github/dependency-pins.yml` with its reason, a condition for lifting it, and the steps. CI fails on a hold without one (`bun scripts/dependency-pins.ts check`), and the weekly `Dependency Pins` workflow opens an issue once a pin can go. `bun scripts/dependency-pins.ts ready` shows where each one stands.

CI also fails when an installed package gets a peer outside the range it declares (`bun scripts/check-peer-deps.ts`): Bun links it anyway, so upgrade a package and its peers together.

## Local Troubleshooting

If `bun run db:migrate` fails with:

```text
PostgresError: role "postgres" does not exist
```

that usually means your local Docker Postgres volume was created earlier with a different database user, and the current `DATABASE_URL` no longer matches it.

If you do not need to preserve local data, reset the local Postgres volume:

```bash
docker compose down -v
docker compose up -d postgres redis
bun run db:migrate
```

If you do need to preserve local data, update `DATABASE_URL` in `.env` to use the existing Postgres role instead of `postgres`.

<!-- template-only -->
### Upgrading local Postgres from 17

`docker-compose.yml` runs PostgreSQL 18 with a new volume, `pgdata18`. A 17 data directory can't be opened by 18, so the first `docker compose up` after this change starts an empty database. Migrate it, and seed it again if you use the seed:

```bash
docker compose up -d postgres redis
bun run db:migrate
```

Your old local data is still in the previous `pgdata` volume. Once you don't need it, find its exact name with `docker volume ls` (Compose prefixes it with the project name) and delete it with `docker volume rm`.

<!-- /template-only -->
If you have another Postgres running locally, prefer port `5433` for this repo. The included `docker-compose.yml` maps the container to `localhost:5433` to avoid conflicts with host-level Postgres installs.

## Shared UI package

The web app uses `@cosborn2/ui` through small adapters in `apps/web/src/components/ui`. Its source, React behavior tests, Storybook interaction and accessibility tests, versioning, and publication live in the standalone [COsborn2/ui repository](https://github.com/COsborn2/ui). The settings page uses the library's server-rendered header, navigation, cards, typography, and theme tokens. Auth, account security, app theme state, and notification timing remain local. Icons use named `lucide-react` imports. The library supplies plain per-component CSS and does not require Tailwind.

Import only the component entry and its CSS (`@cosborn2/ui/button` and `@cosborn2/ui/button.css`, for example). The root layout loads the theme once. Keep static composition in Server Components; interactive dialogs and menus establish their own client boundaries.

The app restyles the shared components rather than forking them, so it doubles as an example of heavy customization:

- `apps/web/src/app/theme.css` sets the `--bnh-*` tokens for the light and dark palettes in a neobrutalist style modelled on neobrutalism.com: cream paper, black ink rules, square panels, 4px controls, hard offset shadows, no backdrop blur, and one bright yellow for primary actions and selection. It also declares the `--app-*` ink, fill, and shadow tokens for app markup. Its `@theme inline` block maps the same tokens onto Tailwind utilities (`bg-bg-raised`, `bg-fill-pink`, `shadow-raised`, `border` widths), so app markup and shared components stay in step.
- `apps/web/src/app/ui-overrides.css` restyles individual components through their documented `bnh-*` class names. It lives in an `overrides` cascade layer declared in `globals.css` (`theme, base, components, overrides, utilities`), which beats the package's `components` layer without extra specificity while per-instance Tailwind classes still win.
- `apps/web/src/app/globals.css` makes every `font-display` heading bold and uppercase, and holds the app's own building blocks: `Tag` (`components/ui/tag.tsx`) for status labels, `SectionHeading` (`components/ui/section-heading.tsx`) for page sections, the `app-sticker` kicker, the `app-mark` highlighter, and `app-field`, which gives a hand-rolled textarea or wrapped input the same focus treatment as `Input` (a lift and a hard yellow shadow).

Change the look by editing those files.

Keep `@cosborn2/ui` pinned to an exact published version and commit the registry-backed `bun.lock` with dependency updates. CI uses frozen installs.<!-- template-only --> `bun run test:scaffold` checks that generated projects retain the public UI dependency and replace only their own workspace scope; the scaffold job also creates an app, installs it from the template's lockfile, and validates it.<!-- /template-only -->

Review `@cosborn2/ui` minor, major, and prerelease upgrades manually. Dependabot ignores its minor and major updates and keeps UI updates out of dependency groups. Automatic approval and merging require a patch update between two stable versions with complete version metadata; beta updates and missing metadata require manual review.

<!-- template-only -->
## License

[MIT](./LICENSE)
<!-- /template-only -->
