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

FROM node:24-alpine AS deps
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Runtime: production dependencies and the build output only. Files stay root-owned (read-only for
# the app user); only .next/cache is writable.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/frontend
COPY --from=deps /app/frontend/node_modules ./node_modules
COPY --from=build /app/frontend/.next ./.next
COPY --from=build /app/frontend/public ./public
COPY frontend/package.json frontend/server.mjs frontend/proxy-config.mjs frontend/next.config.ts ./
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
# Plain HTTP from loopback gets 308 (allowlisted host) or 421 (loopback host): any non-5xx answer is healthy.
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:3000/login',{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "server.mjs"]
