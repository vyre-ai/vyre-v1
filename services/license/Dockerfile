# The Vyre license service (services/license). It is ours and runs in the United States: customers never run it.
# Build from the repo root: docker build -f services/license/Dockerfile .
# It holds only the files the service imports; services/license/tests/deploy.test.ts fails when the two drift apart.
# The base is pinned by digest, the same pin as images/vyred/Dockerfile.
FROM node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205

WORKDIR /opt/vyre
RUN printf '{ "private": true, "type": "module" }\n' > package.json \
 && install -d -o node -g node -m 0700 /data

COPY services/license/src/handler.ts services/license/src/keys.ts services/license/src/log.ts services/license/src/main.ts services/license/src/
COPY services/license/src/ratelimit.ts services/license/src/service.ts services/license/src/store.ts services/license/src/
COPY kernel/src/clock/index.ts kernel/src/clock/
COPY kernel/src/identity/stretch.ts kernel/src/identity/
COPY kernel/src/license/file.ts kernel/src/license/revoke.ts kernel/src/license/
COPY kernel/src/seal/box.ts kernel/src/seal/index.ts kernel/src/seal/person-memory.ts kernel/src/seal/wire.ts kernel/src/seal/
COPY services/license/entrypoint.sh /usr/local/lib/license-entrypoint.sh

ENV NODE_ENV=production \
    LICENSE_DB=/data/license.sqlite \
    PORT=8787
EXPOSE 8787

# The container starts as root only so the entrypoint can give the mounted volume (root owned on Railway) to the `node` user.
# The service itself always runs as `node`. There is no VOLUME line: Railway attaches its own volume at /data.
ENTRYPOINT ["/bin/sh", "/usr/local/lib/license-entrypoint.sh"]
CMD ["node", "services/license/src/main.ts"]
