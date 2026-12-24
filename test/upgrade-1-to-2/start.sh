#!/bin/sh
# Starts a Vyre server from a checkout, on its own data folder, in the background, and waits until it answers.
#   start.sh <checkout> <data dir> <port> <log file> [space id]
# Prints the seconds from launch to the first healthy answer. Run it again on the same folder to see a restart.
set -u
WT=$1
DATA=$2
PORT=$3
LOG=$4
SPACE=${5:-spc_migfixture}
mkdir -p "$DATA"
cd "$WT" || exit 1
t0=$(date +%s.%N)
nohup node host/src/daemon/main.ts --role space --data-dir "$DATA" --space "$SPACE" --space-kind team --space-name Fixture --host 127.0.0.1 --port "$PORT" > "$LOG" 2>&1 &
echo $! > "$DATA/../server-$PORT.pid"
i=0
while [ $i -lt 600 ]; do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/healthz" > /dev/null 2>&1; then
    t1=$(date +%s.%N)
    echo "healthy after $(echo "$t1 - $t0" | bc) s on port $PORT, pid $(cat "$DATA/../server-$PORT.pid")"
    exit 0
  fi
  if ! kill -0 "$(cat "$DATA/../server-$PORT.pid")" 2> /dev/null; then echo "the server exited; see $LOG"; tail -5 "$LOG"; exit 1; fi
  i=$((i + 1))
  sleep 0.5
done
echo "no answer after 300 s; see $LOG"
exit 1
