FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY index.html ./
COPY scripts/build.mjs scripts/edict-sql.mjs scripts/
COPY public public
COPY src src
COPY worker worker
COPY deploiement deploiement
COPY drizzle drizzle
COPY sextant sextant
RUN node scripts/build.mjs

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production ATLAS_BIND=0.0.0.0 OPENCLAW_NO_AUTO_UPDATE=1 DO_NOT_TRACK=1 IDLE_CHROMIUM=/usr/bin/chromium OPENCLAW_BIN=/app/node_modules/.bin/openclaw OPENCLAW_PLUGIN_ROOT=/app/node_modules/@openclaw
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates curl libgomp1 tini git openssh-client && rm -rf /var/lib/apt/lists/* \
 && npm install --ignore-scripts --omit=optional --no-audit --no-fund openclaw@2026.12.24 playwright-core@1.62.1 node-llama-cpp@3.22.5 @node-llama-cpp/linux-x64@3.22.5 @openclaw/discord@2026.12.24 @openclaw/slack@2026.12.24 @openclaw/signal@2026.12.24 @openclaw/matrix@2026.12.24 @openclaw/line@2026.12.24 @openclaw/acpx@2026.12.24 @openclaw/proc-safe-linux-x64-gnu@0.7.0 @openclaw/fs-safe-linux-x64-gnu@0.29.1 \
 && npm rebuild openclaw --foreground-scripts \
 && npm cache clean --force && mkdir /data && chown node:node /data && ln -s /data/.gev /app/.gev && ln -s /data/.starnet-workspace /app/.starnet-workspace && echo '{"type":"module"}' > package.json
COPY --from=build /app/dist/server/index.js dist/server/index.js
COPY --from=build /app/dist/drizzle drizzle
COPY --from=build --chown=node:node /app/public/data/italy-zones.json public/data/italy-zones.json
COPY services services
COPY data data
COPY docs docs
COPY deploiement deploiement
COPY scripts/vps.mjs scripts/desk.mjs scripts/gateway.mjs scripts/inference.mjs scripts/idle-inference.mjs scripts/db.mjs scripts/openclaw-profile.mjs scripts/openclaw-probe.mjs scripts/openclaw-supervisor.mjs scripts/cycle-loop.mjs scripts/preuve-github.mjs scripts/preuve-autonomie.mjs scripts/preuve-moteur.mjs scripts/
USER node
RUN node --check scripts/vps.mjs && node -e "import('./dist/server/index.js').then(m=>{if(!m.default.fetch)process.exit(1)})" && node -e "require('playwright-core');import('node-llama-cpp').then(m=>m.getLlama({gpu:false,build:'never'}))"
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --start-period=5m --interval=60s --timeout=20s --retries=3 CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1
ENTRYPOINT ["/usr/bin/tini","-g","--"]
CMD ["node","scripts/vps.mjs"]
