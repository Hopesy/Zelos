ARG NODE_IMAGE=node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
ARG DEBIAN_IMAGE=debian:bookworm-slim@sha256:99c0b25c46d0214d5a2091092e7908907dcaecd6a962cde0ac700acee222b6f3
FROM ${NODE_IMAGE} AS node-runtime
FROM ${NODE_IMAGE} AS runtime-deps
RUN npm install --global pnpm@11.25.0
WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY packages/execution-runtime/ packages/execution-runtime/
COPY scripts/cli-dependencies.mjs scripts/package-container.mjs scripts/prune-container.mjs scripts/runtime-pruning-policy.mjs scripts/
RUN --mount=type=cache,id=zelos-pnpm,target=/pnpm/store pnpm install --store-dir /pnpm/store --frozen-lockfile --filter zelos --filter @zelos/execution-runtime --ignore-scripts
FROM runtime-deps AS core-deps
RUN node scripts/package-container.mjs runtime core /out/runtime

FROM ${NODE_IMAGE} AS search-tools
COPY scripts/prepare-linux-tools.mjs /tmp/prepare-linux-tools.mjs
RUN node /tmp/prepare-linux-tools.mjs /out

FROM ${DEBIAN_IMAGE} AS base
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=node-runtime /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
ENV DEBIAN_FRONTEND=noninteractive HOME=/tmp LANG=C.UTF-8
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 update && apt-get install -y --no-install-recommends ca-certificates libatomic1 libstdc++6 git ripgrep && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node && useradd --uid 1000 --gid node --shell /bin/bash --create-home node \
    && ln -s /usr/local/bin/node /usr/local/bin/nodejs \
    && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version
COPY --from=search-tools /out/fd /usr/local/bin/fd
COPY --from=search-tools /out/licenses/ /usr/local/share/licenses/fd/
WORKDIR /opt/zelos
COPY packages/execution-runtime/runner.mjs ./runner.mjs
COPY packages/execution-runtime/command.mjs ./command.mjs
COPY packages/execution-runtime/preview-fetch.mjs ./preview-fetch.mjs
COPY packages/execution-runtime/file-tools.mjs ./file-tools.mjs
COPY packages/execution-runtime/browser.mjs ./browser.mjs
COPY packages/execution-runtime/browser-proxy.mjs ./browser-proxy.mjs
COPY apps/server/src/pi/contracts.mjs ./pi/contracts.mjs
COPY apps/server/src/pi/compatibility.mjs ./pi/compatibility.mjs
COPY apps/server/src/plugin-worker.mjs ./plugin-worker.mjs
COPY apps/server/src/plugin-install-worker.mjs ./plugin-install-worker.mjs
COPY apps/server/src/scene-contributions.mjs ./scene-contributions.mjs
COPY apps/server/src/caller-delivery-template.mjs ./caller-delivery-template.mjs
COPY apps/server/src/network-proxy.mjs ./network-proxy.mjs
COPY apps/server/src/plugin-bundle.mjs ./plugin-bundle.mjs
COPY apps/server/src/plugin-session-state.mjs ./plugin-session-state.mjs
COPY apps/server/src/plugin-event-stream.mjs ./plugin-event-stream.mjs
COPY apps/server/src/plugin-fetch-worker.mjs ./plugin-fetch-worker.mjs
COPY apps/server/src/plugin-registrations-worker.mjs ./plugin-registrations-worker.mjs
COPY apps/server/src/plugin-presentation-worker.mjs ./plugin-presentation-worker.mjs
COPY apps/server/src/plugin-mutations.mjs ./plugin-mutations.mjs
COPY apps/server/src/plugin-wire.mjs ./plugin-wire.mjs
COPY apps/server/src/plugin-wire-storage.mjs ./plugin-wire-storage.mjs
COPY apps/server/src/storage-owned-write.mjs ./storage-owned-write.mjs
COPY apps/server/src/guarded-fs.mjs ./guarded-fs.mjs
COPY apps/server/src/plugin-capabilities-worker.mjs ./plugin-capabilities-worker.mjs
COPY apps/server/src/mcp-command.mjs ./mcp-command.mjs
COPY apps/server/src/document-mcp-command.mjs ./document-mcp-command.mjs
COPY apps/server/src/document-service-packages.mjs ./document-service-packages.mjs
COPY apps/server/src/builtin-capabilities.mjs ./builtin-capabilities.mjs
COPY apps/server/src/capability-artifacts.mjs ./capability-artifacts.mjs
COPY apps/server/src/native-runtime.mjs ./native-runtime.mjs
COPY apps/server/src/resource-preparation.mjs ./resource-preparation.mjs
COPY apps/server/src/storage-resource-lifecycle.mjs ./storage-resource-lifecycle.mjs
COPY apps/server/src/storage-governance.mjs ./storage-governance.mjs
COPY apps/server/src/storage-ledger.mjs ./storage-ledger.mjs
COPY apps/server/src/storage-mount.mjs ./storage-mount.mjs
COPY apps/server/src/storage-migration-gate.mjs ./storage-migration-gate.mjs
COPY apps/server/src/storage-resources.mjs ./storage-resources.mjs
COPY apps/server/src/storage-paths.mjs ./storage-paths.mjs
COPY apps/server/src/storage-inventory.mjs ./storage-inventory.mjs
COPY apps/server/src/storage-budget.mjs ./storage-budget.mjs
COPY apps/server/src/storage-pressure.mjs ./storage-pressure.mjs
COPY apps/server/src/storage-metrics.mjs ./storage-metrics.mjs
COPY apps/server/src/storage-maintenance-events.mjs ./storage-maintenance-events.mjs
COPY apps/server/src/storage-errors.mjs ./storage-errors.mjs
COPY apps/server/src/storage-emergency.mjs ./storage-emergency.mjs
COPY apps/server/src/storage-scope.mjs ./storage-scope.mjs
COPY apps/server/src/storage-history.mjs ./storage-history.mjs
COPY apps/server/src/storage-retention.mjs ./storage-retention.mjs
COPY apps/server/src/storage-maintenance-coordination.mjs ./storage-maintenance-coordination.mjs
COPY apps/server/storage-layout.cjs /opt/storage-layout.cjs
COPY apps/server/runtime-home.cjs /opt/runtime-home.cjs
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["node","/opt/zelos/runner.mjs"]

FROM base AS core
ENV ZELOS_IMAGE_PROFILE=core
LABEL io.zelos.image-profile="core"
COPY --from=core-deps /out/runtime/ /opt/zelos/

FROM core AS default
