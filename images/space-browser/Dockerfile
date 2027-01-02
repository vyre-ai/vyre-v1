# The Space browser (owner decision 6 Nov 2026, DESIGN-agent-workspaces.md): one container per Space host that holds a headless Chromium per agent profile and per person's Assistant profile, each in its own
# user-data-dir on the /data volume, so cookies and logins never cross. browserd is the one program (control socket for `ctl`, the live view and takeover, the idle stop). There is no Xvfb and no desktop:
# the live view is Chrome's own screencast over DevTools; ffmpeg only makes video of those pictures for a viewer far away (browserd/video.ts). It reuses agentd's DevTools driver (chrome.ts, cdp.ts, vault.ts, ws.ts) from the agent computer image.
#
# The build context is images/ (the two folders sit side by side so the imports resolve the same way in the repo and in the image):
#   docker build -f images/space-browser/Dockerfile -t vyre/space-browser:1 images
# Vyre for Chrome (apps/chrome) is baked in at /opt/vyre-chrome from images/agent-computer/vyre-chrome (scripts/release/computer.ts stageChrome copies it there first); without a manifest the browser runs without it.
FROM node:24-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates chromium ffmpeg fonts-liberation fonts-noto-color-emoji fonts-noto-core fonts-noto-cjk procps coreutils \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/* \
 && rm -f /usr/bin/su /bin/su /usr/bin/passwd /usr/bin/chsh /usr/bin/chfn /usr/bin/newgrp /usr/bin/gpasswd /usr/bin/mount /usr/bin/umount

# No setuid or setgid program is left; Chromium runs sandboxed through user namespaces, which the container's seccomp profile allows. It never starts with --no-sandbox.
RUN find / -xdev \( -perm -4000 -o -perm -2000 \) -type f -exec chmod a-s {} +

RUN groupadd --gid 10001 browser \
 && useradd --uid 10001 --gid 10001 --home-dir /home/browser --shell /usr/sbin/nologin --create-home browser \
 && mkdir -p /data /opt/images/agent-computer/agentd /opt/images/space-browser/browserd \
 && chown -R 10001:10001 /home/browser /data \
 && chmod 0700 /home/browser

COPY agent-computer/agentd/ /opt/images/agent-computer/agentd/
COPY space-browser/browserd/ /opt/images/space-browser/browserd/
RUN ln -s /opt/images/space-browser/browserd /opt/browserd
# the build fails when the bridge module is a link (a dangling one in the repository layout): the build context must hold a real copy (scripts/release stage-bridge)
RUN test -f /opt/images/space-browser/browserd/vendor/chrome-bridge.ts && ! test -L /opt/images/space-browser/browserd/vendor/chrome-bridge.ts || { echo "vendor/chrome-bridge.ts must be a regular file in the build context (stage-bridge)"; exit 1; }
COPY agent-computer/vyre-chrome/ /opt/vyre-chrome/
# An agent's browser never signs in to Google or syncs; Vyre for Chrome is pinned to the toolbar and its native messaging host `run.vyre.bridge` points at browserd (setup-extension.mjs works out the id from the
# manifest's key, as Chromium does). The vendor/ folder holds lib/chrome-bridge.ts: a link in the repository, a copy in the build context (scripts/release stage-bridge).
RUN node /opt/images/space-browser/browserd/setup-extension.mjs
RUN chmod 0755 /opt/images/space-browser/browserd/ctl /opt/images/space-browser/browserd/bridge-host && chmod -R a+rX /opt/images /opt/vyre-chrome

LABEL ai.vyre.image=space-browser

ENV HOME=/home/browser \
    NODE_ENV=production \
    VYRE_BROWSER_ROOT=/data \
    VYRE_STREAM_PORT=7002

USER 10001:10001
WORKDIR /home/browser
VOLUME /data
EXPOSE 7002
# Created with Init: true, so a process that dies is reaped by Docker's init.
CMD ["node", "/opt/browserd/main.ts"]
