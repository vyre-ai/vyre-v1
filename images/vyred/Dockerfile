# The vyred image: the Vyre daemon (host/src/daemon/main.ts) for the server and device roles (ARCH 7.13, spec 3.13). One image, the role comes from VYRE_ROLE.
# Build from the repo root: docker buildx bake -f images/vyred/docker-bake.hcl   (linux/amd64 and linux/arm64)
# The base is pinned by digest (the multi-arch index of node:24-bookworm-slim). Bump the pin on purpose, with the tag it was taken from in this comment.
# node:24-bookworm-slim, taken 25 Oct 2026.
FROM node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205

LABEL org.opencontainers.image.title="vyred" \
      org.opencontainers.image.source="https://github.com/vyre-ai/vyre" \
      org.opencontainers.image.licenses="Elastic-2.0"

# curl, jq, ripgrep, zip, python3 and a C compiler: a chat's own shell has the same tools as the Vyre terminal (images/agent-workspace), and VYRE_SHELL_TOOLS below tells the agent so.
# git for project checkouts, tmux for terminals, tini as PID 1 (it reaps children and keeps tmux sessions alive across a vyred restart), bubblewrap for the sandbox a CLI engine runs in
# on a computer that joined a Space (--role compute).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git tmux tini bubblewrap curl jq ripgrep unzip zip python3 python3-pip python3-venv build-essential pkg-config \
 && rm -rf /var/lib/apt/lists/*

# The node image ships uid 1000 as `node`. vyred runs as that user and owns /data.
RUN install -d -o node -g node -m 0700 /data \
 && install -d -o node -g node -m 0700 /keys \
 && install -d -o node -g node -m 0755 /work \
 && install -d -o node -g node -m 0700 /run/vyre-keyhelper \
 && install -d -o node -g node -m 0700 /signins

WORKDIR /opt/vyre
COPY --chown=node:node . /opt/vyre
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts \
 && npm cache clean --force

# The second wall around what Claude Code runs when a chat uses a Claude sign-in (modules/engine/signin-turn.ts): root's, so nothing that runs as node can change it.
RUN install -D -o root -g root -m 0755 /opt/vyre/modules/engine/signin-wall.sh /usr/local/lib/vyre/signin-wall

# The CLI engines a chat runs with on this server: Claude Code, Codex and Grok, each at the exact version modules/engine/engine-pins.ts pins (an engine that changes under a person between two chats
# is not what they signed in to). They come from the vendors' own downloads and each is checked against its pinned SHA-256 before it is kept, by the same installer a computer uses when one is missing,
# then linked into /usr/local/bin and run once with --version. Under /usr they are readable inside bubblewrap, where they only ever run (modules/engine/node-cli.ts), with the person's own sign-in
# filled in for the length of a turn. Bump the pins there, on purpose.
RUN node /opt/vyre/modules/engine/bake-engines.ts /usr/local/lib/vyre/engines /usr/local/bin

# the release's own version (docker-bake.hcl passes the tag): /healthz, the daemon's info and the user agent AI providers see (vyre/<version>) all read it
ARG VYRE_VERSION=0.0.0-dev
ENV VYRE_VERSION=${VYRE_VERSION} \
    CLAUDE_CODE_DISABLE_AUTOUPDATE=1 \
    DISABLE_AUTOUPDATER=1 \
    VYRE_DATA_DIR=/data \
    VYRE_ROLE=space \
    VYRE_HOST=0.0.0.0 \
    VYRE_PORT=8420 \
    VYRE_PROGRAM=vyre-server \
    VYRE_SHELL_TOOLS="git, curl, jq, ripgrep, zip, python3 with pip and venv, gcc and make"

USER node
VOLUME ["/data"]
EXPOSE 8420

# vyre-server doctor decides (images/vyred/healthcheck.mjs). The start period covers the first boot, which creates the Space.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 CMD ["node", "/opt/vyre/images/vyred/healthcheck.mjs"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/opt/vyre/host/src/daemon/main.ts"]
