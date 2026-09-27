FROM node:24-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive HOME=/tmp LANG=C.UTF-8
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 update && apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=120 install -y --no-install-recommends ca-certificates python3 chromium libreoffice-writer libreoffice-calc libreoffice-impress fonts-wqy-zenhei fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/zelos
RUN npm install --omit=dev --ignore-scripts --save-exact playwright-core@1.63.0
RUN apt-get update && apt-get install -y --no-install-recommends git poppler-utils && rm -rf /var/lib/apt/lists/*
COPY runner.mjs ./runner.mjs
COPY preview-fetch.mjs ./preview-fetch.mjs
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["node","/opt/zelos/runner.mjs"]
