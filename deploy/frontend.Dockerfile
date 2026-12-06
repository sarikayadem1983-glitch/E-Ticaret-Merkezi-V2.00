# INF-11: frontend (Next.js + BFF, server.mjs). Built in CI from the repository root.
# STORAGE_ENDPOINT is baked into the CSP img-src at build time (next.config.ts).
FROM node:24-alpine AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
ARG STORAGE_ENDPOINT=""
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 STORAGE_ENDPOINT=${STORAGE_ENDPOINT}
RUN npm run build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/frontend
COPY --from=build --chown=node:node /app/frontend ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 \
  CMD wget -qO- http://127.0.0.1:3000/login >/dev/null || exit 1
CMD ["node", "server.mjs"]
