#!/bin/sh
# The life of the copy made before an upgrade, on a real upgraded Space: it is listed in backup.list, an erase after the upgrade removes it at the next start, and a rollback without the restore makes the next upgrade copy afresh.
#   copy-life.sh <2.0 checkout> <1.0 checkout> <fixture snapshot> <work dir> [port]
set -u
V2=$1
V1=$2
SNAP=$3
WORK=$4
PORT=${5:-8670}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
D=$WORK/data
stop() { kill "$(cat "$WORK/server-$PORT.pid")"; i=0; while kill -0 "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done; }
copies() { ls -d "$D"/backups/pre-upgrade-format-* 2> /dev/null | grep -v partial | wc -l; }
rm -rf "$WORK"
mkdir -p "$WORK"
tar -C "$WORK" -xzf "$SNAP" || exit 1
rm -f "$D"/*.db-shm "$D"/*.db-wal
sh "$HERE/start.sh" "$V2" "$D" "$PORT" "$WORK/s1.log" > /dev/null || exit 1
node "$REPO/test/upgrade-1-to-2/wait-upgrade.ts" "$D" 120
echo "1. copies on disk after the upgrade: $(copies)"
node "$REPO/test/upgrade-1-to-2/copy-check.ts" "$WORK" "http://127.0.0.1:$PORT" list
stop
echo "2. restart with no erase: copies on disk $(copies) (30 days not passed, nobody erased)"
sh "$HERE/start.sh" "$V2" "$D" "$PORT" "$WORK/s2.log" > /dev/null || exit 1
sleep 3
echo "   still there: $(copies)"
echo "   copies on disk just before the erase: $(copies)"
node "$REPO/test/upgrade-1-to-2/copy-check.ts" "$WORK" "http://127.0.0.1:$PORT" erase
sleep 1
echo "3. one second after erase.apply, with no restart: copies on disk $(copies)"
node "$REPO/test/upgrade-1-to-2/copy-check.ts" "$WORK" "http://127.0.0.1:$PORT" list
stop
echo "4. rollback without the restore: 1.0 started on the upgraded folder, then 2.0 again"
sh "$HERE/start.sh" "$V1" "$D" "$PORT" "$WORK/s4.log" | tail -1
VERIFY_MODE=write node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-1.0-after-rollback.json" | tail -1
stop
echo "   format mark now: $(cat "$D/data-format")"
sh "$HERE/start.sh" "$V2" "$D" "$PORT" "$WORK/s5.log" | tail -1
grep -c "copied to" "$WORK/s5.log" | sed 's/^/   a new copy was announced: /'
echo "   copies on disk: $(copies)"
stop
