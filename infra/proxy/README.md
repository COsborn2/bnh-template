# Proxy (Caddy)

Caddy reverse proxy that routes traffic to the web and API services. Includes a cold-start loading page served when upstream services are scaled to zero.

This directory exists only in the template repo. The proxy is fully generic — every behavior is driven by env vars (`API_URL`, `WEB_URL`, `WS_URL`, `APP_NAME` for the loading-page title) — so scaffolded apps do not carry this source; they run the image this repo publishes to `ghcr.io/cosborn2/bnh-template/proxy` (`:latest` recommended). Changes merged here reach consumers when they redeploy their `proxy` service.

That makes this directory part of every consumer's trust boundary: the proxy sees their visitors' passwords and session cookies. Dependabot therefore never merges its base image by itself, and CI publishes `:latest` only after `smoke-test.sh` has started the image and checked what it answers and logs.

Maintainer note: the GHCR `proxy` package must stay **public** so consumers' Railway projects can pull it without credentials.

## How It Works

- `/api/*` routes to the API service
- `/ws*` routes to the WebSocket service
- Everything else routes to the web service
- When an upstream is unreachable (502), `handle_errors` kicks in:
  - **Browser requests** get a branded loading page that auto-refreshes until the service is up
  - **API requests** (`/api/*`) get a `503` JSON response: `{"error":"Service is starting up","retryAfter":3}`

## Logging

- Common scanner noise and direct static utility paths such as `robots.txt` and the proxy-served `favicon.ico` are skipped in access logs.
- Proxied requests keep their access logs and include a lightweight `route` label so it is easier to distinguish `api`, `ws`, `web`, and startup-fallback traffic in Railway logs.
- No log line, access or error, carries a URL's query string, a password-reset link's token or request headers: they can hold credentials and email addresses.
- Remaining access log entries are trimmed down by dropping verbose request/response header objects while keeping a compact `client_ip` field (Caddy's resolved real client IP) plus the raw `x_forwarded_for` / `x_real_ip` header values for debugging the trust chain.

## Client IP Trust

The global `servers` block trusts Railway's private/CGNAT hop (`trusted_proxies static private_ranges 100.64.0.0/10`) and reads `client_ip_headers X-Real-IP X-Forwarded-For`, so Caddy's `{client_ip}` placeholder resolves to the real end-user IP instead of the internal proxy address. Every `reverse_proxy` block then overwrites `X-Real-IP` and `X-Forwarded-For` with that resolved value, so upstreams (better-auth IP records, per-IP rate limiting) receive exactly one trustworthy, non-spoofable client IP.

## Theme Colors

The loading page's colors are declared inline at the top of `loading.html`. Edit that file directly.

## Local Testing

Build and run the container with fake upstream URLs to simulate scale-to-zero:

```bash
docker build -t app-proxy-test .

docker run --rm -p 8080:8080 \
  -e PORT=8080 \
  -e API_URL=http://localhost:9999 \
  -e WEB_URL=http://localhost:9998 \
  -e APP_NAME=MyApp \
  app-proxy-test
```

Then verify:

```bash
# Should show the loading page in a browser
open http://localhost:8080

# Should return 502 (Caddy error status preserved)
curl -s -o /dev/null -w '%{http_code}' http://localhost:8080

# Should return 503 JSON
curl -s http://localhost:8080/api/test
```

`Ctrl+C` to stop the container. `./smoke-test.sh app-proxy-test` runs the checks CI makes.

## Files

| File | Purpose |
|------|---------|
| `Caddyfile` | Caddy config with routing and `handle_errors` |
| `Dockerfile` | Container image (caddy:2-alpine + config + loading page) |
| `loading.html` | Cold-start loading page served while upstreams are unreachable |
| `smoke-test.sh` | Starts an image with nothing behind it and checks its answers and logs |
