# Build with the repository root as context: docker build -f deploy/Dockerfile .
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
ARG DEBIAN_IMAGE=debian:bookworm-slim@sha256:99c0b25c46d0214d5a2091092e7908907dcaecd6a962cde0ac700acee222b6f3
FROM ${NODE_IMAGE} AS node-runtime
FROM ${NODE_IMAGE} AS workspace
RUN npm install --global pnpm@11.25.0
WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY packages/execution-runtime/package.json packages/execution-runtime/package.json
COPY packages/scene-library/package.json packages/scene-library/package.json
RUN --mount=type=cache,id=zelos-pnpm,target=/pnpm/store pnpm install --store-dir /pnpm/store --frozen-lockfile --filter zelos --filter @zelos/web --filter @zelos/server --filter @zelos/execution-runtime
COPY apps/web/ apps/web/
COPY apps/server/ apps/server/
COPY scripts/ scripts/
COPY skills/ skills/
COPY packages/execution-runtime/ packages/execution-runtime/
COPY packages/scene-library/ packages/scene-library/

FROM workspace AS web-build
RUN pnpm --filter @zelos/web build
FROM workspace AS server-build
RUN pnpm --filter @zelos/server build
FROM server-build AS core-files
RUN node scripts/package-image.mjs core /out/image
FROM server-build AS full-files
RUN node scripts/package-image.mjs full /out/image

FROM docker:29-cli AS docker-cli
FROM ${NODE_IMAGE} AS search-tools
COPY scripts/prepare-linux-tools.mjs /tmp/prepare-linux-tools.mjs
RUN node /tmp/prepare-linux-tools.mjs /out

# Keep Node/npm and their notices; Yarn and headers stay in build stages.
FROM ${DEBIAN_IMAGE} AS base
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=node-runtime /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
LABEL io.zelos.harness-schema="1"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3100 DATA_DIR=/app/data WEB_DIST=/app/web
ENV DEBIAN_FRONTEND=noninteractive HOME=/tmp LANG=C.UTF-8
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 update && apt-get install -y --no-install-recommends ca-certificates libatomic1 libstdc++6 git ripgrep && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node && useradd --uid 1000 --gid node --shell /bin/bash --create-home node \
    && ln -s /usr/local/bin/node /usr/local/bin/nodejs \
    && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=search-tools /out/fd /usr/local/bin/fd
COPY --from=search-tools /out/licenses/ /usr/local/share/licenses/fd/
WORKDIR /app/server
RUN mkdir -p /app/data /work && chown node:node /app/data /work
ARG ZELOS_VERSION=0.1.0
ARG ZELOS_REVISION=development
ARG ZELOS_RUNTIME_IMAGE=zelos-app:0.1.0
LABEL org.opencontainers.image.version=$ZELOS_VERSION org.opencontainers.image.revision=$ZELOS_REVISION org.opencontainers.image.source="https://github.com/Hopesy/Zelos"
ENV ZELOS_VERSION=$ZELOS_VERSION SANDBOX_IMAGE=$ZELOS_RUNTIME_IMAGE
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3100/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]

FROM base AS core
ENV ZELOS_IMAGE_PROFILE=core
LABEL io.zelos.image-profile="core"
# A single COPY preserves hardlinks between the application and worker closures.
COPY --from=core-files /out/image/ /
COPY --from=web-build /build/apps/web/dist /app/web

FROM base AS full
ARG ZELOS_RUNTIME_IMAGE=zelos-app:0.1.0-full
ENV ZELOS_IMAGE_PROFILE=full SANDBOX_IMAGE=$ZELOS_RUNTIME_IMAGE
LABEL io.zelos.image-profile="full"
USER root
RUN sed -i 's|http://|https://|g' /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 update && apt-get -o Acquire::Retries=3 install -y --no-install-recommends python3-venv poppler-utils chromium libreoffice-writer libreoffice-calc libreoffice-impress fonts-wqy-zenhei fonts-liberation && rm -rf /var/lib/apt/lists/*
COPY --from=full-files /out/image/ /
COPY --from=web-build /build/apps/web/dist /app/web
COPY scripts/prepare-document-mcp.mjs scripts/prepare-cad-windows.mjs /opt/zelos/
RUN node /opt/zelos/prepare-document-mcp.mjs /opt/zelos
COPY skills/terminal-strip/requirements.txt /opt/zelos/document-requirements.txt
RUN python3 -m venv /opt/zelos/python && /opt/zelos/python/bin/pip install --no-cache-dir --only-binary=:all: -r /opt/zelos/document-requirements.txt
RUN printf '%s\n' '#!/bin/sh' 'exec /opt/zelos/python/bin/python "$@"' > /usr/local/bin/python && chmod 755 /usr/local/bin/python && ln -s /usr/local/bin/python /usr/local/bin/python3
COPY apps/server/src/cad-mcp.mjs /opt/zelos/cad-mcp.mjs
ENV ZELOS_CAD_MCP_BRIDGE=/opt/zelos/cad-mcp.mjs
USER node

FROM core AS default
