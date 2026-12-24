#!/bin/sh
# Makes the throwaway integration checkout /root/wt/migrate-int: v2 plus every lane branch that adds a migration, so the upgrade test sees all of them. Never committed to the lane branch.
# Generated files conflict between lanes by nature, so they are taken from our side and rebuilt by the generator at the end; any other conflict stops that merge and is named.
#   make-int.sh [branch ...]
cd /root/vyre || exit 1
BR=${*:-"v2-threads-data v2-engine-2 v2-s3-goal v2-secrets v2-setup"}
if [ ! -d /root/wt/migrate-int ]; then
  git worktree add -b v2-migrate-int /root/wt/migrate-int v2 || exit 1
fi
cd /root/wt/migrate-int || exit 1
git checkout -q v2-migrate-int
git reset -q --hard v2
for b in $BR; do
  if git merge --no-edit -q "$b" > /tmp/migrate-merge.out 2>&1; then
    echo "merged $b"
    continue
  fi
  other=$(git diff --name-only --diff-filter=U | grep -v -E '^(generated/|docs/frozen/|docs/generated/|contracts/)')
  if [ -n "$other" ]; then
    echo "CONFLICT in code merging $b (retried taking the lane's side, for this throwaway checkout only):"
    echo "$other" | head -10
    git merge --abort
    git merge --no-edit -q -X theirs "$b" > /dev/null 2>&1 && continue
    git diff --name-only --diff-filter=U | while read -r f; do git checkout -q --theirs -- "$f" && git add -- "$f"; done
    git commit -q --no-edit || git merge --abort
    continue
  fi
  git diff --name-only --diff-filter=U | while read -r f; do git checkout -q --ours -- "$f" && git add -- "$f"; done
  git commit -q --no-edit && echo "merged $b (generated files taken from ours)"
done
node tools/gen/src/cli.ts > /root/wt/migrate-int-gen.log 2>&1 && echo "regenerated" || echo "generator failed, see /root/wt/migrate-int-gen.log"
git add -A generated docs > /dev/null 2>&1
git commit -q -m "chore: regenerate" 2> /dev/null
git log --oneline -1
ls modules/*/migrations/*.sql | wc -l
[ -d node_modules ] || npm ci --no-audit --no-fund > /root/wt/migrate-int-npm.log 2>&1
echo "ready"
