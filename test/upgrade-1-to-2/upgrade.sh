#!/bin/sh
# Upgrades a copy of the 1.0 fixture to a 2.0 checkout by the normal start path, and proves nothing was lost.
#   upgrade.sh <2.0 checkout> <fixture snapshot> <work dir> [port]
# 1. unpack the snapshot into <work dir>/data (a copy; the snapshot is never touched)
# 2. census of the copy (the "before")
# 3. start the 2.0 server on it: the daemon runs the migrations at boot. The seconds to a healthy answer are printed.
# 4. verify.ts: the same sign-ins, the Vault, the files, the capabilities, against the running server
# 5. stop cleanly, census again (the "after"), compare.ts: every row there or moved where it should be
set -u
V2=$1
SNAP=$2
WORK=$3
PORT=${4:-8602}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
if [ -f "$WORK/server-$PORT.pid" ]; then kill "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null; sleep 2; fi
rm -rf "$WORK"
mkdir -p "$WORK"
tar -C "$WORK" -xzf "$SNAP" || exit 1
node "$REPO/test/upgrade-1-to-2/census.ts" "$WORK/data" "$WORK/census-before.json" || exit 1
rm -f "$WORK"/data/*.db-shm "$WORK"/data/*.db-wal 2> /dev/null
# CRASH_AT=copy|listening: first start the server, kill it hard (kill -9) the moment its log says the data was copied, or that it is listening (when the data steps are running), then go on with
# the normal start below: the upgrade must finish from where it was, from the first copy, with nothing lost
if [ -n "${CRASH_AT:-}" ]; then
  case "$CRASH_AT" in copy) WORD="copied to" ;; *) WORD="listening on" ;; esac
  (cd "$V2" && nohup node host/src/daemon/main.ts --role space --data-dir "$WORK/data" --space spc_migfixture --space-kind team --space-name Fixture --host 127.0.0.1 --port "$PORT" > "$WORK/server-crash.log" 2>&1 & echo $! > "$WORK/crash.pid")
  i=0
  while ! grep -q "$WORD" "$WORK/server-crash.log" && [ $i -lt 1200 ]; do sleep 0.02; i=$((i + 1)); done
  kill -9 "$(cat "$WORK/crash.pid")"
  sleep 2
  echo "killed hard when the log said: $WORD ($(grep -c . "$WORK/server-crash.log") log lines so far)"
fi
t0=$(date +%s.%N)
sh "$HERE/start.sh" "$V2" "$WORK/data" "$PORT" "$WORK/server.log" || exit 1
t1=$(date +%s.%N)
echo "boot to healthy, wall clock: $(echo "$t1 - $t0" | bc) s"
grep -E "copied to|migrat|upgrade" "$WORK/server.log" | head -20
# the data steps (chats under projects, reply chains) run in the background after the server answers
node "$REPO/test/upgrade-1-to-2/wait-upgrade.ts" "$WORK/data" 600
t1b=$(date +%s.%N)
echo "boot plus data steps, wall clock: $(echo "$t1b - $t0" | bc) s"
node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-after.json" "$WORK/verify-before.json"
vrc=$?
kill "$(cat "$WORK/server-$PORT.pid")"
i=0
while kill -0 "$(cat "$WORK/server-$PORT.pid")" 2> /dev/null && [ $i -lt 90 ]; do sleep 1; i=$((i + 1)); done
cp -r "$WORK/data" "$WORK/data-after-copy"
node "$REPO/test/upgrade-1-to-2/census.ts" "$WORK/data-after-copy" "$WORK/census-after.json" || exit 1
node "$REPO/test/upgrade-1-to-2/compare.ts" "$WORK/census-before.json" "$WORK/census-after.json"
crc=$?
echo "verify exit $vrc, compare exit $crc"
# a second start on the upgraded data: no migration is left to run, and the new writes are checked
t2=$(date +%s.%N)
sh "$HERE/start.sh" "$V2" "$WORK/data" "$PORT" "$WORK/server2.log" || exit 1
t3=$(date +%s.%N)
echo "second boot to healthy, wall clock: $(echo "$t3 - $t2" | bc) s"
VERIFY_MODE=write node "$REPO/test/upgrade-1-to-2/verify.ts" "$WORK" "http://127.0.0.1:$PORT" "$WORK/verify-writes.json"
kill "$(cat "$WORK/server-$PORT.pid")"
echo "done: sizes before $(du -sm "$WORK/data-after-copy" | cut -f1) MB"
