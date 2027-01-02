FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS pruner
WORKDIR /app
COPY . .
# The turbo in bun.lock: a bare `bunx turbo` fetches the newest release.
RUN bunx "$(bun -p 'require("./bun.lock").packages.turbo[0]')" prune @app/ws --docker

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS build
WORKDIR /app
COPY --from=pruner /app/out/json/ .
RUN bun install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
COPY --from=pruner /app/tsconfig.base.json ./
RUN bun run --filter=@app/ws build

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS runtime
WORKDIR /app

COPY --from=build /app/apps/ws/dist ./apps/ws/dist

EXPOSE 3002
USER bun
CMD ["bun", "apps/ws/dist/index.js"]
