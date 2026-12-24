#!/bin/sh
# Runs the whole proof and keeps every output: the small fixture (upgrade, then rollback), the big one (upgrade, rollback), and the big one again with the server killed hard at two moments.
#   run-all.sh <2.0 checkout> <1.0 checkout> <fixture dir> <port base>
# Outputs go to <fixture dir>/results/*.txt. The fixtures are <fixture dir>/v1.0.0-fixture.tar.gz and v1.0.0-big-fixture.tar.gz (make-fixture.sh and make-big.sh).
set -u
V2=$1
V1=$2
FX=$3
P=${4:-8610}
HERE=$(cd "$(dirname "$0")" && pwd)
R=$FX/results
mkdir -p "$R"
run() { # name, snapshot, extra env words
  name=$1
  snap=$2
  shift 2
  env "$@" sh "$HERE/upgrade.sh" "$V2" "$snap" "$FX/run-$name" "$P" > "$R/$name-upgrade.txt" 2>&1
  P=$((P + 1))
  sh "$HERE/rollback.sh" "$V1" "$FX/run-$name" "$P" > "$R/$name-rollback.txt" 2>&1
  P=$((P + 1))
  echo "$name: $(grep -E '^COMPARE' "$R/$name-upgrade.txt" | head -1); rollback: $(grep -E '^COMPARE' "$R/$name-rollback.txt" | head -1)"
}
run small "$FX/v1.0.0-fixture.tar.gz" CRASH_AT=
run big "$FX/v1.0.0-big-fixture.tar.gz" CRASH_AT=
run big-crash-copy "$FX/v1.0.0-big-fixture.tar.gz" CRASH_AT=copy
run big-crash-listening "$FX/v1.0.0-big-fixture.tar.gz" CRASH_AT=listening
echo finished
