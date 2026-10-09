FROM node:24-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive HOME=/tmp LANG=C.UTF-8
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 update && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 install -y --no-install-recommends ca-certificates python3 chromium libreoffice-writer libreoffice-calc libreoffice-impress fonts-wqy-zenhei fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/zelos
COPY sandbox/package.json sandbox/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
RUN apt-get update && apt-get install -y --no-install-recommends git poppler-utils && rm -rf /var/lib/apt/lists/*
COPY sandbox/runner.mjs ./runner.mjs
COPY sandbox/command.mjs ./command.mjs
COPY sandbox/preview-fetch.mjs ./preview-fetch.mjs
COPY sandbox/browser.mjs ./browser.mjs
COPY sandbox/browser-proxy.mjs ./browser-proxy.mjs
COPY server/src/plugin-worker.mjs ./plugin-worker.mjs
COPY server/src/plugin-install-worker.mjs ./plugin-install-worker.mjs
COPY server/src/plugin-bundle.mjs ./plugin-bundle.mjs
COPY server/src/plugin-session-state.mjs ./plugin-session-state.mjs
COPY server/src/plugin-event-stream.mjs ./plugin-event-stream.mjs
COPY server/src/plugin-fetch-worker.mjs ./plugin-fetch-worker.mjs
COPY server/src/plugin-registrations-worker.mjs ./plugin-registrations-worker.mjs
COPY server/src/plugin-presentation-worker.mjs ./plugin-presentation-worker.mjs
COPY server/src/plugin-mutations.mjs ./plugin-mutations.mjs
COPY server/src/plugin-wire.mjs ./plugin-wire.mjs
COPY server/src/plugin-capabilities-worker.mjs ./plugin-capabilities-worker.mjs
COPY server/src/mcp-command.mjs ./mcp-command.mjs
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["node","/opt/zelos/runner.mjs"]
