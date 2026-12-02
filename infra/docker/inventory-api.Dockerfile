# syntax=docker/dockerfile:1
# Build context is the repo root: docker build -f infra/docker/inventory-api.Dockerfile .
# Same image runs the API (default CMD), migrations (`node dist/db/migrate.js`),
# seed (`dist/db/seed.js`) and the nightly reset (`dist/demo/reset.js`).
ARG APP=inventory-api
ARG PORT=4101

FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

# 1. Prune the monorepo to this app and its workspace dependencies.
FROM base AS pruner
ARG APP
COPY . .
RUN npm install -g turbo@2.11.13 \
 && turbo prune @repo/${APP} --docker

# 2. Install, build, then reinstall production dependencies only.
FROM base AS builder
ARG APP
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
RUN pnpm exec turbo run build --filter=@repo/${APP}...
RUN find . -name node_modules -type d -prune -exec rm -rf {} + \
 && rm -rf .turbo \
 && pnpm install --prod --frozen-lockfile

# 3. Runtime.
FROM base AS runner
ARG APP
ARG PORT
ENV NODE_ENV=production PORT=${PORT}
COPY --from=builder --chown=node:node /app /app
WORKDIR /app/apps/${APP}
USER node
EXPOSE ${PORT}
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
