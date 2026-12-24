#!/usr/bin/env bash
# The license checker cargo-deny, ready-made and pinned by its SHA-256: compiling it took 3 to 4 minutes in every release. For a Linux x64 runner.
# Usage: cargo-deny.sh <directory to keep it in>   prints the program's path; anything else than the pinned file fails.
set -euo pipefail
DIR="${1:?usage: cargo-deny.sh <directory>}"
VERSION=0.18.9
SHA256=491d04e4c05d7c92582e3d40ec94126c52472a546326a6d29473a5a4e73babd2
NAME="cargo-deny-$VERSION-x86_64-unknown-linux-musl"
mkdir -p "$DIR"
curl -fsSL --retry 3 --max-time 120 -o "$DIR/$NAME.tar.gz" "https://github.com/EmbarkStudios/cargo-deny/releases/download/$VERSION/$NAME.tar.gz" >&2
echo "$SHA256  $DIR/$NAME.tar.gz" | sha256sum -c - >&2
tar -xzf "$DIR/$NAME.tar.gz" -C "$DIR" --strip-components=1 "$NAME/cargo-deny"
echo "$DIR/cargo-deny"
