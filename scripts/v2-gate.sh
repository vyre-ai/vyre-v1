#!/usr/bin/env bash
# The one gate for every Vyre 2.0 lane and the lead: typecheck (the three ratchets), the conformance suite (laws K1 to K10 and the kernel guards), the simulated month, and --affected v2.
# One line per stage with its seconds. Exit 1 if any stage failed. Run from a worktree: bash scripts/v2-gate.sh [base]   (base defaults to v2)
cd "$(dirname "$0")/.." || exit 1
BASE="${1:-v2}"
FAILED=0

stage() {
  local name="$1"; shift
  local t0=$SECONDS
  local out
  out="$("$@" 2>&1)"
  local rc=$?
  local s=$((SECONDS - t0))
  if [ $rc -eq 0 ]; then
    printf '%-12s ok    %4ss  %s\n' "$name" "$s" "$(printf '%s' "$out" | grep -E 'files,|typecheck errors' | tr '\n' ' ' | cut -c1-160)"
  else
    printf '%-12s FAIL  %4ss\n' "$name" "$s"
    printf '%s\n' "$out" | grep -E '^(FAIL|✖|tsc|error|[0-9]+ typecheck)' | head -8 | sed 's/^/    /'
    FAILED=1
  fi
}

# tsc comes from tools/gen/node_modules; a lane that has none borrows the first sibling worktree that does (a symlink, never committed)
ensure_tsc() {
  [ -x tools/gen/node_modules/.bin/tsc ] && return 0
  local d
  for d in /root/wt/*/tools/gen/node_modules; do
    [ -x "$d/.bin/tsc" ] && ln -sfn "$d" tools/gen/node_modules && return 0
  done
  return 1
}

typecheck() {
  ensure_tsc || { echo "tsc is not installed (run: bash tools/gen/check.sh)"; return 1; }
  node scripts/typecheck-ratchet.ts || return 1
  node scripts/typecheck-ratchet.ts --project tsconfig.typecheck.server.json --baseline scripts/typecheck-baseline.server.json || return 1
  node scripts/typecheck-ratchet.ts --project tsconfig.typecheck.v2.json --baseline scripts/typecheck-baseline.v2.json || return 1
}

conformance() {
  node scripts/test-run.mjs --no-cache --files kernel/conformance/*.test.ts kernel/tests/clock.test.ts scripts/kernel-guard.test.ts scripts/clock-reads.test.ts scripts/boundaries.test.ts
}
simulated() {
  node scripts/test-run.mjs --no-cache --files testkit/tests/sim.*.test.ts
}
standard() {
  [ -f scripts/v2-standard.mjs ] || { echo "standard: scripts/v2-standard.mjs is not on this branch yet, 0 files, skipped"; return 0; }
  node scripts/v2-standard.mjs --base "$BASE" --gate
}
affected() {
  node scripts/test-run.mjs --jobs 28 --affected "$BASE"
}

stage typecheck typecheck
stage conformance conformance
stage simulated simulated
stage standard standard
stage affected affected
exit $FAILED
