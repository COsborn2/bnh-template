# Bun Full-Stack Starter — agent notes

Bun + Turborepo monorepo. `apps/web` = Next.js 16 App Router (port 3000, rewrites
`/api/*` and `/ws`), `apps/api` = Hono REST + better-auth (port 3001), `apps/ws` = Bun
WebSocket service (port 3002), `apps/migrate` = drizzle migration runner, `apps/cron` =
scheduled cleanup, `packages/shared` = shared types, `packages/db` = drizzle schema +
client, `packages/email` = React Email templates + sender, `packages/otel` = tracing,
`packages/test-support` = the network guard tests preload. The
Caddy edge proxy is a published image (`ghcr.io/cosborn2/bnh-template/proxy`) configured
by environment variables.

<!-- template-only -->
- This repo is a template: `bin/create.ts` scaffolds new apps from it, replacing the
  placeholders `MyApp` (display name), `myapp` (db name), `@app/` (workspace scope) and
  `bun-template` (repo name). Every file that contains one of those must be listed in
  `REPLACEMENT_FILES` in `bin/create.ts`. `infra/proxy` (the Caddy source) lives only
  here. README.md and DEPLOYMENT.md are copied into scaffolded apps: keep them generic
  and keep the placeholders. CI's `scaffold` job creates an app and fails on any
  leftover placeholder.
- Anything in a copied file that only makes sense here (the generator, the `scaffold`
  CI job, the proxy build) goes between template-only markers, which scaffolds cut:
  `<!-- template-only -->`…`<!-- /template-only -->` in Markdown (whole lines, or
  inline within a paragraph — never inside a code fence), `# template-only`…
  `# /template-only` lines in YAML and shell (not inside a backslash-continued
  command). Markdown only a scaffold should show goes in an HTML comment opened by a
  `<!-- scaffold-only` line and closed by a `-->` line. This block is wrapped that way.
  `bin/create.test.ts` checks the scaffolded workflows and docs.
- Scaffolds copy `bun.lock` (it is in `REPLACEMENT_FILES`, renamed with the
  workspaces) and install from it, so new apps start on the template's tested versions
  and the release-age gate never blocks `bun create` or the `scaffold` job.
- New projects start from the Railway template `bun-nextjs-hono-starter`.
  `infra/railway-template/template.json` says what it must contain; when a service gains a
  required variable, a port or a health check, change that file and the template itself
  (its README says how), and `bun infra/railway-template/check.ts` lists what still differs.
<!-- /template-only -->
- Never hardcode a product name in user-facing copy — read `NEXT_PUBLIC_APP_NAME` /
  `APP_NAME` (fallback `MyApp`).
- Typecheck: `bun run lint` inside a workspace = `tsc --noEmit` (in `apps/web` too);
  root `bun run lint` = ESLint over the whole repo + `turbo lint` (typecheck of every
  workspace). CI runs the root command, so all workspaces must typecheck.
- Tests: `bun test` inside a workspace; root `bun run test` = `turbo test`. The API
  suites in `apps/api/src/__tests__` need a real Postgres + Redis (`DATABASE_URL`,
  `REDIS_URL`); `bun run test:integration` provisions disposable dockerized ones.
  Tests never leave the machine: each workspace's `bunfig.toml` preloads
  `@app/test-support/preload`, which fails any test that reaches a non-loopback host
  (fetch, sockets, DNS), even when the code swallows the error. Fake a third party at
  that edge (`fakeHttpHost`/`fakeDnsHost` in
  `packages/test-support/src/network-guard.ts`); the API's are in
  `apps/api/src/__tests__/network-fakes.ts` (DNS MX lookups, Have I Been Pwned,
  Turnstile). A new workspace with tests needs the same preload. Web component tests are
  colocated `*.test.tsx` files using `renderToString`. bun's `mock.module` lasts
  until the end of the test file that calls it (mocks a preload installs apply to every
  file) — import `./x.js?real` for the real module inside a file that mocks it.
- DB latency is round trips, not execution: `packages/db` uses node-postgres
  (one round trip per query, directly or through a transaction-mode
  PgBouncer). On hot paths, join related rows in instead of fetching rows and
  then looking names up, and put independent reads in one `Promise.all`.
  Never add connection startup parameters (PgBouncer refuses the connection)
  or session-level `SET`s — use `SET LOCAL` in a transaction.
  `db.execute()` returns node-postgres's `{ rows }`. drizzle leaves columns
  unqualified in single-table selects, so a correlated `sql` subquery's
  `a = b` can bind both sides to the inner table — use a join, or check
  `.toSQL()`. Index the columns a hot query filters on (Postgres doesn't
  index foreign keys for you). DEPLOYMENT.md "Database Performance" covers
  the driver choice and tuning.
- Migrations: edit `packages/db/src/schema.ts`, then root `bun run db:generate` and
  `bun run db:migrate`. Never hand-write migration SQL; never rewrite a published
  migration (`apps/migrate/src/migrations.test.ts` pins them).
- Dependencies: root `bunfig.toml` refuses package versions published in the last
  3 days (`minimumReleaseAge`) and Dependabot waits 4 (`cooldown`). "Blocked by
  minimum-release-age" means the version is too new: use an older one, or pass
  `--minimum-release-age 0` for an urgent fix.
  `scripts/check-peer-deps.ts` (CI Build) fails when an installed package gets a
  peer outside its declared range (Bun links it anyway), so bump a package and its
  peers together. Every pin (a Dependabot `ignore` rule, a root `overrides` entry)
  needs an entry in `.github/dependency-pins.yml` with its reason, a
  machine-checkable `ready-when` and lift steps; `bun scripts/dependency-pins.ts
  check` (CI Lint) fails otherwise. OpenTelemetry stays on its 2.x line
  (`@opentelemetry/api` 1.9.x, 2.x packages, 0.2xx experimental ones) until
  `@vercel/otel` supports 3.x; move the whole family in one PR.
- Never log or trace a raw error: a failed query's message and stack carry its values
  (password hashes, session tokens). Log `errorLogValue(err)` in the API and
  `loggableError(err)` (`@app/otel/errors`) elsewhere, log request paths through
  `loggablePath`, and never log an emailed link, its token or an email address.<!-- template-only -->
  The proxy's logs keep to this too (`log_format` in `infra/proxy/Caddyfile`).<!-- /template-only -->
- A secret's example value (`.env.example`, DEPLOYMENT.md) also goes in `EXAMPLE_SECRETS`
  (`packages/shared/src/example-secrets.ts`), which built services always refuse.
- Verifying an address signs nobody in (`autoSignInAfterVerification: false`): anyone
  can register someone else's address, so its link lands on sign-in. Keep it that way,
  with `revokeSessionsOnPasswordReset`.
- Passkeys: bound to `BETTER_AUTH_URL`'s hostname (DEPLOYMENT.md "Passkeys"). Their
  endpoints are better-auth's own, so what an impersonating admin may not do is listed
  in `PASSKEY_WRITE_PATHS` (`lib/auth.ts`), not guarded in a route.
  `apps/api/src/bundle-startup.e2e.ts` boots the built API: `bun build` can order
  modules differently from the runtime, which the other suites never see.
- "Signed out" in the web app is `sessionState(useSession()) === "signed-out"`
  (`lib/session-state.ts`): a session fetch that failed is not a sign-out.
- Hono middleware uses `defineMiddleware` from `hono/handler`, not the deprecated
  `createMiddleware` (ESLint refuses it). After `await next()`, `c.req.routePath` is
  the middleware's own pattern: use `respondingRoutePath(c)` (`middleware/trace-http.ts`).
- Icons: use named imports from `lucide-react`; they render explicit SVGs in both
  server and client components. Font Awesome imports are blocked by ESLint.
- Shared presentation comes from the standalone `COsborn2/ui` repository
  (https://github.com/COsborn2/ui), published as `@cosborn2/ui`. Use the local UI
  adapters; import each component and its CSS entry. Keep auth/state/network
  policy in the app. Package releases are managed in the standalone UI repository.
- The web app's neobrutalist look (modelled on neobrutalism.com) lives in
  `apps/web/src/app/theme.css` (`--bnh-*` tokens, `--app-*` ink/fill/shadow tokens,
  Tailwind mapping) and `ui-overrides.css` (component restyling in the `overrides`
  layer). Restyle shared components there by class name instead of wrapping or forking
  them; prefer the shared `Surface` adapter over hand-rolled card markup, and the local
  `Tag` and `SectionHeading` (`app-*` classes in `globals.css`) over one-off badges and
  section titles. Use the `Input` and `Select` adapters for fields and the `Switch`
  adapter for on/off settings (never a hand-rolled toggle); a field they can't
  express (a textarea, an input wrapped with an icon or chips) takes `app-field` on
  the element that draws its border so it focuses like `Input`, with no inline
  box-shadow, transform or transition. Field text is at least 16px on touch screens
  (`pointer-coarse:text-[16px]` beside a smaller size; the shared fields do this
  themselves): iOS Safari zooms the page into a focused field under 16px. Never turn
  zoom off in the viewport instead. `font-display` headings are bold and uppercase
  without extra classes.
  In markup and inline styles use ink rules (`border border-ink`, `2px solid
  var(--app-ink)`), hard `var(--app-shadow-*)` shadows (never blur or soft drop
  shadows), square panels, 4px controls, and `var(--bnh-radius-pill)` instead of `999`.
- `next dev` writes `apps/web/AGENTS.md` (which `apps/web/CLAUDE.md` imports) and
  rewrites `apps/web/next-env.d.ts`; all three are committed on purpose.
