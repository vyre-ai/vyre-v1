#!/bin/sh
# Gives /data to the `node` user, then runs the service as that user. A volume is mounted when the container starts and belongs
# to root, so this cannot be done when the image is built.
set -eu

# On Railway, a missing volume would mean a database that is thrown away at the next deploy. Refuse to start instead.
if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ] && [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "/data" ]; then
  echo "No Railway volume is mounted at /data, so the license database would be lost. Not starting." >&2
  exit 1
fi
case "${LICENSE_DB:-}" in
  /data/*) ;;
  *) echo "LICENSE_DB must be a file under /data." >&2; exit 1 ;;
esac

if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"
