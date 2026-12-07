# INF-11: backend images, built in CI from the repository root (context: .).
#   target runtime: the API + queue workers (node dist/main)
#   target migrate: prisma migrate deploy (runs once per deploy, as tm_migrator)
FROM node:24-alpine AS build
WORKDIR /app/backend
# postinstall runs `prisma generate`: schema and prisma.config.ts come first. The URL is a
# placeholder; generate does not connect.
ENV MIGRATION_DATABASE_URL=postgresql://build@localhost/build
# tsconfig decides the generated import extension (.js); without it Prisma emits .ts imports.
COPY backend/package.json backend/package-lock.json backend/prisma.config.ts backend/tsconfig*.json ./
COPY database/prisma /app/database/prisma
RUN npm ci --no-audit --no-fund
COPY backend ./
RUN npm run build

FROM build AS migrate
# The real MIGRATION_DATABASE_URL comes from the env file at run time.
ENV NODE_ENV=production MIGRATION_DATABASE_URL=""
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM build AS prune
RUN npm prune --omit=dev

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app/backend
COPY --from=prune --chown=node:node /app/backend/node_modules ./node_modules
COPY --from=prune --chown=node:node /app/backend/dist ./dist
COPY --from=prune --chown=node:node /app/backend/package.json ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health >/dev/null || exit 1
CMD ["node", "dist/main"]
