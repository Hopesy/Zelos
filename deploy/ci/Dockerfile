# Dependency-only Linux environments. Keep public layers free of application sources.
FROM node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205 AS node
FROM ubuntu:24.04 AS core
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=node /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
ARG PNPM
ENV LANG=C.UTF-8
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    apt-get -o Acquire::Retries=3 update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
    ca-certificates git libatomic1 libstdc++6 ripgrep fd-find && \
    npm install --global "$PNPM" && npm cache clean --force && \
    node --version && pnpm --version && rm -rf /var/lib/apt/lists/*
WORKDIR /work

FROM core AS graphics
ARG ELECTRON
COPY deploy/ci/graphics.list /opt/zelos/graphics.list
# Keep the deb cache for native runners where Electron uses the host's Chromium sandbox.
RUN mkdir -p /opt/zelos/debs/partial && apt-get -o Acquire::Retries=3 update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 -o Dir::Cache::archives=/opt/zelos/debs \
      install -y --download-only --no-install-recommends $(cat /opt/zelos/graphics.list) && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Dir::Cache::archives=/opt/zelos/debs \
      install -y --no-download --no-install-recommends $(cat /opt/zelos/graphics.list) && \
    libreoffice --version && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /tmp/desktop --ignore-scripts --no-audit --no-fund "electron@$ELECTRON" && \
    node /tmp/desktop/node_modules/electron/install.js && \
    mv /tmp/desktop/node_modules/electron/dist /opt/zelos/electron && \
    test -x /opt/zelos/electron/electron && test -f /opt/zelos/electron/chrome-sandbox && \
    rm -rf /tmp/desktop /root/.cache/electron && npm cache clean --force

FROM core AS drawing
RUN apt-get -o Acquire::Retries=3 update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
    python3 python3-venv poppler-utils libglib2.0-0t64 libgomp1 fonts-wqy-zenhei && rm -rf /var/lib/apt/lists/*
COPY skills/terminal-strip/requirements.txt /opt/zelos/requirements.txt
RUN python3 -m venv /opt/zelos/terminal && \
    /opt/zelos/terminal/bin/python -m pip install --no-cache-dir -r /opt/zelos/requirements.txt && \
    /opt/zelos/terminal/bin/python -c "import jsonschema,openpyxl,pdfplumber,pypdf"
COPY skills/digitize-drawing/runtime/package*.json skills/digitize-drawing/runtime/requirements.lock skills/digitize-drawing/runtime/setup.mjs /opt/zelos/digitize/
RUN node /opt/zelos/digitize/setup.mjs && /opt/zelos/digitize/.venv/bin/python -c "import cv2,ezdxf,pymupdf" && npm cache clean --force
