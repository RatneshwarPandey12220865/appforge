# Sandbox image: every project runs in a container built from this image.
# Template dependencies are pre-installed at build time so a fresh project
# starts its dev server in ~1s instead of waiting for `npm install`.
FROM node:22-alpine

RUN apk add --no-cache coreutils tini

WORKDIR /opt/template
COPY templates/react-vite/package.json ./
RUN npm install --no-audit --no-fund && npm cache clean --force

COPY docker/start-dev.sh /usr/local/bin/start-dev.sh
RUN chmod +x /usr/local/bin/start-dev.sh \
  && mkdir -p /workspace && chown -R node:node /workspace /opt/template

USER node
WORKDIR /workspace
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sleep", "infinity"]
