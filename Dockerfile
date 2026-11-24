# syntax=docker/dockerfile:1.7
# Node 24 LTS, matching ImpactIQ and CriteriaIQ.

FROM node:24-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
# Each stage gets its own npm cache, locked, so BuildKit never runs both
# installs against one cache at once (that failed with ENOTEMPTY on Dokploy).
RUN --mount=type=cache,id=demoiq-npm-build,target=/root/.npm,sharing=locked npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=5000
WORKDIR /app
COPY package.json package-lock.json ./
# No `npm cache clean` here: the cache is a build mount, not part of the image.
RUN --mount=type=cache,id=demoiq-npm-runtime,target=/root/.npm,sharing=locked npm ci --omit=dev --no-audit --no-fund
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations
COPY seed ./seed
# Generated secrets (SESSION_SECRET, ENCRYPTION_KEY) live here; mount a volume so they survive redeploys.
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
VOLUME ["/data"]
USER node
EXPOSE 5000
# No curl in the slim image, so the health check uses Node's fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://localhost:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# The server handles SIGTERM itself (graceful shutdown); compose adds an init process via `init: true`.
CMD ["node", "dist/server/index.js"]
