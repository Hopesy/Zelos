# Build with the repository root as context: docker build -f deploy/Dockerfile .
FROM node:24-bookworm-slim AS workspace
RUN npm install --global pnpm@11.25.0
WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY packages/execution-runtime/package.json packages/execution-runtime/package.json
RUN --mount=type=cache,id=zelos-pnpm,target=/pnpm/store pnpm install --store-dir /pnpm/store --frozen-lockfile --filter zelos --filter @zelos/web --filter @zelos/server
COPY apps/web/ apps/web/
COPY apps/server/ apps/server/
COPY scripts/ scripts/
COPY skills/ skills/

FROM workspace AS web-build
RUN pnpm --filter @zelos/web build
FROM workspace AS server-build
RUN --mount=type=cache,id=zelos-pnpm,target=/pnpm/store pnpm --filter @zelos/server build && pnpm --store-dir /pnpm/store --filter @zelos/server --prod deploy /out/server && node scripts/normalize-deployment.mjs /out/server

FROM docker:29-cli AS docker-cli
FROM node:24-bookworm-slim AS search-tools
COPY scripts/prepare-linux-tools.mjs /tmp/prepare-linux-tools.mjs
RUN node /tmp/prepare-linux-tools.mjs /out

FROM node:24-bookworm-slim
LABEL io.zelos.harness-schema="1"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3100 DATA_DIR=/app/data WEB_DIST=/app/web
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends ca-certificates fonts-wqy-zenhei ripgrep && rm -rf /var/lib/apt/lists/*
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=search-tools /out/fd /usr/local/bin/fd
COPY --from=search-tools /out/licenses/ /usr/local/share/licenses/fd/
WORKDIR /app/server
COPY --from=server-build /out/server/ ./
COPY --from=web-build /build/apps/web/dist /app/web
RUN mkdir -p /app/data && chown -R node:node /app/data
ARG ZELOS_VERSION=0.1.0
ARG ZELOS_REVISION=development
ARG ZELOS_RUNTIME_IMAGE=zelos-runtime:0.1.0
LABEL org.opencontainers.image.version=$ZELOS_VERSION org.opencontainers.image.revision=$ZELOS_REVISION org.opencontainers.image.source="https://github.com/Hopesy/Zelos"
ENV ZELOS_VERSION=$ZELOS_VERSION SANDBOX_IMAGE=$ZELOS_RUNTIME_IMAGE
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3100/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
