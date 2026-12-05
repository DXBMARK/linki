# Alpine compatibility candidate. Build only from the reviewed Node base digest.
ARG NODE_BASE
FROM ${NODE_BASE} AS build
ARG APP_VERSION
ARG SOURCE_REVISION
RUN apk add --no-cache python3 make g++ pkgconf ca-certificates
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3 sharp unrs-resolver --no-audit --no-fund
COPY . .
RUN test -n "$APP_VERSION" && test -n "$SOURCE_REVISION" && test "$(cat VERSION)" = "$APP_VERSION" && \
    NEXTAUTH_SECRET="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')" \
    LINKI_DB_PATH=/tmp/linki-build.db npm run build && \
    rm -f /tmp/linki-build.db /tmp/linki-build.db-wal /tmp/linki-build.db-shm && \
    npm prune --omit=dev --ignore-scripts --no-audit --no-fund
FROM ${NODE_BASE} AS runtime
ARG APP_VERSION
ARG SOURCE_REVISION
ARG CHROMIUM_VERSION=158.0.8127.107-r0
LABEL org.opencontainers.image.version="$APP_VERSION" org.opencontainers.image.revision="$SOURCE_REVISION"
RUN apk upgrade --no-cache && apk add --no-cache "chromium=$CHROMIUM_VERSION" ca-certificates font-dejavu libstdc++ && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack && \
    rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx && \
    apk info -vv | LC_ALL=C sort > /opt/linki-apk-inventory.txt
WORKDIR /app
COPY --from=build /app /app
ENV APP_VERSION=$APP_VERSION APP_REVISION=$SOURCE_REVISION NODE_ENV=production
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium NEXT_TELEMETRY_DISABLED=1
ENV LINKI_DB_PATH=/data/linki.db
RUN mkdir -p /data /app/.next/cache && chown node:node /data && chown -R node:node /app/.next/cache
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/auth/csrf',{signal:AbortSignal.timeout(3500)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node","node_modules/next/dist/bin/next","start","--hostname","0.0.0.0"]
