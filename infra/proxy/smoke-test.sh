#!/usr/bin/env bash
# Starts a proxy image with nothing behind it and checks what it answers and
# what it logs. CI runs this before an image becomes `latest`.
#   infra/proxy/smoke-test.sh <image>
set -euo pipefail

container="$(docker run -d -p 127.0.0.1::8080 -e PORT=8080 \
  -e API_URL=127.0.0.1:1 -e WEB_URL=127.0.0.1:1 -e WS_URL=127.0.0.1:1 "$1")"
trap 'docker rm -f "$container" >/dev/null' EXIT

fail() {
  echo "::error::proxy image failed its smoke test: $1"
  docker logs "$container" 2>&1 | tail -50
  exit 1
}

url="http://$(docker port "$container" 8080/tcp)" || fail "it stopped at startup"

for i in $(seq 1 30); do
  curl -fsS "$url/robots.txt" >/dev/null 2>&1 && break
  [ "$i" -lt 30 ] || fail "it did not start"
  sleep 0.5
done

expect() { # status path [text in the body]
  local answer
  answer="$(curl -sS -w '\n%{http_code}' -H 'Referer: http://app/?t=secret-header' "$url$2")"
  [ "${answer##*$'\n'}" = "$1" ] || fail "$2 answered ${answer##*$'\n'}, not $1"
  [[ "$answer" == *"${3:-}"* ]] || fail "$2 did not answer with: $3"
}
expect 404 /.env
expect 403 /api/ws/events
expect 503 /api/health "Service is starting up"
expect 503 "/ws?token=secret-query" "WebSocket service is starting up"
expect 502 "/auth/reset-password?token=secret-query" "<html"
expect 503 "/api/auth/reset-password/secret-path?callbackURL=secret-query"
expect 503 "/API/auth/Reset-Password//secret-path"
expect 503 "/api/auth/reset-password%2Fsecret-path"
expect 502 "/auth/reset-password%3Ftoken=secret-query"
# Its error page fails too (no such file), which Caddy reports in its default log.
expect 502 "/FAVICON.ICO?token=secret-query"

sleep 1 # Docker collects the last lines on its own time
logs="$(docker logs "$container" 2>&1)"
[[ "$logs" == *'"uri":"/api/auth/reset-password/"'* ]] || fail "the reset link's request was not logged"
[[ "$logs" != *secret-* ]] || fail "a credential reached the logs"

echo "proxy image starts, answers on every route and keeps credentials out of its logs"
