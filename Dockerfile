FROM node:24-bookworm-slim AS web-build
WORKDIR /build/App/web
COPY App/web/package*.json ./
RUN npm ci
COPY App/web/ ./
RUN npm run build
FROM node:24-bookworm-slim AS server-build
WORKDIR /build/App/server
COPY App/server/package*.json ./
RUN npm ci
COPY App/server/ ./
COPY skills/ /build/skills/
RUN npm run build && npm prune --omit=dev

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
COPY --from=server-build /build/App/server/package.json ./
COPY --from=server-build /build/App/server/node_modules ./node_modules
COPY --from=server-build /build/App/server/dist ./dist
COPY --from=server-build /build/App/server/runtime-home.cjs ./runtime-home.cjs
COPY --from=server-build /build/App/server/local-resources.cjs ./local-resources.cjs
COPY --from=server-build /build/App/server/release-runtime.cjs ./release-runtime.cjs
COPY --from=web-build /build/App/web/dist /app/web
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
