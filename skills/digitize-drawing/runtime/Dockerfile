FROM node:24-bookworm-slim AS node
FROM python:3.14-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
ENV NPM_CLI=/usr/local/lib/node_modules/npm/bin/npm-cli.js
WORKDIR /opt/skill
COPY requirements.lock setup.mjs ./
COPY recad/package.json recad/package-lock.json ./recad/
RUN node setup.mjs
COPY . .
ENV PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
USER 1000:1000
ENTRYPOINT ["node","/opt/skill/entry.mjs"]
