# Clyra application image. Build from the repo root:
#   docker build -f deploy/docker/Dockerfile -t clyra .
FROM node:26-slim AS base
RUN npm install -g pnpm@12.23.0
WORKDIR /app

# ---- build the web SPA ----
FROM base AS web-build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @clyra/web build

# ---- runtime: server runs TypeScript directly via Node type stripping ----
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
RUN pnpm install --frozen-lockfile --prod --filter "@clyra/server..."
COPY packages packages
COPY apps/server apps/server
COPY --from=web-build /app/apps/web/dist/client apps/web/dist/client
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/src/main.ts"]
