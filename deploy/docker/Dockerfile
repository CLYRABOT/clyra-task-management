# Clyra application image. Build from the repo root:
#   docker build -f deploy/docker/Dockerfile -t clyra .
# The compose files build three containers from it: --target frontend, backend and rust.
FROM node:26-slim AS base
RUN npm install -g pnpm@12.23.0
WORKDIR /app

# ---- build the web SPA ----
FROM base AS web-build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @clyra/web build

# ---- frontend: Caddy serving the web app and proxying to the backend ----
FROM caddy:2-alpine AS frontend
COPY deploy/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist/client /srv
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

# ---- rust: the Rust server (plan 09), for the routes that moved to it ----
# The migrations are compiled in, so the Drizzle folder comes along. The caches keep rebuilds to
# the crates that changed.
FROM rust:1-slim-bookworm AS rust-build
WORKDIR /src
COPY server server
COPY packages/db/drizzle packages/db/drizzle
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/server/target \
    cargo build --release --locked --manifest-path server/Cargo.toml --bin clyra \
    && cp server/target/release/clyra /usr/local/bin/clyra

FROM debian:bookworm-slim AS rust
COPY --from=rust-build /usr/local/bin/clyra /usr/local/bin/clyra
USER nobody
EXPOSE 3000
CMD ["clyra"]

# ---- backend (default): server runs TypeScript directly via Node type stripping ----
FROM base AS backend
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/api/package.json packages/api/
COPY packages/auth/package.json packages/auth/
COPY packages/commands/package.json packages/commands/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/email/package.json packages/email/
COPY packages/cache/package.json packages/cache/
COPY packages/sync/package.json packages/sync/
COPY packages/jobs/package.json packages/jobs/
COPY packages/richtext/package.json packages/richtext/
COPY packages/collab/package.json packages/collab/
RUN pnpm install --frozen-lockfile --prod --filter "@clyra/server..."
COPY packages packages
COPY apps/server apps/server
COPY --from=web-build /app/apps/web/dist/client apps/web/dist/client
# Uploads and other local files (CLYRA_DATA_DIR). Mount a volume here to persist them.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/src/main.ts"]
