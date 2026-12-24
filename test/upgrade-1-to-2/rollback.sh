#!/bin/sh
# Goes back from an upgraded Space to 1.0 by the steps in RESTORE.txt, then proves 1.0 opens it: the same sign-ins, Vault, files and messages as before the upgrade.
#   rollback.sh <1.0 checkout> <work dir of an upgrade.sh run> [port]
set -u
V1=$1
WORK=$2
PORT=${3:-8603}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
DATA=$WORK/data
BK=$(ls -d "$DATA"/backups/pre-upgrade-format-1-to-2-* 2> /dev/null | grep -v '\.partial$' | head -n 1)
if [ -z "$BK" ]; then echo "FAIL: the upgrade left no copy in $DATA/backups"; exit 1; fi
echo "copy found: $(basename "$BK"), $(ls "$BK" | wc -l) files, $(du -sm "$BK" | cut -f1) MB"
# the steps of RESTORE.txt, done by hand
rm -f "$DATA"/*.db "$DATA"/*.db-wal "$DATA"/*.db-shm "$DATA/data-format"
for f in "$BK"/*; do
  case "$(basename "$f")" in RESTORE.txt) ;; *) cp "$f" "$DATA/" ;; esac
done
# the copy has been restored from: it goes, so no second copy of the data and its keys stays on the disk (RESTORE.txt says the same)
rm -rf "$BK"
t0=$(date +%s.%N)
sh "$HERE/start.sh" "$V1" "$DATA" "$PORT" "$WORK/server-rollback.log" || exit 1
t1=$(date +%s.%N)
echo "1.0 started on the restored copy in $(echo "$t1 - $t0" | bc) s"
VERIFY_MODE=rollback node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-rollback.json" "$WORK/verify-before.json"
vrc=$?
kill "$(cat "$WORK/server-$PORT.pid")"
i=0
while kill -0 "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done
rm -rf "$WORK/data-rollback-copy"
cp -r "$DATA" "$WORK/data-rollback-copy"
node "$REPO/test/upgrade-1-to-2/census.ts" "$WORK/data-rollback-copy" "$WORK/census-rollback.json" || exit 1
node "$REPO/test/upgrade-1-to-2/compare.ts" "$WORK/census-before.json" "$WORK/census-rollback.json"
echo "rollback: verify exit $vrc"
