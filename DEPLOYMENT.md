# Deployment on Railway

This guide describes the recommended Railway deployment for this repo as a multi-service app:

- `Postgres` for PostgreSQL
- `Redis` for Redis
- `api` for the Hono API
- `web` for the Next.js frontend
- `ws` for the standalone WebSocket server
- `proxy` for the public Caddy entrypoint — runs the template repo's published image, not code from your app (see Step 3)
- `migrate` for applying schema migrations
- `cron` as an optional scheduled-job service

This guide assumes:

- your Railway project uses the default `production` environment
- your public app URL will look like `https://myapp-production.up.railway.app`
- you keep `api`, `web`, and `ws` private and expose only `proxy`
- your services are named exactly `Postgres`, `Redis`, `api`, `web`, `ws`, `proxy`, `migrate`, and `cron`

Those service names matter twice: the variable examples below use Railway reference variables like `${{ api.RAILWAY_PRIVATE_DOMAIN }}`, and the CI deploy script matches Railway services by these exact names when it pins images.

## Before You Start

You need these accounts and keys. Turnstile and Google ask for your app's public address, so create those keys once Railway has given you one:

| What | Needed for | Where to get it |
|---|---|---|
| Railway account on the **Hobby** plan or higher | everything below: the app is eight services, and a trial project is limited to five | [railway.com](https://railway.com) |
| Your app<!-- template-only --> scaffolded and<!-- /template-only --> pushed to GitHub | CI/CD image publishing and deploys | Step 0 below |
| Cloudflare Turnstile **site key + secret key** | production auth forms (register/login) | [Turnstile](#turnstile) below (free) |
| Resend API key, and a domain you own before other people sign up | verifying new accounts and resetting passwords | [Email](#email) below |
| Google OAuth client ID + secret | Google login (optional) | [Google sign-in](#google-sign-in) below |
| Honeycomb ingest API key | tracing (optional) | [honeycomb.io](https://www.honeycomb.io) -> environment API keys |

Two credentials are created *during* setup rather than up front — where to get each is spelled out in Step 8:

- `RAILWAY_TOKEN` (a Railway project token; requires the Railway project from Step 1 to exist first)
- `DEPENDABOT_AUTOMERGE_PAT` (a GitHub personal access token; optional)

The quickest way to set up Railway is the template: the [next section](#quick-start-the-railway-template) is the whole setup, start to finish. Done by hand, the order of operations is:

0. Push the app to GitHub<!-- template-only -->, scaffolding it from the template first<!-- /template-only --> (Step 0)
1. Railway: project, databases, app services, public domain (Steps 1–4)
2. Railway: shared + per-service variables, healthchecks (Steps 5–7)
3. GitHub: environments, tokens, variables, branch protection (Step 8)
4. First deploy: `migrate`, then the long-running services (Steps 9–10)
5. Verify everything, [make yourself an admin](#make-yourself-an-admin), [set up backups](#database-backups), then optionally wire up cron (Steps 11–12)

## Quick Start: the Railway Template

The [Railway template](https://railway.com/deploy/bun-nextjs-hono-starter) creates all eight services with their variables, secrets, health checks, private networking, cron schedule and public domain. It replaces Steps 1–7, 9, 10 and 12. Work through these in order:

1. [Push your app to GitHub](#push-your-app-to-github)
2. [Deploy the template](#deploy-the-template)
3. [Turnstile](#turnstile): required, or nobody can sign up or sign in with a password
4. [Email](#email): needed to verify new accounts
5. [Google sign-in](#google-sign-in): optional
6. [Connect GitHub to Railway](#connect-github-to-railway)
7. [Deploy your app](#deploy-your-app)
8. [Make yourself an admin](#make-yourself-an-admin)
9. [Check it and add extras](#check-it-and-add-extras)

### Push your app to GitHub

Follow Step 0 below. The first push publishes your app's images. Its `Deploy to Railway` job fails, because Railway isn't connected yet.

### Deploy the template

1. Open the [template](https://railway.com/deploy/bun-nextjs-hono-starter), set `APP_NAME` on `api` to your product's name, and deploy. Leave the blank fields blank for now: most of them need your app's address, which doesn't exist yet. The secrets are generated.
2. Open the `proxy` service and copy its domain from **Settings → Networking**, for example `myapp-production.up.railway.app`. The steps below call it `<your-domain>`.
3. Open `https://<your-domain>`. The home page should load. It is the starter's own build on an empty database, so sign-in doesn't work yet. `migrate` and `cron` run a placeholder image that exits at once.

The next three steps add variables to the `api` service, on its **Variables** tab. Railway holds variable changes until you click **Deploy**, so add them all and deploy once.

### Turnstile

Cloudflare Turnstile keeps bots out of the sign-up, sign-in and password-reset forms. A free Cloudflare account is enough, and your site doesn't have to be on Cloudflare.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/turnstile), open **Turnstile** and select **Add widget**.
2. Name it, and add `<your-domain>` under **Hostname management**, without `https://`. Keep the **Managed** mode. If it asks for a region, choose **Rest of World**. Select **Create**.
3. Set the **secret key** as `TURNSTILE_SECRET_KEY` on `api`.
4. Keep the **site key** for [Connect GitHub to Railway](#connect-github-to-railway). It is built into the web image, so setting it in Railway does nothing.

### Email

[Resend](https://resend.com) sends the emails that verify addresses and reset passwords.

1. In Resend, open **API Keys**, create a key with **Sending access**, and set it as `RESEND_API_KEY` on `api`.
2. That is enough to create your own account. Until you verify a domain, Resend delivers only to the email address of your Resend account, so sign up to your app with that one.
3. Before anyone else signs up, verify a domain you own: open **Domains**, add it, create the DNS records Resend shows you, and start the verification. Wait until the domain shows as verified, which can take from minutes to a few days, because every email from an unverified domain fails. Then set `EMAIL_FROM` on `api` to a sender on exactly that domain, for example `MyApp <noreply@example.com>`. An `up.railway.app` address can't be used here. Without a domain, other people can sign up only with Google.

### Google sign-in

Skip this if you don't want it. The Google buttons stay hidden until both values are set.

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and open **Google Auth Platform**. Choose **Get started**, fill in your app's name and contact addresses, and choose **External** as the audience.
2. Under **Clients**, create a client of type **Web application**. Leave the JavaScript origins empty, and add this redirect URI exactly:

   ```text
   https://<your-domain>/api/auth/callback/google
   ```

3. Copy the client ID and secret before you close the dialog, because Google shows the whole secret only once. Set them as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on `api`.
4. Under **Audience**, select **Publish app**. If the button is greyed out, fill in the home page, privacy policy link and authorized domain (`<your-domain>` in full) under **Branding** first. This can wait: the app asks only for a name, email address and picture, so people can sign in before you publish it, and Google doesn't have to review it. Until Google verifies your brand, its consent screen shows your domain instead of your app's name.

If Google answers `redirect_uri_mismatch`, compare the two addresses character by character. A change there can take from five minutes to a few hours to apply.

### Connect GitHub to Railway

1. In Railway, open the project's **Settings → Tokens**, create a token for the `production` environment, and copy it. Railway shows it only once.
2. In your GitHub repository, open **Settings → Environments → production** (create it if it isn't there) and add the token as an environment secret named `RAILWAY_TOKEN`. A private repository on GitHub Free has no environments: add it under **Settings → Secrets and variables → Actions** instead. [Step 8](#the-production-environment-and-railway_token) explains the difference.
3. Under **Settings → Secrets and variables → Actions → Variables**, add:

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_APP_NAME` | Your product's name, as in `APP_NAME` |
   | `NEXT_PUBLIC_APP_URL` | `https://<your-domain>` |
   | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | The Turnstile **site key** |

4. Let Railway download your images. Choose one:

   - **If your code is public**, make the images public too. Open **Packages** on your GitHub repository's page, and for each of `api`, `web`, `ws`, `migrate` and `cron` that is private, open **Package settings → Change visibility** and make it public. This can't be undone.
   - **If your code is private**, keep the images private: anyone can download a public image and read your server code, which the images include as source maps. (None of your secrets are in them.) Create a **classic** GitHub personal access token with the `read:packages` scope, and add it as the registry credentials in each of those five services' **Settings** in Railway. This needs Railway's Pro plan.

### Deploy your app

1. Check that Railway has no changes waiting: everything you set on its services must be deployed.
2. On GitHub, open **Actions → Redeploy All Services**, select **Run workflow**, and run it on `main`.

It builds your app with the values above, switches every service except `proxy` to your images, and creates the database tables. The workflow turns green before Railway has finished, so check there too: `api`, `web` and `ws` should be running your images, and `migrate`'s log should say `Migrations complete.` If Railway couldn't download an image, make that package public or fix its credentials, and run the workflow again.

`https://<your-domain>` is now your app, and each push to `main` deploys what changed.

### Make yourself an admin

No account is an admin to begin with, so you promote the first one in the database.

1. Sign up at `https://<your-domain>/auth/register` with your email address and a password, open the link in the email, and sign in with that password. **Don't skip signing in:** anyone can register an address that isn't theirs, and your password working shows that this account is yours. If it is refused, or the email never comes, your address probably has an account already: you signed in with Google before, or someone else registered it first. Use **Forgot password?** on the sign-in page to set a new password, which replaces any old one, and sign in with that.
2. In Railway, open the `Postgres` service's **Data** tab. Paste this into its query box with your address, as one line, and run it:

   ```sql
   UPDATE "user" SET role = 'admin' WHERE email = lower('you@example.com') AND email_verified RETURNING email, role;
   ```

   It should return one row. If it returns none, the address is wrong or isn't verified yet.
3. Sign out and sign in again. The dashboard now has an **Admin** button, which opens `/admin`. (A session you stay signed in to can take five minutes to notice the change.)

Promote anyone else from there: open the user and use **Change role**.

To run the query from your own computer instead, install the [Railway CLI](https://docs.railway.com/cli) and `psql`, then run `railway login`, `railway link` and `railway connect Postgres`.

### Check it and add extras

Go through [Step 11](#step-11-verify-the-deployment). Passkeys work without any setup. Every night at midnight UTC, `cron` deletes expired sessions and links, and accounts left unverified for 7 days.

Before you have real users, [set up database backups](#database-backups). Don't assume there are any.

These are optional:

- **Your own domain:** see [below](#use-your-own-domain).
- **Traces:** set `HONEYCOMB_API_KEY`, or another OTLP backend, on `api`, `ws` and `web` ([variables](#observability-variables-optional-any-service)).
- **Branch protection:** require the `Docker Images` check on `main` ([how](#branch-protection)). On a private repository, this and the next one need a paid GitHub plan.
- **Dependency updates that merge themselves:** add a [`DEPENDABOT_AUTOMERGE_PAT`](#dependabot_automerge_pat-optional).

The template keeps `APP_NAME` and the two generated secrets on `api`, and the other services reference them there. The numbered steps below use shared variables instead. Both work.

### Use your own domain

The app's address is set in up to five places, so change them together:

1. Railway: add the domain to `proxy` under **Settings → Networking** (if it asks for a port, choose `8080`), and create every DNS record it shows you. Wait until `https://<your new domain>` opens your home page.
2. Cloudflare: add it to the Turnstile widget's hostnames.
3. Google, if you use it: add `https://<your new domain>/api/auth/callback/google` as a redirect URI.
4. Railway: set `BETTER_AUTH_URL` on `api` to `https://<your new domain>`, and deploy the change. This moves sign-in there.
5. GitHub: change `NEXT_PUBLIC_APP_URL`, then run `Redeploy All Services`.

From then on, use only the new address. Everyone signs in again there, and signing in at the old one no longer works properly. Passkeys created on the old address stop working (see [Passkeys](#passkeys)).

## Railway Features This Guide Uses

This repo follows an image-based deployment pattern:

- each deployable service has its own Dockerfile
- GitHub Actions builds and publishes GHCR images per service
- GitHub Actions pins each changed Railway service to the exact GHCR `sha-<commit>` image tag after publish, in a single Railway environment patch
- Railway source builds (`RAILWAY_DOCKERFILE_PATH`) remain available as a fallback only

This setup relies on current Railway features documented here:

- [Variables and shared/reference variables](https://docs.railway.com/develop/variables)
- [Dockerfile builds and `RAILWAY_DOCKERFILE_PATH`](https://docs.railway.com/builds/dockerfiles)
- [Working with public and private domains](https://docs.railway.com/networking/domains/working-with-domains)
- [Services and scheduled jobs](https://docs.railway.com/develop/services)
- [Cron jobs overview](https://docs.railway.com/guides/cron-workers-queues)

## Architecture

Traffic flow in production:

1. The browser talks only to `proxy`.
2. `proxy` routes `/api/*` to `api`.
3. `proxy` routes `/ws` to `ws`.
4. `proxy` routes everything else to `web`.
5. `ws` calls back into `api` over Railway private networking.
6. `api` and `ws` both use `Redis` (realtime backplane, presence, and API rate limiting).
7. `api`, `migrate`, and the `cron` cleanup job use `Postgres`.

Recommended exposure:

- `proxy`: public domain enabled
- `api`: private only
- `web`: private only
- `ws`: private only
- `migrate`: private only
- `cron`: private only

`proxy` resolves the real client IP at the edge (Caddy `trusted_proxies` tuned for Railway's private and CGNAT ranges) and forwards it to upstreams as `X-Real-IP` / `X-Forwarded-For`, overwriting any client-supplied values. The API trusts those headers for auth IP records and per-IP rate limiting, so keep browser traffic on the proxy.

## Service Setup Summary

| Service | Type | Image / Dockerfile | Public domain | Healthcheck |
|---|---|---|---|---|
| `api` | Persistent service | `ghcr.io/<owner>/<repo>/api` (`apps/api/Dockerfile`) | No | `/api/health` |
| `web` | Persistent service | `ghcr.io/<owner>/<repo>/web` (`apps/web/Dockerfile`) | No | `/health` |
| `ws` | Persistent service | `ghcr.io/<owner>/<repo>/ws` (`apps/ws/Dockerfile`) | No | `/health` |
| `proxy` | Persistent service | `ghcr.io/cosborn2/bnh-template/proxy:latest` (published by the template repo) | Yes | `/robots.txt` |
| `migrate` | Migration service | `ghcr.io/<owner>/<repo>/migrate` (`apps/migrate/Dockerfile`) | No | none |
| `cron` | Scheduled job | `ghcr.io/<owner>/<repo>/cron` (`apps/cron/Dockerfile`) | No | none |

`Postgres` and `Redis` should be added from Railway’s managed database services rather than from this repo.

<!-- template-only -->
## Step 0: Scaffold Your App and Push It to GitHub
<!-- /template-only -->
<!-- scaffold-only
## Step 0: Push Your App to GitHub
-->

Skip this step if the app already exists on GitHub.

<!-- template-only -->
First scaffold it:

1. One-time setup for the `create-bnh` command (it runs from a local checkout of the template; it is not published to npm):

   ```bash
   git clone https://github.com/COsborn2/bnh-template.git
   cd bnh-template
   bun link
   ```

2. Scaffold the app (from wherever you keep your projects — the command creates the folder for you):

   ```bash
   bun create bnh my-app
   cd my-app
   ```

   This copies the template with your project name substituted everywhere (package scope, display name, database name), creates `.env` and `apps/web/.env.local` from the examples, installs dependencies, and initializes a git repo with an initial commit. There is no remote yet.

Then push it:

<!-- /template-only -->
1. Create an **empty** GitHub repository (no README, no .gitignore — the scaffold already has both), then connect and push:

   ```bash
   git branch -M main
   git remote add origin git@github.com:<you>/my-app.git
   git push -u origin main
   ```

   The branch must be named `main` — CI builds images on every push to `main` and deploys from it.

2. Expect that first push's CI run to publish images but end with a red (or approval-gated) `Deploy to Railway` job — Railway and the `RAILWAY_TOKEN` secret don't exist yet. That's normal; Step 3 and Step 8 finish the wiring.

## Step 1: Create the Project

1. Create a new Railway project.
2. Connect the GitHub repo that contains this app so GitHub Actions can publish images from `main`.
3. Stay in the `production` environment while you do the initial setup.

## Step 2: Add Postgres and Redis

1. Add a PostgreSQL service. Keep the name Railway gives it, `Postgres`.
2. Add a Redis service. Keep the name `Redis`.
3. Wait for both to finish provisioning.

Railway will provide service variables for these, including connection URLs you can reference from other services.

No additional Railway services are needed for rate limiting, presence, or tracing — rate limiting and presence reuse `Redis`, and tracing exports to an external OTLP backend only if you configure one (see the observability variables below).

## Step 3: Add the App Services

Create the following services in the Railway project:

1. `api`
2. `web`
3. `ws`
4. `proxy`
5. `migrate`
6. `cron` if you plan to use scheduled jobs now

Recommended setup (GHCR images):

1. Configure each Railway service to deploy from a container image rather than the repo source.
2. Use service names that match the workflow and variable references exactly: `api`, `web`, `ws`, `proxy`, `migrate`, and `cron`.
3. Point each app service at the matching GHCR package from **your** repo for the first deployment:

| Service | Image |
|---|---|
| `api` | `ghcr.io/<owner>/<repo>/api:latest` |
| `web` | `ghcr.io/<owner>/<repo>/web:latest` |
| `ws` | `ghcr.io/<owner>/<repo>/ws:latest` |
| `migrate` | `ghcr.io/<owner>/<repo>/migrate:latest` |
| `cron` | `ghcr.io/<owner>/<repo>/cron:latest` |

For the app services, the `:latest` tag is only for the first deploy. After that, every push to `main` pins each changed service to the immutable `sha-<commit>` tag by committing one scoped Railway environment patch. The deploy script reads the current service config first and carries forward the existing `deploy` block, so dashboard-managed settings such as replicas, regions, and restart policy are preserved across deploys.

### The `proxy` service is different: use the template's published image

The proxy contains no application-specific code — it is a generic Caddy config driven entirely by environment variables, and scaffolded apps do not even contain its source. Point the `proxy` Railway service at the image published by the template repo:

```text
ghcr.io/cosborn2/bnh-template/proxy:latest
```

- All behavior is configured through the env vars in Step 6 (`API_URL`, `WEB_URL`, `WS_URL`, plus `APP_NAME` for the cold-start loading page's title).
- Your CI never builds or deploys the proxy — it is not in your repo, so change detection never selects it. The `sha-` pinning story above applies to app services only.
- To pick up a new proxy version published by the template repo, redeploy the `proxy` service from the Railway dashboard.
- The proxy sees every request, passwords and session cookies included, so decide when it changes: leave Railway's image auto-update off for this service. To keep one version even across redeploys, use a `:sha-<commit>` tag from the [package's page](https://github.com/COsborn2/bnh-template/pkgs/container/bnh-template%2Fproxy) instead of `:latest`, and move it when you want a fix.

Where the first images come from: CI treats the very first push to `main` as affecting every service, so the initial push publishes all of these images to GHCR. If your repo already had pushes before the CI workflow existed, or you need to reseed the packages, manually dispatch the `Redeploy All Services` workflow once from the Actions tab — it builds and publishes every service image (including `cron`) regardless of what changed, and its images are pushed before its Railway patch step runs, so it seeds GHCR even if the patch fails. Either way, expect the `Deploy to Railway` job of that first run to fail red until Step 8 is complete (the `RAILWAY_TOKEN` environment secret exists and these Railway services are created) — the images are still published before the deploy job runs, so either finish Steps 3 and 8 before your first push or accept one red deploy job on the initial run.

Make sure Railway can pull the images: either make each GHCR package public after its first publish, or configure registry credentials on the Railway services. [Connect GitHub to Railway](#connect-github-to-railway) has the steps for both, and what becomes public.

Fallback (Railway source builds): if you prefer to let Railway build from the repo instead, set `RAILWAY_DOCKERFILE_PATH` on each service and keep the source root at `/` — these Dockerfiles need repo-root build context because they use Turbo prune and copy the full workspace before pruning.

| Service | `RAILWAY_DOCKERFILE_PATH` |
|---|---|
| `api` | `apps/api/Dockerfile` |
| `web` | `apps/web/Dockerfile` |
| `ws` | `apps/ws/Dockerfile` |
| `migrate` | `apps/migrate/Dockerfile` |
| `cron` | `apps/cron/Dockerfile` |

The `proxy` cannot use a source build — its source lives only in the template repo. It always runs the published `ghcr.io/cosborn2/bnh-template/proxy` image.

Note that with source builds you lose the CI guarantees below (images validated before deploy, immutable sha pinning, single-patch deploys), so the GHCR image flow is recommended.

## Step 4: Generate the Public Domain

Generate a Railway public domain for `proxy`.

Example:

```text
https://myapp-production.up.railway.app
```

You can start on the Railway domain and move later: [Use your own domain](#use-your-own-domain) lists everything to change.

## Step 5: Configure Shared Variables

Set these in `Project Settings -> Shared Variables`.

These are the variables I recommend configuring as shared because they are truly global, reused by multiple services, or should have one source of truth.

| Variable | Example value | Required | Used by | Notes |
|---|---|---|---|---|
| `APP_NAME` | `MyApp` | Optional but recommended | `api`, `proxy` | If omitted, the code falls back to `MyApp`. Set it anyway so emails and the loading page match your brand. The web app's name is `NEXT_PUBLIC_APP_NAME`, set in GitHub (Step 8). |
| `BETTER_AUTH_URL` | `https://myapp-production.up.railway.app` | Required | `api` | Required for auth callbacks and CORS, and every link in auth emails derives from it. The code falls back to localhost, so production email links will be wrong if you omit it. |
| `BETTER_AUTH_SECRET` | `replace-with-a-long-random-secret` | Required | `api` | Generate a long random secret (`openssl rand -hex 32`) and keep it stable across deployments. The API refuses to start with this example or the one in `.env.example`. |
| `DATABASE_URL` | `${{ Postgres.DATABASE_URL }}` | Required | `api`, `migrate`, `cron` | Reference the managed Postgres service so all DB-backed services use one source of truth. |
| `REDIS_URL` | `${{ Redis.REDIS_URL }}` | Required | `api`, `ws`, optionally `cron` | Required for realtime features. Also backs API rate limiting and better-auth rate-limit storage; if Redis is unreachable, limits degrade to per-instance in-memory. |
| `WS_API_SECRET` | `replace-with-another-long-random-secret` | Required | `api`, `ws` | Shared secret for internal WS-to-API requests. If it is unset on `api`, the internal WS routes fail closed with `503`. Neither service starts with this example or the one in `.env.example`. |

## Step 6: Configure Per-Service Variables

These should be set on each service’s own Variables tab.

Set `PORT` on `api`, `web` and `ws`. Railway gives a service without one `PORT=8080`, and the private URLs below would then point at ports nothing listens on.

### `api`

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `PORT` | `3001` | Required | Must match the port in every URL that points at `api`. |
| `DATABASE_URL` | `${{ shared.DATABASE_URL }}` | Required | Shared DB connection string. |
| `REDIS_URL` | `${{ shared.REDIS_URL }}` | Required | Realtime publishing, API rate limiting, and better-auth rate-limit storage (keys under `app:rl:*`). |
| `BETTER_AUTH_SECRET` | `${{ shared.BETTER_AUTH_SECRET }}` | Required | Keep stable. |
| `BETTER_AUTH_URL` | `${{ shared.BETTER_AUTH_URL }}` | Required | Public app origin. Also used in email links. |
| `APP_NAME` | `${{ shared.APP_NAME }}` | Optional but recommended | Keeps API emails in sync with the web app name. |
| `WS_API_SECRET` | `${{ shared.WS_API_SECRET }}` | Required | Must match the `ws` service. |
| `TURNSTILE_SECRET_KEY` | `0x4AAAAAAA...` | Required | The secret key of your [Turnstile widget](#turnstile). Cloudflare's test keys (`1x0000…AA`) accept any visitor, so in production the API refuses everyone under one, and logs `api.turnstile_test_key` as an error when it starts. |
| `TURNSTILE_HOSTNAMES` | `app.example.com` | Optional | Comma-separated hostnames whose Turnstile tokens the API accepts. Defaults to `BETTER_AUTH_URL`'s hostname. Never list `localhost` in production. |
| `RESEND_API_KEY` | `re_xxxxxxxxxxxxxxxxx` | Optional but recommended | Without it, no email is sent, and each one is logged as not sent (never its link, which is a credential). New accounts can't verify their address, so a real deployment needs it. |
| `EMAIL_FROM` | `MyApp <noreply@example.com>` | Optional but recommended | If omitted, it falls back to `onboarding@resend.dev`. Resend delivers mail from that one only to your own Resend account's address, so use a verified sender (see [Email](#email)). |
| `GOOGLE_CLIENT_ID` | `1234567890-abc.apps.googleusercontent.com` | Optional | Leave unset to disable Google OAuth. |
| `GOOGLE_CLIENT_SECRET` | `GOCSPX-...` | Optional | Leave unset to disable Google OAuth. If you set one Google var, set both. |
| `LOG_LEVEL` | `info` | Optional | Winston level for the API's structured JSON logs (`error`, `warn`, `info`, `debug`). |
| `DB_QUERY_LOGGING` | `false` | Optional | Set to `true` only when debugging SQL. |
| `DB_POOL_SIZE` | `10` | Optional | Database connections per API process (default 10). Must be a positive integer; the API fails fast at startup otherwise. See [Database Performance](#database-performance). |

Do not set `RATE_LIMITS_DISABLED` in Railway. It is a local-development bypass and the API hard-ignores it when `NODE_ENV=production`, so setting it in production only causes confusion.

Google OAuth note:

- [Google sign-in](#google-sign-in) has the steps for creating the client.
- If you enable Google login, the callback lives under your public app origin.
- Linking Google from Settings uses the same credentials; without them the "Connected accounts" section is hidden, like the sign-in button. A failed link callback returns to `/settings?section=connections&error=<code>`, so no redirect URI beyond `/api/auth/callback/google` is needed.
- In this deployment shape, that means using your proxy domain, for example `https://myapp-production.up.railway.app/api/auth/callback/google`.

### `web`

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `PORT` | `3000` | Required | Must match the port in the proxy's `WEB_URL`. |
| `API_INTERNAL_URL` | `http://${{ api.RAILWAY_PRIVATE_DOMAIN }}:3001` | Required | The web server uses it at request time for server-side data fetching (`src/lib/server-api.ts`), and in `src/proxy.ts` to refresh better-auth's cookie cache (`GET /api/auth/get-session`) on SSR page loads. |
| `NEXT_PUBLIC_APP_NAME` | `${{ shared.APP_NAME }}` | Source builds only | If omitted, the UI falls back to `MyApp`. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `0x4AAAAAAA...` | Source builds only | Required for auth forms to work properly in production. |
| `NEXT_PUBLIC_APP_URL` | `https://myapp-production.up.railway.app` | Source builds only | The canonical public origin (same value as `BETTER_AUTH_URL`). Sets `metadataBase` so canonical and Open Graph URLs are absolute. Unset or empty means no `metadataBase`. |

Important build-time note:

- `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `NEXT_PUBLIC_APP_URL` are build-time values for the `web` Docker image. In the GHCR image flow they come from the GitHub repository variables of the same names (see Step 8), and setting them in Railway does nothing.
- Changing them requires rebuilding the `web` image — use the `Redeploy All Services` workflow (see CI/CD Notes) after updating the GitHub repository variables.

### `ws`

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `PORT` | `3002` | Required | Must match the port in the proxy's `WS_URL`. |
| `REDIS_URL` | `${{ shared.REDIS_URL }}` | Required | Redis pub/sub connection, plus presence rosters (`presence:*` hashes). |
| `WS_API_SECRET` | `${{ shared.WS_API_SECRET }}` | Required | Must match `api`. |
| `WS_AUTH_URL` | `http://${{ api.RAILWAY_PRIVATE_DOMAIN }}:3001/api/auth/get-session` | Required | Private API URL for validating sessions. |
| `WS_AUTHORIZE_URL` | `http://${{ api.RAILWAY_PRIVATE_DOMAIN }}:3001/api/ws/authorize` | Required | Private API URL for topic authorization. |
| `WS_EVENTS_URL` | `http://${{ api.RAILWAY_PRIVATE_DOMAIN }}:3001/api/ws/events` | Required | Private API URL for forwarding client messages. |

### `proxy`

The proxy runs the template repo's published image (see Step 3), so these variables are its entire configuration surface:

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `API_URL` | `http://${{ api.RAILWAY_PRIVATE_DOMAIN }}:3001` | Required | Private upstream for `/api/*`. |
| `WEB_URL` | `http://${{ web.RAILWAY_PRIVATE_DOMAIN }}:3000` | Required | Private upstream for the Next.js app. |
| `WS_URL` | `http://${{ ws.RAILWAY_PRIVATE_DOMAIN }}:3002` | Required | Private upstream for `/ws`. |
| `APP_NAME` | `${{ shared.APP_NAME }}` | Optional but recommended | Rendered into the cold-start loading page's browser-tab title. Falls back to `MyApp`. |

Only `proxy` should get a public domain in this recommended setup.

### `migrate`

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | `${{ shared.DATABASE_URL }}` | Required | This service only needs the database connection. |

### `cron`

The starter cron job (`apps/cron/src/cleanup.ts`) performs real database cleanup, so it needs the database connection:

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | `${{ shared.DATABASE_URL }}` | Required | The cleanup job deletes expired rows via the shared DB client, which requires this at startup. |
| `REDIS_URL` | `${{ shared.REDIS_URL }}` | Optional | Required only if your cron code touches Redis. |

What the cleanup job does on each run:

1. Deletes expired better-auth sessions.
2. Deletes expired verification rows.
3. Deletes unverified accounts older than the retention window (7 days by default, configured in `apps/cron/src/retention.ts`).

Each step is isolated, so one failure does not block the others, and the process exits non-zero if any step failed — Railway surfaces that as a failed scheduled run you can alert on. If you disable `requireEmailVerification` in `apps/api/src/lib/auth.ts`, remove the unverified-account step or it will delete legitimate users.

### Observability variables (optional, any service)

Tracing is off by default and adds zero overhead until an exporter is configured. No new Railway service is required. If you want traces, create a (free-tier) [Honeycomb](https://www.honeycomb.io) account, create an ingest API key, and set on `api`, `ws`, and `web` (add `HONEYCOMB_API_KEY` to shared variables if you prefer one source of truth):

| Variable | Example value | Required | Notes |
|---|---|---|---|
| `HONEYCOMB_API_KEY` | `hcaik_...` | Optional | Enables OTLP trace export to Honeycomb. |
| `HONEYCOMB_DATASET` | `myapp` | Optional | Omit for environment-based datasets. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `https://collector.example.com:4318` | Optional | Alternative: any OTLP/HTTP backend instead of Honeycomb. |
| `OTEL_EXPORTER_OTLP_HEADERS` | `x-api-key=...` | Optional | Comma-separated key=value exporter headers. |
| `OTEL_SERVICE_NAME` | `api` | Optional | Overrides the per-service default service name. |
| `OTEL_DB_TRACING` | `false` | Optional | Set on DB-backed services to disable per-query DB spans (default on when tracing is active). |
| `OTEL_DB_STATEMENT` | `true` | Optional | Attach SQL text to DB spans (off by default). |
| `OTEL_LOG_LEVEL` | `debug` | Optional | Verbose OTel diagnostics. |

## Step 7: Configure Healthchecks

Set Railway healthchecks for the long-running services:

| Service | Healthcheck path |
|---|---|
| `api` | `/api/health` |
| `web` | `/health` |
| `ws` | `/health` |
| `proxy` | `/robots.txt` |

`migrate` and `cron` are not long-running web services, so they do not need HTTP healthchecks.

Also set these variables on the same four services, so a deploy doesn't cut off requests in progress:

| Variable | Value | What it does |
|---|---|---|
| `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS` | `10` | The old version keeps serving this long after the new one is healthy. |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `10` | The old version gets this long to finish open requests before it is killed. |

## Step 8: Set Up GitHub for CI/CD

The CI pipeline needs a few things configured on the GitHub repository before pushes to `main` can deploy.

### The `production` environment and `RAILWAY_TOKEN`

1. In Railway, open your project and go to `Project Settings -> Tokens`.
2. Create a token with the `production` environment selected and a recognizable name (for example `github-ci`). Copy the value immediately — Railway shows it only once.
   - This is a **project token**: it is scoped to exactly this project and environment at creation time. That scoping is the only thing that points CI at the correct Railway project — the deploy script asks Railway which project the token belongs to instead of storing project IDs in the repo. Mint the token in the wrong project and CI will deploy there.
3. In GitHub, open the repo's `Settings -> Environments` and create an environment named exactly `production` (CI also uses a `ci` environment for pull-request image builds; if you skip this, each environment is created automatically the first time a workflow job that references it actually runs).
4. Inside the `production` environment, click `Add environment secret`, name it `RAILWAY_TOKEN`, and paste the Railway project token.
5. Optionally add protection rules (required reviewers, deployment branch restricted to `main`) to the `production` environment — these gate both GHCR publishing and Railway mutation, since the Docker and deploy jobs run against this environment. This is also the clean way to merge the pipeline before Railway is ready: the deploy job waits for approval instead of failing.

Do **not** store `RAILWAY_TOKEN` as a repository-level secret. Any workflow in the repo could read a repo-level copy without passing the `production` environment gate, which defeats the purpose of gating deploys. If you previously created a repo-level `RAILWAY_TOKEN`, delete it after moving the value to the environment secret.

The exception is a private repository on GitHub Free, which has no environments. Store `RAILWAY_TOKEN` as a repository secret there (the workflows read it the same way), knowing that no approval or branch rule protects it, or upgrade the plan.

`RAILWAY_TOKEN` must be a Railway **project** token — the deploy script sends it as the `Project-Access-Token` header to Railway's GraphQL API.

### Repository variables

Set these in `Settings -> Secrets and variables -> Actions -> Variables`:

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_APP_NAME` | Optional but recommended | Baked into the `web` image at build time. Falls back to `MyApp`. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Required for production auth | Baked into the `web` image at build time. Falls back to the non-functional placeholder `test` — auth forms in the deployed web image will not work until this variable is set and the image is rebuilt. |
| `NEXT_PUBLIC_APP_URL` | Optional but recommended | The public proxy origin (same value as `BETTER_AUTH_URL`), baked into the `web` image at build time as `metadataBase`. Rebuild `web` via `Redeploy All Services` after changing it. |
| `CI_RUNS_ON` | Optional | Runner label for every workflow job. Unset, jobs run on GitHub-hosted `ubuntu-latest`. Set it to a self-hosted runner's label to run CI there; delete it to switch back without a commit. The workflows' actions need runner 2.327.1 or newer. Don't point a public repository at self-hosted runners: a fork's pull request would run its code on them. |

### `DEPENDABOT_AUTOMERGE_PAT` (optional)

Only needed if you want Dependabot's minor, patch and base-image digest updates to approve and merge themselves once CI passes. Without it, Dependabot PRs simply wait for manual review (the `automerge` check fails on them and says which secret is missing, which you can ignore or fix by adding the secret later).

Why a PAT instead of the built-in `GITHUB_TOKEN`: approvals from `github-actions[bot]` fail under the hardened "Allow GitHub Actions to create and approve pull requests: off" setting, and a merge performed by `github-actions[bot]` never triggers the `push` workflow on `main` (GitHub's anti-recursion rule) — so the merged commit would never be built or deployed. The PAT gives both actions a real user identity.

To create and install it:

1. Sign in as the account that owns the repository (for an organization's repository, a member with write access). It will appear as the approver and merger.
2. Open GitHub `Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token`.
3. Name it (for example `myapp-dependabot-automerge`) and pick an expiration you are comfortable renewing. Under **Resource owner**, choose the account or organization that owns the repository (an organization may have to approve the token before it works). Under **Repository access**, choose **Only select repositories** and this repository. Under **Permissions**, give **Contents** and **Pull requests** read and write access. Generate it and copy the value.
4. In the repo: `Settings -> Secrets and variables -> Dependabot -> New repository secret`, name it `DEPENDABOT_AUTOMERGE_PAT`, and paste the token. It has to be a **Dependabot** secret: workflow runs that Dependabot starts can't read Actions secrets.
5. Under `Settings -> General -> Pull Requests`, turn on **Allow auto-merge**. New repositories have it off.

Don't use a classic token of your own: its `repo` scope reaches every repository you can. A separate machine account that only collaborates on a personal repository does need a classic one, because GitHub doesn't accept its fine-grained tokens there. Give that account access to nothing else.

When the token expires, the `automerge` check fails on the next Dependabot PR. Replace the secret, then re-run the check.

Unlike `RAILWAY_TOKEN`, this secret is deliberately **repository-level**: the auto-merge workflow never passes through the `production` environment gate. The workflow itself limits the blast radius — it runs only for Dependabot's own PRs, refuses ones with a commit that isn't authored by Dependabot and signed by GitHub, or with files beyond package manifests, the lockfile and Dockerfiles, and merges only minor, patch and digest updates.

No secret is needed for GHCR — the workflow pushes images with the built-in `GITHUB_TOKEN` (`packages: write`).

### Branch protection

Require the `Docker Images` status check on `main`. It is a stable aggregate job that fails if lint, build, or test failed, if change detection failed, or if any affected per-service Docker build failed — so it is safe as the single required check. The per-service Docker jobs themselves are generated dynamically and cannot be listed as required checks.

Leave **Require branches to be up to date before merging** off if you use Dependabot auto-merge. Dependabot doesn't reliably rebase a PR that has only fallen behind `main` (one image update merging leaves the package PRs behind, for example), so an approved PR can wait for the next weekly run. CI on `main` still tests every merge before it deploys.

## Step 9: Run the Initial Migration

Before you rely on the app, run the `migrate` service once.

Recommended order:

1. Deploy `migrate`.
2. Confirm the logs show `Migrations complete.`
3. Then deploy the long-running services (Step 10).

On later schema changes:

1. Deploy `migrate` first.
2. Then deploy the services that depend on the new schema.

In the CI flow this ordering is handled for you: `migrate` is included in the deploy patch whenever its image changes, so new migration code runs alongside the services that need it.

## Step 10: Deploy the Long-Running Services

Deploy these services after variables are configured and the initial migration has completed:

1. `api`
2. `web`
3. `ws`
4. `proxy`

Once `proxy` is healthy, your app should be reachable at:

```text
https://myapp-production.up.railway.app
```

## CI/CD Notes

On pushes to `main`, `.github/workflows/ci.yml`:

1. lints, builds, tests (against Postgres and Redis service containers), and runs migrations in CI<!-- template-only -->; in the template repo a `scaffold` job also runs `bin/create.ts` and fails on any leftover placeholder or lint error in the generated app<!-- /template-only -->
2. detects affected services with `turbo query affected` and builds a dynamic Docker job matrix — unchanged services spawn no jobs at all (the `proxy` never appears in your app's matrix; its source lives only in the template repo, whose own CI publishes the proxy image)
3. waits for the `production` GitHub environment before the Docker jobs run, so environment protection rules can gate publishing
4. builds and pushes each affected image to GHCR under its immutable `sha-<commit>` tag, runs the built `web` image and requires `/health` to answer within 60 seconds — a green `docker build` says nothing about whether the image boots (next 16.3.1's standalone output built fine and crash-looped at startup) — and only then promotes the pushed image to `latest`. A failed smoke test fails the Docker job, blocks `railway-deploy`, and leaves `latest` on the previous image
5. after all affected images are pushed, runs a single `railway-deploy` job (also gated on the `production` environment) that resolves every changed Railway service
6. uses `scripts/railway-deploy-image.sh` to commit **one** environment patch (one `environmentPatchCommit` call) that updates the source image of every changed service at once, so back-to-back per-service patches can never race or get lost
7. carries forward each service's current `deploy` block in that patch, preserving dashboard-managed replicas, regions, and restart policies
8. logs the before/after Railway source image values, the environment ID, and the single Railway patch workflow ID to the run summary for rollback reference

Pull requests build affected images without pushing them, so image validation happens before merge.

Concurrency is deploy-safe: pull-request runs cancel superseded runs, but every push to `main` runs to completion (no mid-deploy cancellation). Docker jobs use per-service concurrency groups, and the Railway patch itself is serialized through the ref-independent `railway-deploy` concurrency group, which is shared with the manual redeploy workflow so Railway only ever receives one patch at a time.

The `cron` service is optional: the deploy script looks it up in the Railway project by name and skips it with a log notice when it does not exist, so projects without the cron service are unaffected. Once you create a `cron` service in Railway (Step 12), deploys pick it up automatically — no configuration needed.

Because CI explicitly pins and deploys the source image of `web`, `api`, `ws`, `migrate` and `cron`, Railway image auto-updates are optional for them. Keeping them enabled is harmless, but CI no longer depends on Railway's image polling cadence. Keep them off for `proxy` (see Step 3).

### Redeploy All Services (manual runbook)

To rebuild and redeploy every service regardless of what changed — after changing `NEXT_PUBLIC_*` build args, rebuilding for a base-image CVE, or recovering a wedged environment — manually trigger the `Redeploy All Services` workflow (`.github/workflows/redeploy.yml`) from the Actions tab:

1. It rebuilds all service images (`web`, `api`, `ws`, `migrate`, and `cron`) from the selected ref; `cron` is only patched on Railway if the project has a service with that name. The `proxy` is skipped in scaffolded apps (no source in the repo) — redeploy it from the Railway dashboard instead if you need to pick up a new template proxy version.
2. It pushes `sha-<commit>`, `latest`, and a run-unique `sha-<commit>-redeploy-<run>` tag.
3. It commits one Railway environment patch pointing every service at the run-unique tag. The run-unique tag guarantees the patch differs from the current config, so Railway redeploys even when the same commit is already live (Railway skips services whose config is unchanged).

It runs against the `production` environment (same approval gate and `RAILWAY_TOKEN`) and shares the ref-independent `railway-deploy` concurrency group with CI, so a manual redeploy never patches Railway concurrently with a CI deploy — even when dispatched from a tag or non-main branch.

### Testing the deploy script locally

To test the Railway deployment resolver without changing production, run:

```sh
SERVICES="web api" \
IMAGE_PREFIX=ghcr.io/<owner>/<repo> \
COMMIT_SHA=<commit> \
DRY_RUN=true \
RAILWAY_TOKEN=<railway-project-token> \
scripts/railway-deploy-image.sh
```

`DRY_RUN=true` stops before committing the patch, but the token is still required because the script resolves project, environment, and service IDs through the Railway API first.

## Step 11: Verify the Deployment

Check these in order:

1. Visit the proxy public URL and confirm the home page loads.
2. Open `https://myapp-production.up.railway.app/api/health` and confirm you get `{ "status": "ok" }`.
3. Open `https://myapp-production.up.railway.app/health` and confirm the web health route works through the proxy.
4. Register a user and confirm auth flows work. Then [make yourself an admin](#make-yourself-an-admin).
5. Trigger an email flow and verify email delivery if `RESEND_API_KEY` is configured.
6. If you use Google OAuth, confirm the callback URL configured in Google matches the proxy domain.
7. If you use the realtime example, confirm the browser connects to `/ws` through the proxy, that `api`, `ws`, and `Redis` all show healthy logs, and that the online-users presence list updates when a second browser joins.
8. If you configured tracing, confirm traces arrive in Honeycomb (or your OTLP backend) after clicking through the app.
9. Push a small code change in `apps/web` to `main` (a README edit deploys nothing) and confirm the CI run publishes the affected images and the `Deploy to Railway` job summary lists the patched services and images.

## Step 12: Optional Cron Setup

If you want scheduled jobs:

1. Create the `cron` service in Railway (named exactly `cron`) — deploys detect it by name and include it automatically from then on.
2. Configure a schedule in Railway using a standard five-field cron expression in UTC, such as `0 0 * * *` for midnight, and set the restart policy to **Never**. Without a schedule the job runs once per deploy and never again.
3. Make sure the process exits when work is finished.

The starter `apps/cron/src/cleanup.ts` exits cleanly (non-zero when any cleanup step failed), which makes it safe to run as a scheduled job and easy to alert on.

## Passkeys

Users can add passkeys under Settings → Passkeys and use "Sign in with a passkey" on the login page (`passkey()` from `@better-auth/passkey` in `apps/api/src/lib/auth.ts`). There is nothing to configure: the site a passkey belongs to (its WebAuthn `rpID`) and the origin it is accepted from are both derived from `BETTER_AUTH_URL`.

- **A passkey only works on the hostname it was created on.** Browsers offer a passkey solely for its `rpID`, which is `BETTER_AUTH_URL`'s hostname. Changing that hostname (for example from the Railway domain to a custom domain) leaves every existing passkey unusable: the rows stay in Settings, but no browser offers them. Users sign in another way and add a new one. Settle the production domain before announcing passkeys.
- **Each deployment keeps its own passkeys**: one created on a staging hostname does nothing in production.
- **Passkeys need HTTPS** (browsers allow `http://localhost` for development).
- Passkeys are an extra way in, not a replacement: an account needs a password or Google sign-in before it can add one, so removing the last passkey never locks anyone out.
- Adding one takes a sign-in from the last day, and an admin impersonating a user can't add or remove theirs. A password reset ends every session but leaves passkeys in place.

## Database Backups

Don't assume your database is backed up: a project created from the template can start without any backups. What to do depends on your Railway plan.

**On Pro or higher**, Railway backs up the `Postgres` volume itself:

1. Open the `Postgres` service's **Backups** tab and make sure the daily and weekly schedules are on. Railway keeps a daily backup for 6 days, a weekly one for 27 and a monthly one for 89, and bills their storage.
2. Take one by hand there before a migration that drops or rewrites data. Rolling back `api` doesn't undo a migration.
3. Restore one before you need to, into a new service, so you know that it works. Restoring over the live database swaps in a copy of the volume as it was then, without anything written since.

Those backups belong to the volume, so wiping the volume deletes them too.

**On Hobby**, Railway has neither scheduled nor manual backups, so make your own with `pg_dump` and keep them outside Railway. Use the same major version as the database (18), or a newer one. With the [Railway CLI](https://docs.railway.com/cli), after `railway login` and `railway link`, this opens a tunnel to the database and prints the connection details to give `pg_dump`:

```bash
railway connect Postgres --tunnel-only
```

A copy outside Railway is worth having on any plan.

## Database Performance

Request latency is usually dominated by **round trips to Postgres**, not query execution: an endpoint that runs a dozen small indexed queries in a few sequential steps pays the network round trip at every step. Measure before tuning anything.

### Measure

In the `Postgres` service's **Data** tab (or any `psql` session):

```sql
-- Settings the checklist below refers to
SHOW shared_buffers;  SHOW random_page_cost;  SHOW max_connections;

-- Slowest statements (needs: CREATE EXTENSION IF NOT EXISTS pg_stat_statements;)
SELECT calls, round(mean_exec_time::numeric, 2) AS mean_ms,
       round(total_exec_time::numeric) AS total_ms, left(query, 120) AS query
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 15;
```

Execution times there exclude the network. If they're small but requests are still slow, the time is in round trips: check the checklist's URL and region items first. `SELECT pg_stat_statements_reset();` starts a fresh measuring window.

### Railway checklist

1. **Use the private URL.** `DATABASE_URL` should be a `*.railway.internal` host (`${{ Postgres.DATABASE_URL }}`). Never use the public TCP proxy (`*.proxy.rlwy.net`) from a service: every query would leave the private network.
2. **Use one region.** Run `api`, `Postgres` (and any PgBouncer instances) in the same region; a cross-region hop multiplies into every request.
3. **Size the pool.** `DB_POOL_SIZE` is each API process's connection count (10 by default). Endpoints that run reads concurrently hold several connections at once, so raise it (20–30) if latency climbs under concurrent load while single requests stay fast. Keep processes × `DB_POOL_SIZE` (plus `cron` and `migrate`) below Postgres's `max_connections`, or put Railway's connection pooling (PgBouncer) in front.
4. **Watch the pooler, if you use one.** With Railway's PgBouncer, the Postgres panel's "Clients Waiting" and "Max Wait" show whether queries queue in the pooler. If they rise under load, raise "Connections to Postgres", keeping instances × connections below `max_connections`.
5. **Size Postgres memory.** If `shared_buffers` is still the 128 MB default and the service has the RAM, set about 25% of it. On SSD volumes, also lower `random_page_cost`:

   ```sql
   ALTER SYSTEM SET shared_buffers = '512MB';    -- takes effect after Postgres restarts
   ALTER SYSTEM SET random_page_cost = 1.1;
   SELECT pg_reload_conf();
   ```

6. **Refresh statistics after a major-version upgrade, restore or bulk load.** Planner statistics can be missing or stale afterwards, and autovacuum only re-analyzes a table once enough of its rows change. Run `VACUUM (ANALYZE);` once; `SELECT relname FROM pg_stat_user_tables WHERE last_analyze IS NULL AND last_autoanalyze IS NULL;` lists tables that have never been analyzed.

### Driver: node-postgres, one round trip per query

`packages/db` talks to Postgres through node-postgres (`pg`, via `drizzle-orm/node-postgres`). It sends each parameterised query as Parse/Bind/Execute in one write and lets Postgres infer the parameter types, so every query is **one** round trip with no server-side prepared statement.

- **Why not postgres-js.** postgres-js asks Postgres for the parameter types before sending values whenever a query isn't prepared, and drizzle never prepares ordinary queries, so each query takes two round trips. Preparing them doesn't mix safely with a transaction-mode PgBouncer:
  - It needs PgBouncer's prepared-statement tracking; without it, queries hang.
  - A column type change leaves PgBouncer serving a stale statement, and those queries fail until it expires.
- **Works with or without PgBouncer.** Nothing to configure: PgBouncer's "Max prepared statements" setting goes unused and can stay as it is.
- **Pool settings** (`packages/db/src/pool-config.ts`): idle connections stay open for five minutes rather than node-postgres's 10-second default, connections recycle every 30 minutes, and TCP keepalive is on. A connection that drops while idle (a Postgres or PgBouncer restart) is logged as `db.pool_idle_client_error` and replaced; it doesn't crash the API.
- **SSL.** `sslmode=require` keeps its libpq meaning: encrypted, without verifying Railway's self-signed certificate.
- **Startup parameters.** Never add any (`options=-c ...` in the URL, or the driver's equivalents): PgBouncer refuses the whole connection over one it doesn't track ("unsupported startup parameter"). Use `SET LOCAL` inside a transaction instead.

### Index migrations

`drizzle-kit` generates a plain `CREATE INDEX`, which blocks writes to that table while the index builds, and drizzle runs migrations in a transaction, so `CREATE INDEX CONCURRENTLY` isn't an option. On small tables that takes milliseconds; once a table holds millions of rows, run `migrate` at a quiet time when a migration indexes it.

## Recommended Railway-Specific Conventions

- Expose only `proxy` publicly.
- Use Railway private domains for all internal service-to-service traffic.
- Keep `BETTER_AUTH_URL` pointed at the public proxy domain — auth callbacks, CORS, and email links all derive from it.
- Keep browser WebSocket traffic on same-origin `/ws`; use server-side routing env vars for upstream service URLs.
- Keep `migrate` as a dedicated service so schema changes stay explicit and easy to rerun.
- Keep secrets in shared variables only when multiple services need them; otherwise prefer service-local variables.
- Keep `RAILWAY_TOKEN` only as a `production` environment secret in GitHub, not at repository level (Step 8 has the one exception).
- The web app sends `Strict-Transport-Security: max-age=63072000; includeSubDomains` on every response (`apps/web/next.config.ts`). That is fine on `*.up.railway.app`, but on a custom apex domain it forces HTTPS on every subdomain; `preload` is intentionally omitted because it is a manual, effectively irreversible submission.

## Common Mistakes

| Problem | Cause | Fix |
|---|---|---|
| Auth links point at localhost | `BETTER_AUTH_URL` was left on the fallback — it is the sole variable controlling auth and email link origins | Set it to the real proxy domain and redeploy `api` |
| The app answers `502`, but every service is running | `PORT` isn't set on `api`, `web` or `ws`, so it listens on Railway's default 8080 instead of the port in the private URLs | Set `PORT` as in Step 6 and redeploy the service |
| Browser requests to `/api/*` fail | `API_URL` on `proxy` is missing or wrong | Set it to the API private domain and port, and redeploy `proxy` |
| Pages load, but data fetched on the server is missing | `API_INTERNAL_URL` on `web` is missing or wrong | Set it to the API private domain and port, and redeploy `web` |
| WebSocket connections fail in production | `proxy` is missing `WS_URL`, or the browser isn't going through the proxy | Send browser traffic to same-origin `/ws` on the proxy's domain, and set `WS_URL` on `proxy` |
| WS auth fails, or `/api/ws/*` returns `503` | `WS_API_SECRET` does not match between `api` and `ws`, or is unset on `api` (the internal WS routes fail closed) | Use the same shared secret in both services |
| Emails never arrive and the API logs `RESEND_API_KEY isn't set` | `RESEND_API_KEY` is unset | Add a real Resend API key and redeploy `api` |
| Passkeys stopped working for everyone | `BETTER_AUTH_URL`'s hostname changed, and a passkey is bound to the hostname it was created on (see [Passkeys](#passkeys)) | Users sign in with a password or Google and add a new passkey under Settings → Passkeys |
| Turnstile never validates | Site key and secret key do not match environments | Set the site key as the GitHub repository variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Step 8) and run `Redeploy All Services`. Set the same widget's secret as `TURNSTILE_SECRET_KEY` on `api`, and check that the proxy's domain is in the widget's hostnames |
| Sign-in and sign-up fail with "Something went wrong" (`500`), and `api` logs "CAPTCHA service unavailable" | Cloudflare doesn't recognize `TURNSTILE_SECRET_KEY` (the site key pasted in its place, for example), or couldn't be reached | Copy the widget's secret key into `TURNSTILE_SECRET_KEY` on `api`, and deploy the change |
| Sign-in and sign-up fail with "Captcha verification failed" (`403`) | The `api` log line "Cloudflare Turnstile verification failed" gives the reason: `siteverify_rejected` (another widget's secret, or a token used twice), `hostname_mismatch` (the app was opened on a hostname other than `BETTER_AUTH_URL`'s, or the secret is a test key) or `action_mismatch` (the page was loaded before the last deploy, or the secret is a test key) | Set the widget's own secret, open the app at `BETTER_AUTH_URL` or set `TURNSTILE_HOSTNAMES`, or reload the page |
| Latest changes do not appear after CI succeeds | The service was not affected by change detection, the `Deploy to Railway` job is waiting on the `production` environment approval, or Railway could not pull the GHCR image | Confirm the service appears in the CI run's affected list and deploy summary, approve the pending environment deployment, and make sure Railway can access `ghcr.io/<owner>/<repo>/<service>:sha-<commit>` |
| CI deploy job fails resolving services | `RAILWAY_TOKEN` is missing from the `production` environment, is not a project token, or Railway service names do not match `web`/`api`/`ws`/`proxy`/`migrate`/`cron` | Store a Railway project token as the `production` environment secret and align service names |
| Railway cannot pull `ghcr.io/<owner>/<repo>/<service>` during first setup | The images were never published (the repo predates the CI workflow) or the GHCR packages are still private | If there are no packages yet, run `Redeploy All Services` to publish them. Make each package public or configure registry credentials, then run `Redeploy All Services` again (or, if `RAILWAY_TOKEN` isn't set yet, redeploy the failed services in Railway) |
| Rate limits behave differently per instance | `REDIS_URL` is unset or Redis is unreachable, so limits fall back to per-instance memory | Point `REDIS_URL` at the shared `Redis` service |
