#!/bin/sh
# Before a tag: does the new version start on companies with a past, and go on with their chats? cut-beta.ts runs it, and red means no beta.
#   before-tag.sh <commit of the new version> <folder with the saved 1.0 companies> <folder for checkouts of the released versions>     (run it in a checkout with node_modules)
# Two pasts, each on the normal and on the largest saved company, side by side: a server that took every release, and one that went from 1.0 to the last good release only (chain.ts says why the middle matters).
# The released versions are checked out once and used again. They run with the packages of this checkout.
set -u
# releases that do not start on a company with a past. A server that tried one goes on from what it left, so they are tried here too, and may fail
BROKEN="v2.0.1-beta.6"
HEAD=$(git rev-parse "$1^{commit}") || exit 2
SAVED=$2
OLD=$3
HERE=$(cd "$(dirname "$0")" && pwd)
MODULES=$(cd node_modules && pwd -P) || exit 2
mkdir -p "$OLD"
at() { # name, commit: its checkout, made when it is not there
  if [ ! -e "$OLD/$1/node_modules" ]; then
    git worktree add --detach "$OLD/$1" "$2" > /dev/null 2>&1 || { echo "cannot check out $1" >&2; return 1; }
    ln -s "$MODULES" "$OLD/$1/node_modules"
  fi
  echo "$OLD/$1"
}
EVERY=""
LAST=""
for t in $(git tag --list 'v2.*' --sort=creatordate | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$'); do
  dir=$(at "$t" "$t") || exit 2
  case " $BROKEN " in
    *" $t "*) EVERY="$EVERY try:$dir" ;;
    *) EVERY="$EVERY $dir"; LAST=$dir ;;
  esac
done
[ -n "$LAST" ] || { echo "no released version found, so this would prove nothing"; exit 2; }
FIRST=$(at v1.0.0 v1.0.0) || exit 2
NEW=$(at "new-$HEAD" "$HEAD") || exit 2
OUT=$(mktemp -d)
for size in fixture 10x-fixture; do
  # shellcheck disable=SC2086 # the checkouts are words of their own
  (node "$HERE/chain.ts" "$SAVED/v1.0.0-$size.tar.gz" "$FIRST" $EVERY "$NEW" > "$OUT/$size-every-release" 2>&1; echo $? > "$OUT/$size-every-release.exit") &
  (node "$HERE/chain.ts" "$SAVED/v1.0.0-$size.tar.gz" "$FIRST" "$LAST" "$NEW" > "$OUT/$size-last-release-only" 2>&1; echo $? > "$OUT/$size-last-release-only.exit") &
done
wait
red=0
for f in "$OUT"/*.exit; do
  echo "== $(basename "$f" .exit)"
  cat "${f%.exit}"
  [ "$(cat "$f")" = 0 ] || red=1
done
rm -rf "$OUT"
rm "$NEW/node_modules" && git worktree remove --force "$NEW"
if [ $red = 0 ]; then echo "GREEN: the new version starts on companies with a past"; else echo "RED: do not tag this version"; fi
exit $red
