#!/bin/bash
# The second wall (ticket 732): Claude Code starts every shell command, hook and add-on server through this. What runs inside has no sign-in folder, cannot see the Claude Code process and holds none of
# its open files. It is installed read only in the server image. It fails closed: without a named folder or without a wall nothing runs.
dir="${CLAUDE_SECURESTORAGE_CONFIG_DIR:-}"
if [ -z "$dir" ] || [ ! -d "$dir" ] || [ "$#" -ne 1 ]; then
  echo "vyre: the command could not be walled off from the sign-in, so it did not run" >&2
  exit 125
fi
for f in /proc/self/fd/*; do
  n="${f##*/}"
  case "$n" in 0 | 1 | 2 | 255 | *[!0-9]*) continue ;; esac
  eval "exec $n>&-"
done
unset CLAUDE_SECURESTORAGE_CONFIG_DIR CLAUDE_CODE_SHELL_PREFIX
exec bwrap --dev-bind / / --unshare-user --unshare-pid --proc /proc --tmpfs "$dir" --die-with-parent -- bash -c "$1"
