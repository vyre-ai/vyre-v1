#!/usr/bin/env bash
# One of a release's images, reusing the last published one when nothing in it changed. An agent image takes minutes to build (the two-platform ones about 12 together, arm64 under emulation) and changes
# rarely, so a release must not rebuild it. Each image is also published under a tag that names what went into it: src-<hash of its source files, its platforms and the date stamp>. When that tag is already in the
# registry its digest is the answer and nothing is built; otherwise the image is built, proven, pushed under the version and then the source tag, and its new digest is the answer.
#   bash scripts/release/release-image.sh <doc-converter|vyre-browser|agent-workspace|agent-computer> <version> <dryrun true|false>
# prints  image=<ref>@sha256:<digest>  (nothing in a practice run, which builds and proves for this platform only); GITHUB_OUTPUT gets the same line when set. A lookup that fails means "build", never "reuse".
# The date stamp is why an unchanged image is still rebuilt: its Debian packages only get security fixes then. Weekly for the two that run a browser on pages from anywhere, monthly for the others.
set -euo pipefail
name="${1:?image name}"
version="${2:?version}"
dry="${3:-false}"
repo="ghcr.io/vyre-ai/$name"
here="$(cd "$(dirname "$0")/../.." && pwd)"
both="linux/amd64,linux/arm64"
stamp="%Y-%m"
file=""
case "$name" in
  doc-converter)   context=images/doc-converter;   sources=(images/doc-converter);   platforms="$both" ;;
  agent-workspace) context=images/agent-workspace; sources=(images/agent-workspace); platforms="$both" ;;
  # the Space browser's build context is all of images/, so only what its Dockerfile copies is counted
  vyre-browser)    context=images; file=images/space-browser/Dockerfile; sources=(images/space-browser images/agent-computer/agentd images/agent-computer/vyre-chrome); platforms="$both"; stamp="%G-w%V" ;;
  agent-computer)  context=images/agent-computer;  sources=(images/agent-computer);  platforms=""; stamp="%G-w%V" ;;
  *) echo "release-image: no image is called $name" >&2; exit 2 ;;
esac

prove() {
  # IMAGE_PROOF=skip is for the script's own test, which has no image to prove
  if [ "${IMAGE_PROOF:-}" = skip ]; then return 0; fi
  case "$name" in
    doc-converter) bash "$here/scripts/release/doc-converter-proof.sh" "$1" ;;
    # tmux, git, node and python for an agent's terminal, and a user that is not root
    agent-workspace) docker run --rm --entrypoint sh "$1" -c 'tmux -V && git --version && node --version && python3 --version && test "$(id -u)" != 0' ;;
    # Vyre for Chrome is in the image
    *) (cd "$here" && node scripts/release/cli.ts image-has-chrome "$1") ;;
  esac
}

# what is in the image: every file and link with its mode and content, in one fixed order
inputs() {
  cd "$here"
  find "${sources[@]}" \( -type f -o -type l \) -printf '%m %p\n' | LC_ALL=C sort -k2
  find "${sources[@]}" \( -type f -o -type l \) -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
  echo "$platforms $(date -u +"$stamp")"
}
src="$(inputs | sha256sum | cut -c1-16)"
out() { if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "image=$1" >>"$GITHUB_OUTPUT"; fi; echo "image=$1"; }

if [ "$dry" != true ]; then
  # reuse: the digest the source tag already points at (an index digest where the image has two platforms, which each machine resolves to its own)
  if found="$(docker buildx imagetools inspect "$repo:src-$src" --format '{{json .Manifest}}' 2>/dev/null | jq -r '.digest // empty' 2>/dev/null)" && [[ "$found" == sha256:* ]]; then
    # the version tag follows it, so "<name>:<version>" still names what this release ships
    docker buildx imagetools create -t "$repo:$version" "$repo@$found" >/dev/null 2>&1 || true
    echo "$name: source $src unchanged, reusing $found (no build)" >&2
    out "$repo@$found"
    exit 0
  fi
fi

# GitHub's machine comes with about 14 GB free; these tools are not used by an image build. Only a run that builds spends the time.
if [ "${GITHUB_ACTIONS:-}" = true ]; then sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache/CodeQL; fi

# the build's own output goes to stderr: stdout carries only the answer
cd "$here"
img="$repo:$version"
docker build -t "$img" ${file:+-f "$file"} "$context" >&2
prove "$img" >&2
if [ "$dry" = true ]; then exit 0; fi
retry="$here/scripts/release/retry.sh"
if [ -n "$platforms" ]; then
  meta="$name-image.json"
  bash "$retry" 2 30 docker buildx build --platform "$platforms" ${file:+-f "$file"} -t "$img" -t "$repo:src-$src" --push --metadata-file "$meta" "$context" >&2
  digest="$(jq -r '."containerimage.digest"' "$meta")"
else
  bash "$retry" 3 20 docker push "$img" >&2
  digest="$(docker inspect --format '{{index .RepoDigests 0}}' "$img")"
  digest="${digest##*@}"
  docker tag "$img" "$repo:src-$src" >&2
  # without the source tag the next release only builds again
  bash "$retry" 3 20 docker push "$repo:src-$src" >&2 || echo "$name: the source tag was not published" >&2
fi
case "$digest" in sha256:*) ;; *) echo "no image digest for $name" >&2; exit 1 ;; esac
out "$repo@$digest"
