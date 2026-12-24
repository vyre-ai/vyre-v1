#!/bin/sh
# Makes the 1.0 fixture Space from nothing: a 1.0.0 server on an empty data folder, claimed, filled through its own capabilities, stopped, and saved as a snapshot.
#   make-fixture.sh <1.0 checkout> <work dir> <snapshot file> [port]
# Everything stays on this box, outside the repository. The fill writes WITNESS.json (sign-ins and secret values, mode 600) beside the data, and the snapshot holds both.
set -u
V1=$1
WORK=$2
SNAP=$3
PORT=${4:-8601}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
if [ -f "$WORK/server-$PORT.pid" ]; then kill "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null; sleep 2; fi
rm -rf "$WORK"
mkdir -p "$WORK"
sh "$HERE/start.sh" "$V1" "$WORK/data" "$PORT" "$WORK/server.log" || exit 1
(cd "$V1" && node "$REPO/test/upgrade-1-to-2/claim.ts" "$WORK/data" "http://127.0.0.1:$PORT" --user owner --name "Fixture Owner") || exit 1
(cd "$V1" && FILL_VERBOSE=1 node "$REPO/test/upgrade-1-to-2/fill.ts" "$WORK" "http://127.0.0.1:$PORT" > "$WORK/fill.out" 2>&1)
tail -n 40 "$WORK/fill.out" | grep -E "^(Fill run|Calls)|^  - " | head -40
# the same questions the upgrade check will ask, answered by 1.0 itself: the baseline the 2.0 answers are compared with
(cd "$V1" && VERIFY_MODE=all node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-before.json") | tail -n 25
# a clean stop, so every write is in the database files and the write-ahead logs are folded in
kill "$(cat "$WORK/server-$PORT.pid")"
i=0
while kill -0 "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done
mkdir -p "$(dirname "$SNAP")"
tar -C "$WORK" -czf "$SNAP" data OWNER.txt WITNESS.json FILL-REPORT.txt verify-before.json
ls -l "$SNAP"
