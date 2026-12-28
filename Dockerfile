# Stages: deps (every dependency) -> build (dist/) -> migrate (Prisma CLI) and runtime (the API).
FROM node:26-alpine AS deps
WORKDIR /app
# `npm ci` runs scripts/postinstall.mjs, which generates the Prisma client from prisma/ when the
# CLI is installed, so these must be here before it. Prisma reads tsconfig.json to decide how the
# generated imports end (.js here); without it they end in .ts and Node cannot load them.
COPY package.json package-lock.json prisma.config.ts tsconfig.json ./
COPY scripts ./scripts
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY tsconfig.build.json nest-cli.json ./
COPY src ./src
# Source maps are only read with --enable-source-maps, which the runtime does not set.
RUN npm run build && find dist -name '*.map' -delete

# Applies the migrations and exits. It is the only image that carries the Prisma CLI.
FROM deps AS migrate
ENV NODE_ENV=production
# The base image lags behind Alpine's security fixes, and the npm bundled in it is not needed to run
# Node. Both go before the scan, which fails on any HIGH finding that has a fix.
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM node:26-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
# The lockfile treats `prisma` (and Nest's testing and CLI packages) as optional peers, so --omit=dev
# alone keeps them and 260 MB of tooling; --omit=optional drops them. The client is already generated
# in dist/. Scripts are skipped because none is needed at runtime.
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force \
  && apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /app/dist ./dist
# --omit=optional would also drop a runtime dependency that ships its native binary as an optional
# package. Loading the whole module graph here fails the build in that case, instead of the start.
RUN test ! -e node_modules/prisma \
  && node --input-type=module -e "await import('./dist/app.module.js'); await import('./dist/app.setup.js')"
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/health/live`, { signal: AbortSignal.timeout(3000) }).then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))"]
# Node itself is PID 1, so Nest receives SIGTERM and shuts down gracefully.
CMD ["node", "dist/main.js"]
