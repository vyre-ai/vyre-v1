#!/bin/sh
# Makes a bigger 1.0 fixture from the normal one, for timing the upgrade: unpacks it, starts 1.0 on it, adds many reply chains and records, stops, saves a second snapshot.
#   make-big.sh <1.0 checkout> <fixture snapshot> <work dir> <big snapshot> [chains] [records] [port]
set -u
V1=$1
SNAP=$2
WORK=$3
BIG=$4
CHAINS=${5:-1500}
RECORDS=${6:-5000}
PORT=${7:-8604}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
if [ -f "$WORK/server-$PORT.pid" ]; then kill "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null; sleep 2; fi
rm -rf "$WORK"
mkdir -p "$WORK"
tar -C "$WORK" -xzf "$SNAP" || exit 1
rm -f "$WORK"/data/*.db-shm "$WORK"/data/*.db-wal
sh "$HERE/start.sh" "$V1" "$WORK/data" "$PORT" "$WORK/server.log" || exit 1
# the sessions in WITNESS.json belong to the 1.0 server that made them: they are in the data, so they answer here too
(cd "$V1" && node "$REPO/test/upgrade-1-to-2/fill-scale.ts" "$WORK" "http://127.0.0.1:$PORT" "$CHAINS" "$RECORDS") || exit 1
# the questions again, asked of 1.0 now that the Space is bigger: the baseline the 2.0 answers are compared with (it only reads)
(cd "$V1" && node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-before.json") | tail -n 6
kill "$(cat "$WORK/server-$PORT.pid")"
i=0
while kill -0 "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null && [ $i -lt 90 ]; do sleep 1; i=$((i + 1)); done
tar -C "$WORK" -czf "$BIG" data OWNER.txt WITNESS.json FILL-REPORT.txt verify-before.json
ls -l "$BIG"
