#!/bin/sh
# The whole license way once, on one machine, with a throwaway key. Nothing leaves the machine: the service, its https front and
# the Spaces are containers on a network with no way out. Needs docker, openssl, node, and the 1.0.0 fixture Space.
#   test/license-trial/run.sh <work dir> [1.0.0 fixture snapshot]
# Removes its own containers, networks and images at the end (KEEP=1 keeps them).
set -eu
WORK=$1
SNAP=${2:-/root/fixtures/migrate/v1.0.0-fixture.tar.gz}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
P=lictrial
NET=$P-net
FAR=$P-faraway
NAME=license.vyre-trial.test
[ -e "$WORK" ] && { echo "$WORK exists; give a new folder"; exit 2; }
mkdir -p "$WORK/tls" "$WORK/new/data" "$WORK/old" "$WORK/far/data"
chmod 700 "$WORK"

cleanup() {
  [ "${KEEP:-}" = 1 ] && return 0
  docker rm -f $P-svc $P-tls $P-new $P-old $P-far > /dev/null 2>&1 || true
  docker network rm $NET $FAR > /dev/null 2>&1 || true
  docker volume rm $P-db > /dev/null 2>&1 || true
  docker image rm $P-vyred $P-clocked $P-service > /dev/null 2>&1 || true
  # the container user owns what the Spaces wrote; the keys and sign-ins of the trial do not stay behind
  docker run --rm -v "$WORK:/w" node:24-slim sh -c 'rm -rf /w/*' > /dev/null 2>&1 || true
  rmdir "$WORK" 2> /dev/null || true
}
trap cleanup EXIT

echo "== 1. a throwaway key, and the https certificate of the trial"
(umask 077; node "$REPO/services/license/src/keygen.ts" > "$WORK/keys.env")
(umask 077; echo "LICENSE_ADMIN_TOKEN=$(openssl rand -hex 32)" > "$WORK/admin.env")
PUB=$(sed -n 's/^PUBLIC_KEY=//p' "$WORK/keys.env")
FP=$(sed -n 's/^PUBLIC_KEY_FINGERPRINT=//p' "$WORK/keys.env")
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Trial CA" -keyout "$WORK/tls/ca.key" -out "$WORK/tls/ca.pem" 2> /dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$NAME" -keyout "$WORK/tls/server.key" -out "$WORK/tls/server.csr" 2> /dev/null
printf 'subjectAltName=DNS:%s\n' "$NAME" > "$WORK/tls/ext"
openssl x509 -req -in "$WORK/tls/server.csr" -CA "$WORK/tls/ca.pem" -CAkey "$WORK/tls/ca.key" -CAcreateserial -days 30 -extfile "$WORK/tls/ext" -out "$WORK/tls/server.pem" 2> /dev/null

echo "== 2. the server image, stamped as the release job stamps it"
mkdir "$WORK/src"
git -C "$REPO" archive HEAD | tar -x -C "$WORK/src"
VYRE_LICENSE_PUBKEY=$PUB VYRE_LICENSE_URL=https://$NAME VYRE_LICENSE_PUBKEY_FINGERPRINT=$FP \
  node "$WORK/src/scripts/release/license-stamp.ts" --inputs > /dev/null
VYRE_LICENSE_PUBKEY=$PUB VYRE_LICENSE_URL=https://$NAME node "$WORK/src/scripts/release/license-stamp.ts" "$WORK/src/kernel/src/license/build.ts"
docker build -q -f "$WORK/src/images/vyred/Dockerfile" -t $P-vyred "$WORK/src" > /dev/null
docker run --rm --entrypoint cat $P-vyred /opt/vyre/kernel/src/license/build.ts > "$WORK/built-license.ts"
VYRE_LICENSE_PUBKEY_FINGERPRINT=$FP node "$REPO/scripts/release/license-stamp.ts" --check "$WORK/built-license.ts" && echo "  the built image holds the key and the address"
# a clock that can be moved forward, so renewal and cancelling do not take days
printf 'FROM %s\nUSER root\nRUN apt-get update && apt-get install -y --no-install-recommends faketime && rm -rf /var/lib/apt/lists/*\nUSER node\n' "$P-vyred" | docker build -q -t $P-clocked - > /dev/null
docker build -q -f "$REPO/services/license/Dockerfile" -t $P-service "$REPO" > /dev/null

echo "== 3. the service and its https front, on a network with no way out"
# an address range that is public by number, because a Space refuses to call a private one; the network is internal, so nothing is reached
docker network create --internal --subnet 11.99.99.0/24 $NET > /dev/null
docker network create --internal --subnet 11.99.98.0/24 $FAR > /dev/null
FAKE_LIB=$(docker run --rm --entrypoint sh $P-clocked -c 'find /usr/lib -name libfaketime.so.1 | head -1')
ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }
svc() { # days ahead
  docker rm -f $P-svc > /dev/null 2>&1 || true
  docker volume create $P-db > /dev/null
  # --user node: the clock library shares memory between processes, which fails across the entrypoint's change of user
  docker run -d --name $P-svc --user node --network $NET --network-alias svc --env-file "$WORK/keys.env" --env-file "$WORK/admin.env" \
    -e LD_PRELOAD=/faketime.so -e FAKETIME="+${1}d" -e FAKETIME_DONT_FAKE_MONOTONIC=1 -v "$WORK/faketime.so:/faketime.so:ro" -v $P-db:/data $P-service > /dev/null
  i=0
  until curl -fsS -m 2 "http://$(ip $P-svc):8787/healthz" > /dev/null 2>&1; do
    i=$((i + 1)); [ $i -gt 60 ] && { echo "the license service did not start"; docker logs --tail 30 $P-svc; exit 1; }
    sleep 1
  done
}
docker run --rm --entrypoint cat $P-clocked "$FAKE_LIB" > "$WORK/faketime.so"
svc 0
docker run -d --name $P-tls --network $NET --network-alias $NAME -v "$WORK/tls:/tls:ro" -v "$HERE/tls.mjs:/tls.mjs:ro" --user root --entrypoint node $P-vyred /tls.mjs > /dev/null

SVC() { echo "http://$(ip $P-svc):8787"; }
space() { # name, network, days ahead, space id, space name
  docker rm -f $P-$1 > /dev/null 2>&1 || true
  docker run -d --name $P-$1 --network $2 -v "$WORK/$1/data:/data" -v "$WORK/tls/ca.pem:/ca.pem:ro" -e NODE_EXTRA_CA_CERTS=/ca.pem \
    -e LD_PRELOAD="$FAKE_LIB" -e FAKETIME="+${3}d" -e FAKETIME_DONT_FAKE_MONOTONIC=1 \
    $P-clocked node /opt/vyre/host/src/daemon/main.ts --role space --data-dir /data --space "$4" --space-kind team --space-name "$5" --host 0.0.0.0 --port 8420 > /dev/null
  i=0
  until curl -fsS -m 2 "http://$(ip $P-$1):8420/healthz" > /dev/null 2>&1; do
    i=$((i + 1)); [ $i -gt 120 ] && { echo "$1 did not start"; docker logs --tail 30 $P-$1; exit 1; }
    sleep 1
  done
}
U() { echo "http://$(ip $P-$1):8420"; }
D() { c=$1; s=$2; shift 2; node "$HERE/drive.ts" "$c" "$WORK" "$s" "$(U "$s")" "$@"; }
admin() { node "$HERE/drive.ts" admin "$WORK" "$(SVC)" "$@"; }
field() { node -e 'console.log(JSON.parse(process.argv[1])[process.argv[2]])' "$1" "$2"; }
# the renewal job runs on its timer; wait until the Space's answer changes, five minutes at most
wait_for() { # space, pattern
  i=0
  while :; do
    out=$(D status "$1"); echo "$out" | grep -q "$2" && { echo "$out"; return 0; }
    i=$((i + 1)); [ $i -gt 60 ] && { echo "$out"; echo "  NOT SEEN: $2"; return 1; }
    sleep 5
  done
}
claim() { # space
  node "$REPO/test/upgrade-1-to-2/claim.ts" "$WORK/$1/data" "$(U "$1")" --user owner --name "Trial Owner" | sed 's/^/  /'
}
sudo_own() { docker run --rm -v "$WORK:/w" node:24-slim sh -c "chown -R $1 /w/$2/data"; }

echo "== 4. a new Space"
sudo_own 1000:1000 new
space new $NET 0 spc_trialnew "Trial New"
docker run --rm -v "$WORK:/w" node:24-slim sh -c "chmod -R a+rX /w/new/data/logs; chmod a+x /w/new/data"
claim new
D status new
D checklist new
D work new
ONE=$(admin /admin/issue '{"customer":"Trial New","seats":5,"features":["agents"]}')
D activate new WRONG-CODE-WRONG-CODE
D activate new "$(field "$ONE" code)"
D status new
D work new
D checklist new

echo "== 5. a Space upgraded from 1.0.0"
tar -C "$WORK/old" -xzf "$SNAP"
chmod -R u+w "$WORK/old"
sudo_own 1000:1000 old
space old $NET 0 spc_migfixture Fixture
D status old
D work old
TWO=$(admin /admin/issue '{"customer":"Trial Upgraded","seats":20}')
D activate old "$(field "$ONE" code)"
D activate old "$(field "$TWO" code)"
D status old
D work old

echo "== 6. renewal, two days later"
BEFORE=$(cat "$WORK/new/license-state")
svc 2
space new $NET 2 spc_trialnew "Trial New"
i=0
while :; do
  D status new > "$WORK/renew.txt"; [ "$(cat "$WORK/new/license-state")" != "$BEFORE" ] && break
  i=$((i + 1)); [ $i -gt 60 ] && { echo "  NOT SEEN: a renewed file"; break; }
  sleep 5
done
cat "$WORK/renew.txt"
echo "  license ends (ms) before: ${BEFORE#* }, after: $(cut -d' ' -f2 "$WORK/new/license-state")"

echo "== 7. we take the license back; two days later the Space hears it"
admin /admin/revoke "{\"id\":\"$(field "$ONE" id)\"}"; echo
svc 4
space new $NET 4 spc_trialnew "Trial New"
wait_for new 'state="lapsed"' || true
D work new

echo "== 8. a Space that cannot reach us gets its file by hand"
sudo_own 1000:1000 far
space far $FAR 0 spc_trialfar "Trial Far"
docker run --rm -v "$WORK:/w" node:24-slim sh -c "chmod -R a+rX /w/far/data/logs; chmod a+x /w/far/data"
claim far
svc 0
D status far
THREE=$(admin /admin/issue '{"customer":"Trial Offline","seats":3}')
D activate far "$(field "$THREE" code)"
admin /admin/file "{\"id\":\"$(field "$THREE" id)\",\"spaceKey\":\"$(cat "$WORK/far/space-key")\"}" > "$WORK/file.json"
node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).license)' "$WORK/file.json" > "$WORK/far.lic"
D install far far.lic
D status far
D work far

echo "== 9. what the service knows, and what it wrote to its log"
admin /admin/licenses; echo
docker logs $P-svc 2>&1 | tail -8 | sed 's/^/  /'
echo done
