FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS cad-build
ARG TARGETARCH
WORKDIR /src/cad
COPY skills/terminal-strip/scripts/cad_native/ ./
RUN case "${TARGETARCH}" in amd64) rid=linux-x64 ;; arm64) rid=linux-arm64 ;; *) exit 1 ;; esac && dotnet publish CadConverter.csproj -c Release -r "$rid" --self-contained true -p:RestoreLockedMode=true -o /out

FROM node:24-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive HOME=/tmp LANG=C.UTF-8
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 update && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 install -y --no-install-recommends ca-certificates python3 chromium libreoffice-writer libreoffice-calc libreoffice-impress fonts-wqy-zenhei fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/zelos
COPY sandbox/package.json sandbox/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY scripts/prepare-document-mcp.mjs scripts/prepare-cad-windows.mjs /opt/zelos/
RUN node /opt/zelos/prepare-document-mcp.mjs /opt/zelos
RUN apt-get update && apt-get install -y --no-install-recommends git poppler-utils python3-venv ripgrep fd-find && ln -s /usr/bin/fdfind /usr/local/bin/fd && rm -rf /var/lib/apt/lists/*
COPY skills/terminal-strip/requirements.txt /opt/zelos/document-requirements.txt
RUN python3 -m venv /opt/zelos/python && /opt/zelos/python/bin/pip install --no-cache-dir --only-binary=:all: -r /opt/zelos/document-requirements.txt
# Calling the venv interpreter through an outside symlink loses pyvenv.cfg.
# A wrapper preserves the interpreter path even under the runner's clean PATH.
RUN printf '%s\n' '#!/bin/sh' 'exec /opt/zelos/python/bin/python "$@"' > /usr/local/bin/python && chmod 755 /usr/local/bin/python && ln -s /usr/local/bin/python /usr/local/bin/python3
COPY --from=cad-build /out/ /opt/zelos/cad/
RUN ln -s /opt/zelos/cad/zelos-cad /usr/local/bin/zelos-cad
COPY sandbox/runner.mjs ./runner.mjs
COPY sandbox/command.mjs ./command.mjs
COPY sandbox/preview-fetch.mjs ./preview-fetch.mjs
COPY sandbox/file-tools.mjs ./file-tools.mjs
COPY sandbox/browser.mjs ./browser.mjs
COPY sandbox/browser-proxy.mjs ./browser-proxy.mjs
COPY App/server/src/plugin-worker.mjs ./plugin-worker.mjs
COPY App/server/src/plugin-install-worker.mjs ./plugin-install-worker.mjs
COPY App/server/src/network-proxy.mjs ./network-proxy.mjs
COPY App/server/src/plugin-bundle.mjs ./plugin-bundle.mjs
COPY App/server/src/plugin-session-state.mjs ./plugin-session-state.mjs
COPY App/server/src/plugin-event-stream.mjs ./plugin-event-stream.mjs
COPY App/server/src/plugin-fetch-worker.mjs ./plugin-fetch-worker.mjs
COPY App/server/src/plugin-registrations-worker.mjs ./plugin-registrations-worker.mjs
COPY App/server/src/plugin-presentation-worker.mjs ./plugin-presentation-worker.mjs
COPY App/server/src/plugin-mutations.mjs ./plugin-mutations.mjs
COPY App/server/src/plugin-wire.mjs ./plugin-wire.mjs
COPY App/server/src/guarded-fs.mjs ./guarded-fs.mjs
COPY App/server/src/plugin-capabilities-worker.mjs ./plugin-capabilities-worker.mjs
COPY App/server/src/mcp-command.mjs ./mcp-command.mjs
COPY App/server/src/document-mcp-command.mjs ./document-mcp-command.mjs
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["node","/opt/zelos/runner.mjs"]
