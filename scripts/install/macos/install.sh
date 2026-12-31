#!/bin/sh
# install.sh (macOS): put Vyre Server on a Mac. This is what `curl -fsSL https://vyre.run/install-mac.sh | sh` runs. The same release, the same signed
# manifest check and the same folder layout as the Linux installer (scripts/install/linux/install.sh); what changes is the supervisor (a launchd agent
# instead of systemd units) and the machine checks (FileVault instead of LUKS, Docker Desktop or OrbStack instead of Docker Engine).
#
#   --dry-run          print every change, make none (read-only checks still run)
#   --yes              answer yes to every question
#   --channel C        stable (default), beta or nightly
#   --version V        install release V; the channel's manifest must name exactly that version
#   --domain NAME      serve this Space on your own domain (Caddy gets the certificate by ACME, ports 80 and 443 must reach this Mac)
#   --relay [URL]      serve through Vyre's relay instead (default https://relay.vyre.run); the Mac opens no public port
#   --data-dir DIR     where the Space's data lives (default $VYRE_DIR/data); must be on an encrypted volume (FileVault)
#   --allow-plain-disk install on a plain disk anyway; recorded, and doctor and the Console warn that the data is not encrypted at rest
#   --role compute     with --server ADDRESS and VYRE_JOIN=<code>: add this machine to your Space as a server (agent computers run here)
#   --uninstall        stop the server, remove the launchd agents and the vyre-server command; data and backups stay
#   --purge            with --uninstall: also delete the data and backups, after asking
#
# Environment: VYRE_DIR (default ~/.vyre/server), VYRE_UPDATE_URL (default: the signed release feed on GitHub, for the channel), VYRE_CODE (the one-time setup code the Vyre app makes
# when a server is added; it is written only to $VYRE_DIR/vyre.env at mode 0600 and is never printed or taken as an argument).
#
# Run it as your own account, not with sudo: Docker Desktop and the launchd agent belong to the person who is logged in. In order, stopping at the first
# thing that is wrong:
#   1. checks the Mac: macOS, curl/tar/shasum/jq, OpenSSL 3 (the system one is LibreSSL and cannot check Ed25519; `brew install openssl@3 jq`),
#      10 GB free, and that the data directory is on a FileVault (encrypted) volume. There is no switch around this.
#   2. checks Docker Desktop, OrbStack or Colima is installed and running, with Compose 2.24 or newer. It does not install them.
#   3. downloads the channel's signed manifest and checks its Ed25519 signature against the Vyre release key in this script, then downloads the release
#      tarball and checks its sha256 against the manifest. Nothing from an unchecked file is ever run or read.
#   4. unpacks the release to $VYRE_DIR/releases/<version>, writes vyre.env (0600), compose.env and a compose override that keeps the data under the data
#      directory, writes two launchd agents in ~/Library/LaunchAgents (the server at login, a daily update at 04:00), pulls the images by digest and starts it.
#   5. waits for `vyre-server doctor` to be green and says what to do next.
#
# Everything lives inside functions and main is called on the last line, so a piped script is read whole before anything runs.
# VYRE_SOURCE_ONLY=1 loads the functions and runs nothing (tests).

set -eu

DRY=0
YES=0
UNINSTALL=0
PURGE=0
CHANNEL=stable
WANT=""
DOMAIN=""
RELAY=""
DATA_DIR_ARG=""
ALLOW_PLAIN=0
ENC_KIND=""
NETWORK_CHANGED=0
ROLE=space
SERVER_ARG=""
JOIN_ARG=${VYRE_JOIN:-}
TMP=""
OSSL=""

DIR=${VYRE_DIR:-$HOME/.vyre/server}
UPDATE_URL=${VYRE_UPDATE_URL:-}   # empty until parse_args knows the channel
BIN_DIR=${VYRE_BIN_DIR:-$HOME/.local/bin}
AGENT_DIR=${VYRE_LAUNCHD_DIR:-$HOME/Library/LaunchAgents}
DEFAULT_RELAY=https://relay.vyre.run
MIN_FREE_MB=${VYRE_MIN_FREE_MB:-10240}
# The mark only our script writes into agents and the command, so we never replace or remove someone else's file.
MARK="Vyre Server, installed by install.sh"
LABEL_SERVER=ai.vyre.server
LABEL_UPDATE=ai.vyre.server-update
LABEL_WISH=ai.vyre.server-wish

say() { printf '%s\n' "$*"; }
die() { printf 'vyre: %s\n' "$1" >&2; exit "${2:-1}"; }
cleanup() { [ -z "$TMP" ] || rm -rf "$TMP"; return 0; }

# show CMD...: the command as one line, for "would run:".
show() {
  line=""
  for a in "$@"; do
    case "$a" in
      *[!A-Za-z0-9_@%+=:,./-]*|"") line="$line '$a'" ;;
      *) line="$line $a" ;;
    esac
  done
  printf '%s' "${line# }"
}

# run CMD...: a change. In --dry-run it is only printed.
run() {
  if [ "$DRY" = 1 ]; then say "would run: $(show "$@")"; else "$@"; fi
}

ask() {
  [ "$YES" = 1 ] && return 0
  if ! (: </dev/tty) 2>/dev/null; then return 1; fi
  printf '%s [y/N] ' "$1" >/dev/tty
  read -r answer </dev/tty || return 1
  case "$answer" in y|Y|yes|YES|Yes) return 0 ;; *) return 1 ;; esac
}

# ---- disk encryption (identical in vyre-server; the test compares the copies) -------------------------------------------------------
# BEGIN diskcheck
# disk_encrypted DIR: 0 when the volume that holds DIR is encrypted, 1 when it is not, 2 when it cannot be told.
# Linux: the mount that holds DIR (longest target in /proc/mounts) is ecryptfs, an encrypted ZFS dataset, or its block device stack has a
# dm-crypt layer (`lsblk -s` lists a "crypt" row). Anything else, including tmpfs and overlay, is not encrypted.
# macOS: `diskutil info` for the volume that holds DIR says FileVault: Yes (or Encrypted: Yes for an external volume).
disk_encrypted() {
  _d=$1
  _os=$(uname -s)
  [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -z "${VYRE_TEST_OS:-}" ] || _os=$VYRE_TEST_OS
  if [ "$_os" = Darwin ]; then
    _du=diskutil
    [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -z "${VYRE_TEST_DISKUTIL:-}" ] || _du=$VYRE_TEST_DISKUTIL
    _dev=$(df -P "$_d" 2>/dev/null | awk 'NR==2 {print $1}')
    [ -n "$_dev" ] || return 2
    _info=$("$_du" info "$_dev" 2>/dev/null || true)
    if printf '%s\n' "$_info" | grep -Eq '^ *(FileVault|Encrypted): +Yes'; then return 0; fi
    if printf '%s\n' "$_info" | grep -Eq '^ *(FileVault|Encrypted): +No'; then return 1; fi
    return 2
  fi
  _mounts=/proc/mounts
  _lsblk=lsblk
  if [ "${VYRE_TEST_MODE:-0}" = 1 ]; then _mounts=${VYRE_TEST_PROC_MOUNTS:-/proc/mounts}; [ -z "${VYRE_TEST_LSBLK:-}" ] || _lsblk=$VYRE_TEST_LSBLK; fi
  [ -r "$_mounts" ] || return 2
  _d=$(printf '%s' "$_d" | sed 's|/*$||'); [ -n "$_d" ] || _d=/
  _row=$(awk -v d="$_d" '
    { t = $2; gsub(/\\040/, " ", t) }
    (t == "/" || d == t || index(d, t "/") == 1) && length(t) >= best { best = length(t); line = $1 " " $3 }
    END { print line }' "$_mounts")
  [ -n "$_row" ] || return 2
  _src=${_row% *}
  _fs=${_row#* }
  case "$_fs" in
    ecryptfs) return 0 ;;
    zfs)
      _enc=$(zfs get -H -o value encryption "$_src" 2>/dev/null || true)
      case "$_enc" in ""|off|-) return 1 ;; *) return 0 ;; esac ;;
    tmpfs|overlay|ramfs|nfs|nfs4|cifs|9p|fuse*) return 1 ;;
  esac
  case "$_src" in /dev/*) ;; *) return 1 ;; esac
  _types=$("$_lsblk" -s -n -o TYPE "$_src" 2>/dev/null || true)
  [ -n "$_types" ] || return 2
  case "
$_types
" in *"
crypt
"*) return 0 ;; esac
  return 1
}
# END diskcheck
# ---- versions ----------------------------------------------------------------------------------------------------------------------
# BEGIN semver
# ver_cmp A B: prints -1, 0 or 1 (semver order: a prerelease sorts before its release; beta.10 is after beta.9). Returns 2 on a string that is not a version.
ver_cmp() {
  awk -v a="$1" -v b="$2" '
    function parse(v, o,   m, core, pre, n, i, parts) {
      if (v !~ /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/) return 0
      core = v; pre = ""
      if (index(v, "-")) { core = substr(v, 1, index(v, "-") - 1); pre = substr(v, index(v, "-") + 1) }
      split(core, parts, ".")
      o["maj"] = parts[1] + 0; o["min"] = parts[2] + 0; o["pat"] = parts[3] + 0; o["pre"] = pre
      return 1
    }
    function cmpnum(x, y) { return x < y ? -1 : (x > y ? 1 : 0) }
    function cmppre(p, q,   pp, qq, np, nq, i, x, y, isx, isy, c) {
      if (p == q) return 0
      if (p == "") return 1
      if (q == "") return -1
      np = split(p, pp, "."); nq = split(q, qq, ".")
      for (i = 1; i <= np && i <= nq; i++) {
        x = pp[i]; y = qq[i]; isx = (x ~ /^[0-9]+$/); isy = (y ~ /^[0-9]+$/)
        if (isx && isy) { c = cmpnum(x + 0, y + 0); if (c) return c }
        else if (isx) return -1
        else if (isy) return 1
        else if (x != y) return x < y ? -1 : 1
      }
      return cmpnum(np, nq)
    }
    BEGIN {
      if (!parse(a, A) || !parse(b, B)) exit 2
      c = cmpnum(A["maj"], B["maj"]); if (!c) c = cmpnum(A["min"], B["min"]); if (!c) c = cmpnum(A["pat"], B["pat"]); if (!c) c = cmppre(A["pre"], B["pre"])
      print c
    }'
}
# END semver
# The signed release feed of a channel, as scripts/release/feed.ts writes it: stable is the newest published release, beta and nightly are rolling releases with a fixed tag.
default_feed() {
  case "$1" in
    stable) printf 'https://github.com/vyre-ai/vyre-v1/releases/latest/download/' ;;
    *) printf 'https://github.com/vyre-ai/vyre-v1/releases/download/channel-%s/' "$1" ;;
  esac
}

usage() { sed -n "2,15p" "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || true; }

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --dry-run) DRY=1 ;;
      --yes|-y) YES=1 ;;
      --uninstall) UNINSTALL=1 ;;
      --purge) PURGE=1 ;;
      --channel) shift; [ $# -gt 0 ] || die "--channel needs a value"; CHANNEL=$1 ;;
      --version) shift; [ $# -gt 0 ] || die "--version needs a value"; WANT=$1 ;;
      --domain) shift; [ $# -gt 0 ] || die "--domain needs a value"; DOMAIN=$1 ;;
      --relay) if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then shift; RELAY=$1; else RELAY=$DEFAULT_RELAY; fi ;;
      --data-dir) shift; [ $# -gt 0 ] || die "--data-dir needs a value"; DATA_DIR_ARG=$1 ;;
      --allow-plain-disk) ALLOW_PLAIN=1 ;;
      --role) shift; [ $# -gt 0 ] || die "--role needs a value"; ROLE=$1 ;;
      --server) shift; [ $# -gt 0 ] || die "--server needs a value"; SERVER_ARG=$1 ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown option $1 (see --help)" 2 ;;
    esac
    shift
  done
  case "$CHANNEL" in stable|beta|nightly) ;; *) die "--channel is stable, beta or nightly" 2 ;; esac
  if [ -n "$DOMAIN" ] && [ -n "$RELAY" ]; then die "--domain and --relay are two ways to reach this server; choose one" 2; fi
  case "$DOMAIN" in ""|*[!A-Za-z0-9.-]*) [ -z "$DOMAIN" ] || die "--domain must be a host name like vyre.example.com" 2 ;; esac
  node_check_args
  # a machine that joins someone else's Space keeps its own small folder, apart from any server's
  if [ "$ROLE" = compute ] && [ -z "${VYRE_DIR:-}" ]; then DIR=$HOME/.vyre/node; fi
  DATA_DIR=${DATA_DIR_ARG:-${VYRE_DATA_DIR:-$DIR/data}}
  [ -n "$UPDATE_URL" ] || UPDATE_URL=$(default_feed "$CHANNEL")
  # These paths go into a property list and a compose file; a space or a markup character in them would break both.
  for p in "$DIR" "$DATA_DIR" "$BIN_DIR"; do
    case "$p" in *[!A-Za-z0-9_@%+=:,./~-]*) die "the path $p holds a space or a special character; choose a plain path (letters, digits, - _ . /)." 2 ;; esac
  done
}

# ---- the Mac ------------------------------------------------------------------------------------------------------------------------
is_user() {
  [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ "${VYRE_TEST_ROOT:-0}" != 1 ] && return 0
  [ "$(id -u)" != 0 ]
}

# find_openssl: sets OSSL to an OpenSSL 3 binary. macOS ships LibreSSL, which cannot verify a raw Ed25519 signature, so Homebrew's is looked for too.
find_openssl() {
  _more="/opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl /opt/homebrew/bin/openssl /usr/local/bin/openssl"
  [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ "${VYRE_TEST_OPENSSL_ONLY:-0}" != 1 ] || _more=""
  for c in ${VYRE_OPENSSL:-} openssl $_more; do
    command -v "$c" >/dev/null 2>&1 || continue
    v=$("$c" version 2>/dev/null | awk '{print $1 " " $2}')
    case "$v" in "OpenSSL 3."*|"OpenSSL 4."*|"OpenSSL 5."*) OSSL=$(command -v "$c"); return 0 ;; esac
  done
  return 1
}

need_tools() {
  missing=""
  for t in curl tar shasum jq awk; do command -v "$t" >/dev/null 2>&1 || missing="$missing $t"; done
  find_openssl || missing="$missing openssl@3"
  [ -n "$missing" ] || return 0
  say "Needs:$missing"
  die "Install them with Homebrew (brew install$missing), then run this installer again. Homebrew is at https://brew.sh."
}

check_space() {
  d=$1
  while [ ! -d "$d" ]; do d=$(dirname "$d"); done
  free_mb=$(df -Pm "$d" 2>/dev/null | awk 'NR==2 {print $4}')
  [ -n "$free_mb" ] || return 0
  [ "$free_mb" -ge "$MIN_FREE_MB" ] || die "$d has $free_mb MB free; Vyre Server needs at least $MIN_FREE_MB MB (images, the Space, backups)."
}

# What this installer remembered about the disk question on an earlier run (state/encryption: kind=plain|detected).
enc_file() { printf '%s/state/encryption' "$DIR"; }
enc_prior() { sed -n 's/^kind=//p' "$(enc_file)" 2>/dev/null | head -n 1; }

# The data directory must sit on an encrypted volume (FileVault), or the person must choose to go on without (recorded). Refuse, with the ways forward, when they have not.
check_encrypted() {
  d=$1
  probe=$d
  while [ ! -d "$probe" ]; do probe=$(dirname "$probe"); done
  disk_encrypted "$probe" && rc=0 || rc=$?
  case "$rc" in
    0) ENC_KIND=detected; say "  ok  the data directory $d is on an encrypted volume" ;;
    *)
      if [ "$ALLOW_PLAIN" = 1 ]; then
        ENC_KIND=plain
        say "  !!  the data directory $d is on a plain disk. You chose that: the Space's data is NOT encrypted at rest."
        say "      Anyone who gets a copy of this disk, a snapshot or a backup can read it. vyre-server doctor and the Console will keep saying so."
        return 0
      fi
      if [ "$(enc_prior)" = plain ]; then ENC_KIND=plain; say "  ok  $d: your earlier choice stands (plain disk); the data is not encrypted at rest"; return 0; fi
      printf 'vyre: the data directory %s is not on an encrypted volume%s.\n' "$d" "$([ "$rc" = 2 ] && printf ' that this installer can verify')" >&2
      cat >&2 <<EOT

Vyre keeps your Space's data, keys and backups here, so by default it will not install onto a plain disk.
Choose one of these, then run the installer again:

  1. Turn on FileVault: System Settings > Privacy & Security > FileVault > Turn On
     (or choose a folder on an encrypted volume with --data-dir)

  2. Install on the plain disk anyway:  --allow-plain-disk
     Vyre records your choice. vyre-server doctor and the Console then say, every time, that the data is not encrypted at rest.
EOT
      exit 3
      ;;
  esac
}

# ---- Docker -------------------------------------------------------------------------------------------------------------------------
compose_ok() {
  v=$(docker compose version --short 2>/dev/null | sed -n 's/^v\{0,1\}\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p')
  [ -n "$v" ] || return 1
  major=${v% *}
  minor=${v#* }
  [ "$major" -gt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -ge 24 ]; }
}

need_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    if [ "$DRY" = 1 ]; then say "Docker is not installed. A real run would stop here and ask you to install Docker Desktop or OrbStack."; return 0; fi
    say "Vyre Server runs in Docker. Install Docker Desktop (https://www.docker.com/products/docker-desktop/) or OrbStack (brew install --cask orbstack), open it once, then run this installer again."
    exit 1
  fi
  if [ "$DRY" = 1 ] && ! docker info >/dev/null 2>&1; then say "Docker is installed but not running; a real run would stop here."; return 0; fi
  docker info >/dev/null 2>&1 || die "Docker is installed but not running. Open Docker Desktop (or OrbStack), wait until it says it is running, then run this installer again."
  compose_ok || die "This Mac needs Docker Compose 2.24 or newer (found $(docker compose version --short 2>/dev/null || echo none)). Update Docker Desktop and run this installer again."
}

# BEGIN release
# The two Vyre public keys (Ed25519). Stable releases are signed in the `release` GitHub Environment, after a person says yes. Betas are signed in the `beta` one, with nobody to ask,
# so only a machine that chose beta takes that key. VYRE_RELEASE_KEY_PEM and VYRE_RELEASE_BETA_KEY_PEM (files) are for tests.
RELEASE_KEY_PEM='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAoh2/Z+k+ZXGNRVKYlkVeE6TLKWt3+HK3rxm6gbCU6Po=
-----END PUBLIC KEY-----'
RELEASE_BETA_KEY_PEM='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAqm2vGA1qATzw1JSVvGsuppAeoKBm5SroIZAc/A1l2jw=
-----END PUBLIC KEY-----'

# ---- the signed release -------------------------------------------------------------------------------------------------------------
release_key_file() {
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_RELEASE_KEY_PEM:-}" ]; then printf '%s' "$VYRE_RELEASE_KEY_PEM"; return 0; fi
  printf '%s\n' "$RELEASE_KEY_PEM" >"$TMP/release-key.pem"
  printf '%s' "$TMP/release-key.pem"
}

beta_key_file() {
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_RELEASE_BETA_KEY_PEM:-}" ]; then printf '%s' "$VYRE_RELEASE_BETA_KEY_PEM"; return 0; fi
  printf '%s\n' "$RELEASE_BETA_KEY_PEM" >"$TMP/release-beta-key.pem"
  printf '%s' "$TMP/release-beta-key.pem"
}

# signed_by KEY_FILE: is the signature in $TMP over the message in $TMP made with this key?
signed_by() { "${OSSL:-openssl}" pkeyutl -verify -pubin -inkey "$1" -rawin -in "$TMP/signed.msg" -sigfile "$TMP/sig.bin" >/dev/null 2>&1; }

# verify_manifest MANIFEST SIG_B64FILE: Ed25519 over "vyre-release-sums\n" followed by the exact manifest bytes. Sets SIGNED_BY to the key that fits (release or beta).
verify_manifest() {
  SIGNED_BY=
  tr -d ' \n\r' <"$2" | openssl base64 -d -A >"$TMP/sig.bin" 2>/dev/null || return 1
  [ "$(wc -c <"$TMP/sig.bin" | tr -d ' ')" = 64 ] || return 1
  { printf 'vyre-release-sums\n'; cat "$1"; } >"$TMP/signed.msg"
  if signed_by "$(release_key_file)"; then SIGNED_BY=release; return 0; fi
  [ "${CHANNEL:-stable}" = beta ] || return 1
  signed_by "$(beta_key_file)" || return 1
  SIGNED_BY=beta
}

# sha256_of FILE: the hex digest (sha256sum on Linux, shasum on macOS).
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi
}

fetch() { curl -fsSL --retry 3 --retry-delay 2 --max-time "${3:-120}" "$1" -o "$2"; }

# fetch_release: the channel's manifest and the release tarball, both checked. Sets REL_VERSION and REL_TARBALL (a checked file).
fetch_release() {
  base=${UPDATE_URL%/}
  say "  Fetching the $CHANNEL release manifest from $base/"
  fetch "$base/$CHANNEL.json" "$TMP/manifest.json" 30 || die "could not reach $base/$CHANNEL.json; check this machine's network and run the installer again."
  fetch "$base/$CHANNEL.json.sig" "$TMP/manifest.sig" 30 || die "could not fetch the manifest's signature; nothing was installed."
  verify_manifest "$TMP/manifest.json" "$TMP/manifest.sig" || die "the release signature does not match the Vyre release key in this installer; nothing was installed."
  say "  ok  the release signature verifies"
  # v 1, or v 2: a release that needs this newer updater. Every script of rc.25 and older reads only v 1 and stops right here, before any image pull or backup, saying "nothing was
  # installed": a release published with v 2 is never carried out by the old updater (whose backup on a Mac reads the live databases from macOS). Run the install line again to update.
  case "$(jq -r '.v // empty' "$TMP/manifest.json")" in 1|2) ;; *) die "the release manifest is not a version this installer reads; nothing was installed." ;; esac
  # a stable release is newer than every beta and rc, so the beta channel also takes a manifest signed for stable (never the other way round)
  mch=$(jq -r '.channel // empty' "$TMP/manifest.json")
  [ "$mch" = "$CHANNEL" ] || { [ "$CHANNEL" = beta ] && [ "$mch" = stable ]; } || die "the manifest is for another channel than $CHANNEL; nothing was installed."
  REL_VERSION=$(jq -r '.server.version // empty' "$TMP/manifest.json")
  url=$(jq -r '.server.tarball // empty' "$TMP/manifest.json")
  sum=$(jq -r '.server.sha256 // empty' "$TMP/manifest.json")
  ver_cmp "$REL_VERSION" "$REL_VERSION" >/dev/null 2>&1 || die "the manifest has no server version; nothing was installed."
  # the key decides, never the file's own word: a stable machine never runs a version called beta, and the beta key signs nothing but betas
  case "$CHANNEL:$REL_VERSION" in stable:*-beta*) die "$REL_VERSION is a beta, and this server follows stable; nothing was installed." ;; esac
  if [ "${SIGNED_BY:-}" = beta ]; then
    case "$REL_VERSION" in *-beta*) ;; *) die "$REL_VERSION is signed with the beta key, which signs betas only; nothing was installed." ;; esac
  fi
  case "$sum" in *[!0-9a-f]*|"") die "the manifest does not give the artifact's sha256; nothing was installed." ;; esac
  [ "${#sum}" = 64 ] || die "the manifest does not give the artifact's sha256; nothing was installed."
  if [ -n "$WANT" ] && [ "$WANT" != latest ] && [ "$WANT" != "$REL_VERSION" ]; then
    die "the $CHANNEL channel offers $REL_VERSION, not $WANT; nothing was installed."
  fi
  if [ -n "${WANT_SHA256:-}" ] && [ "$WANT_SHA256" != "$sum" ]; then
    die "the reviewed artifact changed on the $CHANNEL channel; check the release again before installing. Nothing was installed."
  fi
  case "$url" in http://*|https://*) ;; "") die "the manifest names no artifact; nothing was installed." ;; *) url="$base/$url" ;; esac
  say "  Downloading Vyre Server $REL_VERSION"
  fetch "$url" "$TMP/release.tgz" 900 || die "could not download $url; nothing was installed."
  got=$(sha256_of "$TMP/release.tgz")
  [ "$got" = "$sum" ] || die "A new version may just be coming out: try again in a few minutes. Nothing was installed, because the download does not match the signed release (wanted $sum, got $got)."
  say "  ok  the download matches the signed release"
  REL_TARBALL=$TMP/release.tgz
}

# unpack_release: into $DIR/releases/<version>, refusing any path that would leave it and any release without the files the server needs.
unpack_release() {
  rel=$DIR/releases/$REL_VERSION
  if [ -d "$rel" ] && [ -f "$rel/.complete" ]; then say "  Release $REL_VERSION is already unpacked"; return 0; fi
  if [ "$DRY" = 1 ]; then say "would unpack $REL_VERSION to $rel"; return 0; fi
  tar -tzf "$REL_TARBALL" | awk '{ if ($0 ~ /^\// || $0 ~ /(^|\/)\.\.(\/|$)/) bad = 1 } END { exit bad }' || die "the release holds a path outside its folder; nothing was installed."
  tar -tvzf "$REL_TARBALL" | awk '$1 ~ /^[lh]/ { bad = 1 } END { exit bad }' || die "the release holds a link; nothing was installed."
  rm -rf "$rel.part"
  mkdir -p "$rel.part"
  tar -xzf "$REL_TARBALL" -C "$rel.part" --strip-components=1 --no-same-owner
  for f in VERSION compose.server.yml Caddyfile images.lock bin/vyre-server units/vyre-server.service units/vyre-server-update.service units/vyre-server-update.timer; do
    [ -f "$rel.part/$f" ] || { rm -rf "$rel.part"; die "the release has no $f; nothing was installed."; }
  done
  [ "$(cat "$rel.part/VERSION")" = "$REL_VERSION" ] || { rm -rf "$rel.part"; die "the release's VERSION file does not match its manifest; nothing was installed."; }
  chmod 0755 "$rel.part/bin/vyre-server"
  : >"$rel.part/.complete"
  rm -rf "$rel"
  mv "$rel.part" "$rel"
}
# END release

# ---- configuration, agents, start --------------------------------------------------------------------------------------------------
# lock_get KEY: a value from the release's images.lock.
lock_get() { sed -n "s/^$1=\\(.*\\)\$/\\1/p" "$DIR/releases/$REL_VERSION/images.lock" 2>/dev/null | head -n 1; }

# space_id: the Space's id. An earlier install's compose.env wins, then VYRE_SPACE, else a new spc_ id. A re-run keeps it.
space_id() {
  _s=$(sed -n 's/^VYRE_SPACE=\(.*\)$/\1/p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  [ -n "$_s" ] || _s=${VYRE_SPACE:-}
  [ -n "$_s" ] || _s=spc_$("${OSSL:-openssl}" rand -hex 12)
  printf '%s' "$_s"
}

# BEGIN spacedb
# The Space's databases (the data folder's space/, SQLite in WAL mode) are open in vyred while it runs. A tool on this computer opens one only when the Docker engine runs on this
# computer's own kernel: then its locks and its shared-memory index are the ones the server uses. On a Mac, and with any engine in a virtual machine (Docker Desktop, OrbStack,
# Colima), the server runs on another kernel: a host sqlite3 or node that opens the file through the shared folder cannot see the server's locks, runs recovery and checkpoints
# against a file the server is writing, and damages it (12 Nov 2026, a Mac mini: logs.db and modules.db, during an update's backup). There every read, snapshot and check goes into
# the virtual machine: `docker exec` into the running vyred (the writer's own kernel), else `docker run` of the server's image (in the same VM, so the same kernel as the server). A copy the server never has
# open (a staged backup, an unpacked one) may still use host tools. This block is the same text in vyre-server and in both installers (a test compares them).
SPACEDB_SAME=""
spacedb_os() { if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_OS:-}" ]; then printf '%s' "$VYRE_TEST_OS"; else uname -s; fi; }
# engine_same_kernel: 0 when the Docker engine's containers run on this computer's own kernel. Decided by the kernel itself, not its version: the boot id
# (/proc/sys/kernel/random/boot_id, a new random value at each boot that no namespace changes) read here and read inside a container (the running vyred, else a one-shot
# container of the server image). Equal version strings prove nothing: a Linux host running Colima, Lima or Multipass on the same Ubuntu kernel package reports the same
# KernelVersion from a VM. A Mac is never the same kernel, nor is Docker Desktop. It fails safe: an engine that does not answer, a boot id that cannot be read on either side,
# or any other doubt means "not the same kernel" (the container path, or a plain failure), never host tools. VYRE_TEST_ENGINE ("<OperatingSystem>|<boot id>") stands in for
# Docker's two answers in test mode only.
spacedb_host_boot() {
  _sbf=/proc/sys/kernel/random/boot_id
  [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -z "${VYRE_TEST_BOOT_ID_FILE:-}" ] || _sbf=$VYRE_TEST_BOOT_ID_FILE
  head -n 1 "$_sbf" 2>/dev/null || true
}
# spacedb_engine_boot: "vyred|<boot id>" from the running vyred, or "oneshot|<boot id>" from a one-shot container when this engine runs no vyred of this install
spacedb_engine_boot() {
  if _sbc=$(spacedb_vyred); then printf 'vyred|'; docker exec "$_sbc" cat /proc/sys/kernel/random/boot_id 2>/dev/null | head -n 1; return 0; fi
  _sbi=$(sed -n 's/^VYRE_IMAGE=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  printf 'oneshot|'
  [ -z "$_sbi" ] || docker run --rm --network none --entrypoint cat "$_sbi" /proc/sys/kernel/random/boot_id 2>/dev/null | head -n 1
  return 0
}
engine_same_kernel() {
  if [ -z "$SPACEDB_SAME" ]; then
    SPACEDB_SAME=1
    if [ "$(spacedb_os)" != Darwin ]; then
      if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_ENGINE:-}" ]; then _sk=${VYRE_TEST_ENGINE%%|*}; _seb=vyred\|${VYRE_TEST_ENGINE#*|}
      else _sk=$(docker info --format '{{.OperatingSystem}}' 2>/dev/null | head -n 1) || _sk=""; _seb=""; [ -z "$_sk" ] || _seb=$(spacedb_engine_boot); fi
      _shb=$(spacedb_host_boot)
      case "$_sk" in ""|*"Docker Desktop"*) ;; *) [ -z "$_shb" ] || [ "$_shb" != "${_seb#*|}" ] || SPACEDB_SAME=0 ;; esac
      # the engine this shell talks to runs no vyred of this install: the server may be running under another Docker context (another kernel). The one-shot container speaks
      # for this engine only, so host tools are trusted only when no database in the Space has a -wal or -shm beside it (nothing has it open)
      if [ "$SPACEDB_SAME" = 0 ] && [ "${_seb%%|*}" = oneshot ] && [ -n "$(find "$DATA_DIR/space" \( -name '*-wal' -o -name '*-shm' \) 2>/dev/null | head -n 1)" ]; then SPACEDB_SAME=1; fi
    fi
  fi
  return "$SPACEDB_SAME"
}
# spacedb_live FILE: the file is under the Space folder the server has open.
spacedb_live() { case "$1" in "$DATA_DIR/space/"*) return 0 ;; esac; return 1; }
# spacedb_vyred: the running vyred container whose /data is this install's Space folder (a bind of it, or a local volume bound to it), or nothing.
spacedb_vyred() {
  for _sc in $(docker ps -q --filter "label=com.docker.compose.service=vyred" 2>/dev/null); do
    _sm=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Type}} {{.Name}} {{.Source}}{{end}}{{end}}' "$_sc" 2>/dev/null) || continue
    _st=${_sm%% *}; _sr=${_sm#* }; _sn=${_sr%% *}; _ss=${_sr#* }
    case "$_st" in
      bind) [ "$_ss" = "$DATA_DIR/space" ] || continue ;;
      volume) [ "$(docker volume inspect -f '{{index .Options "device"}}' "$_sn" 2>/dev/null)" = "$DATA_DIR/space" ] || continue ;;
      *) continue ;;
    esac
    [ "$(docker inspect -f '{{.State.Running}} {{.State.Restarting}}' "$_sc" 2>/dev/null)" = "true false" ] || continue
    printf '%s' "$_sc"; return 0
  done
  return 1
}
# The node programs (argv[1] is the database). The snapshot is VACUUM INTO a private file in the container's own /tmp, checked with integrity_check, then streamed to stdout: the host
# writes it where the backup wants it, under the host's own umask and owner, and no host folder is opened to the container for writing.
SPACEDB_SNAP_JS='const{DatabaseSync}=require("node:sqlite"),fs=require("node:fs"),os=require("node:os"),p=require("node:path");const w=fs.mkdtempSync(p.join(os.tmpdir(),"vyre-snap-")),t=p.join(w,"s.db");let c=0;try{const d=new DatabaseSync(process.argv[1],{readOnly:true});d.exec("PRAGMA busy_timeout=30000");d.prepare("VACUUM INTO ?").run(t);d.close();const o=new DatabaseSync(t,{readOnly:true});const r=o.prepare("PRAGMA integrity_check").get();o.close();if(r.integrity_check!=="ok")throw new Error("integrity_check: "+r.integrity_check);const f=fs.openSync(t,"r"),b=Buffer.alloc(1048576);let n;while((n=fs.readSync(f,b,0,b.length,null))>0){let k=0;while(k<n){try{k+=fs.writeSync(1,b,k,n-k)}catch(e){if(e.code!=="EAGAIN")throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}}}fs.closeSync(f)}catch(e){process.stderr.write(String(e&&e.message||e)+"\n");c=1}finally{fs.rmSync(w,{recursive:true,force:true})}process.exit(c)'
# the host's own node writes the copy itself (the same program as before this block; a host folder is its own to write)
SPACEDB_HOST_SNAP_JS='const{DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1]);d.exec("PRAGMA busy_timeout=30000");d.prepare("VACUUM INTO ?").run(process.argv[2]);d.close();const o=new DatabaseSync(process.argv[2]);const r=o.prepare("PRAGMA integrity_check").get();o.close();if(r.integrity_check!=="ok"){console.error("integrity_check: "+r.integrity_check);process.exit(1)}'
SPACEDB_CHECK_JS='const{DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});process.exit(d.prepare("PRAGMA integrity_check").get().integrity_check==="ok"?0:1)'
SPACEDB_QUERY_JS="try{const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});d.exec('PRAGMA busy_timeout='+process.argv[3]);console.log(d.prepare(process.argv[2]).get().n)}catch(e){process.exit(2)}"
# spacedb_node JS ARGS...: node in the virtual machine with /data = the Space folder: in the running vyred when there is one (SPACEDB_CID), else a one-shot container of the server's image.
spacedb_node() {
  if [ -n "$SPACEDB_CID" ]; then docker exec "$SPACEDB_CID" node --no-warnings -e "$@"
  else docker run --rm --network none --log-driver none --user 1000:1000 -v "$DATA_DIR/space:/data" --entrypoint node "$SPACEDB_IMG" --no-warnings -e "$@"; fi
}
# spacedb_vm KIND DB [ARG]: as space_db, inside the virtual machine. 3 when there is no safe reader (no Docker, no running vyred and no server image named).
spacedb_vm() {
  command -v docker >/dev/null 2>&1 || return 3
  docker info >/dev/null 2>&1 || return 3
  SPACEDB_CID=$(spacedb_vyred) || SPACEDB_CID=""
  SPACEDB_IMG=$(sed -n 's/^VYRE_IMAGE=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  [ -n "$SPACEDB_CID$SPACEDB_IMG" ] || return 3
  _sp=/data/${2#"$DATA_DIR/space/"}
  case "$1" in
    snapshot)
      rm -f "$3" "$3.part"
      # the container checked its own copy; what reached this computer is checked again here (a copy nobody has open, so host tools are safe on it): a stream cut short is a failure
      if spacedb_node "$SPACEDB_SNAP_JS" "$_sp" >"$3.part" && [ "$(head -c 15 "$3.part" 2>/dev/null)" = "SQLite format 3" ]; then
        mv -f "$3.part" "$3"
        spacedb_host check "$3" && return 0 || _sc=$?
        rm -f "$3"; [ "$_sc" = 3 ] && return 3; return 1
      fi
      rm -f "$3.part"; return 1 ;;
    check) spacedb_node "$SPACEDB_CHECK_JS" "$_sp" ;;
    query) spacedb_node "$SPACEDB_QUERY_JS" "$_sp" "$3" "${VYRE_TEST_SQLITE_TIMEOUT:-3000}" 2>/dev/null ;;
    *) return 1 ;;
  esac
}
# spacedb_host KIND DB [ARG]: the host's own tools, in order: sqlite3, node (22.5 or newer), else the server image with only that folder mounted.
spacedb_host() {
  _sd=$(dirname "$2"); _sb=$(basename "$2")
  _simg=$(sed -n 's/^VYRE_IMAGE=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  _snode=0
  if command -v node >/dev/null 2>&1 && node --no-warnings -e "require('node:sqlite')" >/dev/null 2>&1; then _snode=1; fi
  case "$1" in
    snapshot)
      rm -f "$3"
      if command -v sqlite3 >/dev/null 2>&1; then
        sqlite3 -cmd ".timeout 30000" "$2" "VACUUM INTO '$(printf '%s' "$3" | sed "s/'/''/g")'" >/dev/null && [ "$(sqlite3 "$3" 'PRAGMA integrity_check')" = ok ] && return 0
        rm -f "$3"
      fi
      if [ "$_snode" = 1 ]; then node --no-warnings -e "$SPACEDB_HOST_SNAP_JS" "$2" "$3" && return 0; rm -f "$3"; return 1; fi
      [ -n "$_simg" ] && command -v docker >/dev/null 2>&1 || return 3
      docker run --rm --network none --log-driver none --user 1000:1000 -v "$_sd:/in" --entrypoint node "$_simg" --no-warnings -e "$SPACEDB_SNAP_JS" "/in/$_sb" >"$3.part" && mv -f "$3.part" "$3" && return 0
      rm -f "$3.part"; return 1 ;;
    check)
      if command -v sqlite3 >/dev/null 2>&1; then [ "$(sqlite3 "$2" 'PRAGMA integrity_check' 2>/dev/null)" = ok ]; return; fi
      if [ "$_snode" = 1 ]; then node --no-warnings -e "$SPACEDB_CHECK_JS" "$2"; return; fi
      [ -n "$_simg" ] && command -v docker >/dev/null 2>&1 || return 3
      docker run --rm --network none --user 1000:1000 -v "$_sd:/in:ro" --entrypoint node "$_simg" --no-warnings -e "$SPACEDB_CHECK_JS" "/in/$_sb" ;;
    query)
      _sto=${VYRE_TEST_SQLITE_TIMEOUT:-3000}
      if command -v sqlite3 >/dev/null 2>&1; then sqlite3 -readonly -cmd ".timeout $_sto" "$2" "$3" 2>/dev/null; return; fi
      if [ "$_snode" = 1 ]; then node --no-warnings -e "$SPACEDB_QUERY_JS" "$2" "$3" "$_sto" 2>/dev/null; return; fi
      [ -n "$_simg" ] && command -v docker >/dev/null 2>&1 || return 3
      docker run --rm --network none --user 1000:1000 -v "$_sd:/in:ro" --entrypoint node "$_simg" --no-warnings -e "$SPACEDB_QUERY_JS" "/in/$_sb" "$3" "$_sto" 2>/dev/null ;;
    *) return 1 ;;
  esac
}
# space_db KIND DB [ARG]: the one way to open a database. KIND is snapshot (ARG = where the checked copy goes), check (integrity_check is ok) or query (ARG = SQL with one row and a
# column n; n is printed). 0 = done, 1 = it failed (a damaged or busy database), 3 = no safe reader on this computer. Every caller in these scripts goes through here.
space_db() {
  if spacedb_live "$2" && ! engine_same_kernel; then spacedb_vm "$@" && return 0 || return $?; fi
  spacedb_host "$@" && return 0 || return $?
}

# space_serves_domain: 0 = the Space serves its own domain (network_config mode own_domain, set at install or later in the Console); 1 = it does not (the query ran, the table is there,
# no row says so); 2 = cannot tell (no reader, a busy or missing database, any error or odd answer). Callers change the ports only on 0 or 1.
space_serves_domain() {
  [ -f "$DATA_DIR/space/modules.db" ] || return 2
  _so=$(space_db query "$DATA_DIR/space/modules.db" "SELECT count(*) AS n FROM network_config WHERE id = 1 AND mode = 'own_domain'") || return 2
  case "$_so" in 1) return 0 ;; 0) return 1 ;; *) return 2 ;; esac
}
# END spacedb

# access_words ADDRESS RELAY: how a server is reached, in a few plain words.
access_words() { if [ -n "$1" ]; then printf 'your own name, https://%s' "$1"; elif [ -n "$2" ]; then printf "Vyre's relay (%s)" "$2"; else printf 'no way set yet'; fi; }

write_config() {
  if [ "$DRY" = 1 ]; then say "would write $DIR/vyre.env (0600), $DIR/compose.env and $DIR/compose.override.yml, and create $DATA_DIR"; return 0; fi
  mkdir -p "$DIR" "$DATA_DIR/space" "$DATA_DIR/work" "$DATA_DIR/caddy" "$DATA_DIR/caddy-config" "$DIR/backups" "$DIR/state"
  chmod 0700 "$DATA_DIR" "$DIR/backups"
  # Docker Desktop and OrbStack share the folder with the container under the person's own account, so the folders keep this person as owner.
  # vyre.env keeps what the person set; a re-run never overwrites it.
  if [ ! -f "$DIR/vyre.env" ]; then
    ( umask 077; : >"$DIR/vyre.env" )
    chmod 0600 "$DIR/vyre.env"
    [ -z "${VYRE_CODE:-}" ] || printf 'VYRE_SETUP_CODE=%s\n' "$VYRE_CODE" >>"$DIR/vyre.env"
    # a server for a Personal Space (Settings, Computers, Add a server): VYRE_PEER_JOIN is the one-time code; the server joins through the relay, needs no address and holds a full copy
    if [ -n "${VYRE_PEER_JOIN:-}" ]; then printf 'VYRE_SPACE_KIND=personal\nVYRE_PEERS=1\nVYRE_PEER_KIND=server\nVYRE_PEER_JOIN=%s\n' "$VYRE_PEER_JOIN" >>"$DIR/vyre.env"; fi
  fi
  # How this server is reached: what the flags say, else what the earlier install had. Changing it on an existing install is said out loud and applied.
  old_addr=$(sed -n 's/^VYRE_ADDRESS=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  old_relay=$(sed -n 's/^VYRE_RELAY_URL=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  rev=$(sed -n 's/^VYRE_NETWORK_REV=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  old_bind=$(sed -n 's/^VYRE_BIND=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  if [ -z "$DOMAIN$RELAY" ]; then DOMAIN=$old_addr; RELAY=$old_relay; fi
  if [ -f "$DIR/compose.env" ] && { [ "$DOMAIN" != "$old_addr" ] || [ "$RELAY" != "$old_relay" ]; }; then
    NETWORK_CHANGED=1
    rev=$(date +%s)
    say "  Changing how this server is reached: from $(access_words "$old_addr" "$old_relay") to $(access_words "$DOMAIN" "$RELAY"). The Space's data is kept."
  fi
  # ports 80 and 443: open with a domain; closed (loopback only) for the relay. A re-run with no flags decides from what the Space serves; when that cannot be told, what was there stays.
  if [ -n "$DOMAIN" ]; then bind=open
  elif [ ! -f "$DIR/compose.env" ] || [ "$NETWORK_CHANGED" = 1 ]; then bind=closed
  else
    space_serves_domain && sd=0 || sd=$?
    case "$sd" in
      0) bind=open ;;
      1) bind=closed ;;
      *) if [ -n "$old_bind" ]; then bind=closed; else bind=open; fi
         say "  Could not tell whether this server serves its own domain, so ports 80 and 443 were left exactly as they were." ;;
    esac
  fi
  # compose.env: what the compose file reads. Rewritten each install from the release and the choices made here.
  {
    printf 'VYRE_IMAGE=%s\n' "$(lock_get VYRE_IMAGE)"
    printf 'VYRE_PORT=8420\n'
    printf 'VYRE_SPACE=%s\n' "$(space_id)"
    [ -z "$DOMAIN" ] || printf 'VYRE_ADDRESS=%s\n' "$DOMAIN"
    [ -z "$RELAY" ] || printf 'VYRE_RELAY_URL=%s\n' "$RELAY"
    [ -z "$rev" ] || printf 'VYRE_NETWORK_REV=%s\n' "$rev"
    [ "$bind" != closed ] || printf 'VYRE_BIND=127.0.0.1\n'
    kind=${ENC_KIND:-$(enc_prior)}
    if [ -n "$kind" ]; then printf 'VYRE_DISK_ENCRYPTION=%s\nVYRE_DISK_ENCRYPTION_SINCE=%s\n' "$kind" "$(sed -n 's/^since=//p' "$(enc_file)" 2>/dev/null | head -n 1 | grep . || date -u +%Y-%m-%d)"; fi
  } >"$DIR/compose.env.new"
  mv "$DIR/compose.env.new" "$DIR/compose.env"
  if [ -n "${ENC_KIND:-}" ] && [ "$ENC_KIND" != "$(enc_prior)" ]; then
    [ -z "$(enc_prior)" ] || say "  The recorded disk choice changed: from $(enc_prior) to $ENC_KIND."
    printf 'kind=%s\nsince=%s\ndata_dir=%s\n' "$ENC_KIND" "$(date -u +%Y-%m-%d)" "$DATA_DIR" >"$(enc_file)"
  fi
  printf '%s\n' "$CHANNEL" >"$DIR/channel"
  printf '%s\n' "${UPDATE_URL%/}/" >"$DIR/update-url"
  cat >"$DIR/compose.override.yml" <<EOT
# $MARK. The data lives under $DATA_DIR, on the encrypted volume the installer checked.
volumes:
  vyre-data:
    driver: local
    driver_opts: { type: none, o: bind, device: $DATA_DIR/space }
  vyre-work:
    driver: local
    driver_opts: { type: none, o: bind, device: $DATA_DIR/work }
  caddy-data:
    driver: local
    driver_opts: { type: none, o: bind, device: $DATA_DIR/caddy }
  caddy-config:
    driver: local
    driver_opts: { type: none, o: bind, device: $DATA_DIR/caddy-config }
EOT
  printf '%s\n' "$DATA_DIR" >"$DIR/data-dir"
}

link_current() {
  [ "$DRY" = 1 ] && { say "would point $DIR/current at releases/$REL_VERSION"; return 0; }
  if [ -L "$DIR/current" ]; then
    prev=$(readlink "$DIR/current")
    [ "$prev" = "releases/$REL_VERSION" ] || printf '%s\n' "$prev" >"$DIR/previous"
  fi
  ln -sfn "releases/$REL_VERSION" "$DIR/current.new"
  mv -Tf "$DIR/current.new" "$DIR/current" 2>/dev/null || { rm -f "$DIR/current"; mv "$DIR/current.new" "$DIR/current"; }
  ln -sfn "$DIR/vyre.env" "$DIR/releases/$REL_VERSION/vyre.env"
  install -d "$BIN_DIR"
  # The command is a small wrapper that runs the current release's own script, so an update changes it too. It names this install's folder and
  # Docker's usual places, because a launchd agent starts with almost no PATH.
  # It also names the Docker this server was installed on. A Mac can hold several (Docker Desktop next to OrbStack, two Colima machines), and the one `docker` talks to by default can be
  # switched at any time by the person or another tool: the server's containers and data volumes are in one of them, so every later start, update and health check must go to that one.
  # A context named when the installer ran (DOCKER_CONTEXT) wins; otherwise the context in use right now is recorded. `default` is left out: it follows DOCKER_HOST and the socket as before.
  ctx=${DOCKER_CONTEXT:-$(docker context show 2>/dev/null || true)}
  case "$ctx" in *[!A-Za-z0-9_.-]*) ctx="" ;; esac
  ctx_lines=""
  if [ -n "$ctx" ] && [ "$ctx" != default ]; then ctx_lines="DOCKER_CONTEXT=\"$ctx\"
export DOCKER_CONTEXT"; fi
  cat >"$BIN_DIR/vyre-server.new" <<EOT
#!/bin/sh
# $MARK
VYRE_DIR="$DIR"
export VYRE_DIR
PATH="\$PATH:/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:\$HOME/.orbstack/bin"
export PATH
$ctx_lines
exec "$DIR/current/bin/vyre-server" "\$@"
EOT
  chmod 0755 "$BIN_DIR/vyre-server.new"
  mv "$BIN_DIR/vyre-server.new" "$BIN_DIR/vyre-server"
  printf 'VYRE_DIR=%s\n' "$DIR" >"$DIR/state/install.env"
}

# plist LABEL ARG... : one launchd property list on stdout. The server agent runs `start` at login and again every 30 s until it succeeds (Docker may
# still be opening); the update agent is a calendar job.
plist() {
  _label=$1; shift
  _cmd=$1; shift
  cat <<EOT
<?xml version="1.0" encoding="UTF-8"?>
<!-- $MARK -->
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$_label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BIN_DIR/vyre-server</string>
    <string>$_cmd</string>
EOT
  for a in "$@"; do printf '    <string>%s</string>\n' "$a"; done
  printf '  </array>\n'
  if [ "$_label" = "$LABEL_SERVER" ]; then
    cat <<EOT
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
EOT
  else
    cat <<EOT
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>0</integer></dict>
  <key>Nice</key><integer>10</integer>
EOT
  fi
  cat <<EOT
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>StandardOutPath</key><string>$DIR/state/$_label.log</string>
  <key>StandardErrorPath</key><string>$DIR/state/$_label.log</string>
</dict>
</plist>
EOT
}

# launchd_domain: the login session the agents live in.
launchd_domain() { printf 'gui/%s' "$(id -u)"; }

# update_job_safe: the daily update may run here only when the release `current` points at carries an updater that reads the Space's databases inside Docker's machine
# (the spacedb block). An older one (rc.25 and before) backs them up with the Mac's own sqlite3 while the server writes them from the VM, which damaged a Mac's databases on
# 12 Nov 2026. link_current runs before write_agents, so on a re-run over an old install `current` is already this release when this is asked.
update_job_safe() { grep -q '^# BEGIN spacedb' "$DIR/current/bin/vyre-server" 2>/dev/null; }

write_agents() {
  if [ "$DRY" = 1 ]; then say "would write $AGENT_DIR/$LABEL_SERVER.plist and $LABEL_UPDATE.plist and load them with launchctl"; return 0; fi
  load_update=1
  if ! update_job_safe; then
    load_update=0
    say "  The daily update is not turned on: the release in $DIR/current has an updater that would back up the live databases from macOS. Run this installer again with a current release."
  fi
  install -d "$AGENT_DIR"
  plist "$LABEL_SERVER" start >"$AGENT_DIR/$LABEL_SERVER.plist.new"
  plist "$LABEL_UPDATE" update --yes >"$AGENT_DIR/$LABEL_UPDATE.plist.new"
  for l in "$LABEL_SERVER" "$LABEL_UPDATE"; do
    chmod 0644 "$AGENT_DIR/$l.plist.new"
    mv "$AGENT_DIR/$l.plist.new" "$AGENT_DIR/$l.plist"
  done
  if command -v launchctl >/dev/null 2>&1 && [ "${VYRE_TEST_MODE:-0}" != 1 ]; then
    for l in "$LABEL_SERVER" "$LABEL_UPDATE"; do
      launchctl bootout "$(launchd_domain)/$l" >/dev/null 2>&1 || true
      launchctl enable "$(launchd_domain)/$l" >/dev/null 2>&1 || true
    done
    # Only the update agent is loaded now; the server is started by start_stack, and the agent takes over at the next login.
    if [ "$load_update" = 1 ]; then launchctl bootstrap "$(launchd_domain)" "$AGENT_DIR/$LABEL_UPDATE.plist" >/dev/null 2>&1 || true
    else launchctl disable "$(launchd_domain)/$LABEL_UPDATE" >/dev/null 2>&1 || true; fi
  fi
}

pull_images() {
  for k in VYRE_IMAGE VYRE_AGENT_IMAGE VYRE_BROWSER_IMAGE VYRE_WORKSPACE_IMAGE VYRE_SANDBOX_IMAGE; do
    ref=$(lock_get "$k")
    [ -n "$ref" ] || continue
    case "$ref" in *@sha256:*) ;; *) die "the release names $k without a digest ($ref); nothing was started." ;; esac
    if [ "$DRY" = 1 ]; then say "would run: docker pull $ref"; continue; fi
    say "  Pulling $ref"
    # The old per-agent desktop image is built for Intel only and nothing new uses it: agents have a workspace and the Space browser. A computer it cannot be pulled on (Apple silicon:
    # "no matching manifest for linux/arm64") goes on without it; a server that still has an old desktop already holds its image. Before this, that one pull stopped every install on such a Mac.
    if [ "$k" = VYRE_AGENT_IMAGE ]; then docker pull -q "$ref" >/dev/null 2>&1 || say "  (skipped: the old agent desktop image is not available for this computer, and nothing new needs it)"; continue; fi
    docker pull -q "$ref" >/dev/null || die "could not pull $ref; check this Mac's network (and the registry) and run the installer again."
  done
}

start_stack() {
  if [ "$DRY" = 1 ]; then say "would start the server: vyre-server start (docker compose up -d), then load the $LABEL_SERVER agent"; return 0; fi
  "$DIR/current/bin/vyre-server" start || die "the server did not start; read: vyre-server logs"
  if command -v launchctl >/dev/null 2>&1 && [ "${VYRE_TEST_MODE:-0}" != 1 ]; then
    launchctl bootstrap "$(launchd_domain)" "$AGENT_DIR/$LABEL_SERVER.plist" >/dev/null 2>&1 || true
  fi
}

wait_green() {
  [ "$DRY" = 1 ] && return 0
  say "  Waiting for the server to be healthy (up to ${VYRE_UP_WAIT:-180} s)"
  n=0
  while [ "$n" -lt "${VYRE_UP_WAIT:-180}" ]; do
    if "$DIR/current/bin/vyre-server" doctor --quiet >/dev/null 2>&1; then say "  ok  vyre-server doctor is green"; return 0; fi
    n=$((n + 3))
    sleep 3
  done
  "$DIR/current/bin/vyre-server" doctor || true
  die "the server did not become healthy. Read: vyre-server logs"
}

finish() {
  say ""
  if [ "$DRY" = 1 ]; then
    say "That is the whole plan. Nothing on this Mac changed. Run it again without --dry-run when you are ready."
  else
    say "Vyre Server $REL_VERSION is running."
    if [ -n "$DOMAIN" ]; then say "Your Space will answer at https://$DOMAIN once its certificate is issued (ports 80 and 443 must reach this Mac)."
    elif [ -n "$RELAY" ]; then
      say "It connects outward to $RELAY. No port is open to the internet on this Mac."
      if grep -q '^VYRE_SETUP_CODE=' "$DIR/vyre.env" 2>/dev/null; then say "This server was installed with a one-time code from the Vyre app. Go back to the app: it finds this server and finishes the setup."
      else
        say "A server reached through the relay has no web address that a browser can open. The relay finds it only for the Vyre app that made its install line."
        say "  - With the Vyre app: choose Create a Space, then Team Space, then add a server, and run the install line it shows (it carries a one-time code)."
        say "  - With only a browser: install with your own name instead: --domain vyre.example.com (docs/getting-started.md)."
      fi
    else say "Choose how people reach it: run the installer again with --domain NAME or --relay."
    fi
    case ":$PATH:" in *":$BIN_DIR:"*) ;; *) say "Add $BIN_DIR to your PATH to use the vyre-server command (for example: echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.zshrc)." ;; esac
    say "The server starts when you log in, and Docker has to be open. A Mac that goes to sleep stops serving: in System Settings > Battery (or Energy), keep it awake when plugged in."
    # the link itself is a credential and stays out of this output (it can end up in a provisioning log): the owner asks for it
    if [ -f "$DATA_DIR/space/logs/claim-link.txt" ]; then say "To claim this Space as its owner, run: vyre-server claim-link and open the link it prints (once, within 24 hours)."; fi
    [ "${ENC_KIND:-$(enc_prior)}" != plain ] || say "Reminder: the data is NOT encrypted at rest (you chose --allow-plain-disk). vyre-server doctor says so until that changes."
    say "Check it any time with: vyre-server doctor"
  fi
  say ""
}

# The Space browser's container, its profiles volume (every agent's sign-ins) and its network are made by the daemon, not by compose, so compose's down and its project label never name them. One
# container and one volume serve every Space on this Docker engine (profiles kept apart by agent and by Space), so a purge of THIS install removes only THIS Space's profiles: browserd closes their
# browsers cleanly and deletes their folders (purge_space, by the Space id each profile's folder records). The container, the volume and the network go only when nothing else is on the volume and
# no other install's server is on this engine; otherwise they stay and the purge says so. A purge that left this Space's sign-ins on disk would not be a purge; one that took another Space's would be
# worse. (Fifth look, 12 Nov.)
SBROWSER=vyre-sbrowser
[ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -z "${VYRE_TEST_SBROWSER:-}" ] || SBROWSER=$VYRE_TEST_SBROWSER
# space_id_of: this install's Space id, from its own event log (through space_db, the one way to open a database), or nothing
space_id_of() {
  _sid=$(DATA_DIR=$(cat "$DIR/data-dir" 2>/dev/null || printf '%s' "$DATA_DIR"); export DATA_DIR; space_db query "$DATA_DIR/space/events.db" "SELECT value AS n FROM log_meta WHERE key = 'space'" 2>/dev/null) || _sid=""
  case "$_sid" in *[!A-Za-z0-9_-]*|"") return 1 ;; esac
  printf '%s' "$_sid"
}
# other_installs: 0 when another install's server is on this engine (its compose service vyred; this install's was removed by compose down before this runs)
other_installs() {
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_OTHER_INSTALLS:-}" ]; then [ "$VYRE_TEST_OTHER_INSTALLS" = 1 ]; return; fi
  [ -n "$(docker ps -aq --filter "label=com.docker.compose.service=vyred" 2>/dev/null)" ]
}
# browser_remove_all: the container, every volume it mounts, the usual volume and the Space browser's networks
browser_remove_all() {
  vols=$(docker inspect -f '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}' "$SBROWSER" 2>/dev/null || true)
  docker rm -f "$SBROWSER" >/dev/null 2>&1 || true
  for v in $vols "$SBROWSER-data"; do docker volume rm -f "$v" >/dev/null 2>&1 || true; done
  [ "$SBROWSER" != vyre-sbrowser ] || for n in $(docker network ls -q --filter "label=vyre.sbrowser=1" 2>/dev/null); do docker network rm "$n" >/dev/null 2>&1 || true; done
  [ "$SBROWSER" = vyre-sbrowser ] || docker network rm "${SBROWSER}net" >/dev/null 2>&1 || true
}
# purge_browser [SPACE_ID]: as above. The Space id is read from this install's data when not given.
purge_browser() {
  command -v docker >/dev/null 2>&1 || return 0
  sid=${1:-}; [ -n "$sid" ] || sid=$(space_id_of) || sid=""
  # this Space's own browser container, volume and network (rc.44: `vyre-sbrowser-<space id>`) hold this Space's profiles only, so a purge removes all three; the old shared ones below are handled as before
  if [ -n "$sid" ] && [ "$SBROWSER" = vyre-sbrowser ]; then
    docker rm -f "vyre-sbrowser-$sid" >/dev/null 2>&1 || true
    docker volume rm -f "vyre-sbrowser-$sid-data" >/dev/null 2>&1 || true
    docker network rm "vyre-sbrowser-${sid}net" >/dev/null 2>&1 || true
    for c in $(docker ps -aq --filter "label=vyre.sbrowser-migrate=$sid" 2>/dev/null); do docker rm -f "$c" >/dev/null 2>&1 || true; done
  fi
  if ! docker inspect "$SBROWSER" >/dev/null 2>&1; then
    # no container: its volume holds profiles nobody can sort by Space now; it goes only when no other install is here
    if other_installs; then say "  The Space browser's volume stays: another Space's server is on this Docker engine and may keep its agents' sign-ins there."
    else docker volume rm -f "$SBROWSER-data" >/dev/null 2>&1 || true; fi
    return 0
  fi
  was=$(docker inspect -f '{{.State.Running}}' "$SBROWSER" 2>/dev/null || printf false)
  [ "$was" = true ] || docker start "$SBROWSER" >/dev/null 2>&1 || true
  res=""
  if [ -n "$sid" ]; then
    _pt=0
    while [ "$_pt" -lt 30 ]; do
      res=$(docker exec "$SBROWSER" /opt/browserd/ctl purge_space "{\"spaceId\":\"$sid\"}" 2>/dev/null) && break
      res=""; _pt=$((_pt + 1)); sleep 1
    done
  fi
  others=$(printf '%s' "$res" | sed -n 's/.*"others":\([0-9]*\).*/\1/p'); unmarked=$(printf '%s' "$res" | sed -n 's/.*"unmarked":\([0-9]*\).*/\1/p'); removed=$(printf '%s' "$res" | sed -n 's/.*"removed":\([0-9]*\).*/\1/p')
  if [ -z "$res" ]; then
    # browserd could not be asked (or this Space's id is not known): everything goes only when this install is the engine's only one
    if other_installs; then
      say "  The Space browser was left as it is: this Space's browser profiles could not be told apart from another Space's on this Docker engine. Remove them from that Space's Console, or run this again."
      [ "$was" = true ] || docker stop -t 10 "$SBROWSER" >/dev/null 2>&1 || true
    else browser_remove_all; fi
    return 0
  fi
  # everything goes only when the volume holds nothing but this Space's (removed now): no other Space's profile, no profile that names no Space (it may be another Space's from before Spaces were
  # written down), and no other install on this engine
  if [ "${others:-0}" = 0 ] && [ "${unmarked:-0}" = 0 ] && ! other_installs; then browser_remove_all; return 0; fi
  say "  Removed this Space's ${removed:-0} agent browser profiles. The Space browser stays: it also holds $((${others:-0} + ${unmarked:-0})) other profiles (another Space's on this Docker engine, or older ones that name no Space)."
  [ "$was" = true ] || docker stop -t 10 "$SBROWSER" >/dev/null 2>&1 || true
}

uninstall() {
  [ -d "$DIR" ] || die "nothing is installed at $DIR."
  if [ "$PURGE" = 1 ] && ! ask "Delete the Space's data and every backup under $DIR? This cannot be undone."; then
    (: </dev/tty) 2>/dev/null && die "not purged: you did not answer yes. Nothing was removed."
    die "not purged, and nothing was removed: this installer cannot ask you to confirm because it is reading from a pipe. To confirm, add --yes:  ... | sh -s -- --uninstall --purge --yes"
  fi
  for l in "$LABEL_SERVER" "$LABEL_UPDATE" "$LABEL_WISH"; do
    if command -v launchctl >/dev/null 2>&1 && [ "${VYRE_TEST_MODE:-0}" != 1 ]; then run launchctl bootout "$(launchd_domain)/$l" || true; fi
  done
  if [ -x "$DIR/current/bin/vyre-server" ]; then run "$BIN_DIR/vyre-server" stop || true; fi
  # Remove the containers while the release's compose file still exists; --purge also drops the volumes.
  if [ -f "$DIR/current/compose.server.yml" ] && [ -f "$DIR/compose.env" ] && command -v docker >/dev/null 2>&1; then
    down_flags="--remove-orphans"; [ "$PURGE" != 1 ] || down_flags="-v --remove-orphans"
    # shellcheck disable=SC2086
    run docker compose --project-directory "$DIR/current" --env-file "$DIR/compose.env" -f "$DIR/current/compose.server.yml" -f "$DIR/compose.override.yml" down $down_flags || true
  fi
  if [ "$PURGE" = 1 ] && [ "$DRY" != 1 ] && command -v docker >/dev/null 2>&1; then
    proj=${COMPOSE_PROJECT_NAME:-vyre-server}
    for c in $(docker ps -aq --filter "label=com.docker.compose.project=$proj" 2>/dev/null); do docker rm -f "$c" >/dev/null 2>&1 || true; done
    for v in $(docker volume ls -q --filter "label=com.docker.compose.project=$proj" 2>/dev/null); do docker volume rm -f "$v" >/dev/null 2>&1 || true; done
  fi
  if [ "$PURGE" = 1 ] && [ "$DRY" != 1 ]; then purge_browser; fi
  for l in "$LABEL_SERVER" "$LABEL_UPDATE" "$LABEL_WISH"; do
    if [ -f "$AGENT_DIR/$l.plist" ] && grep -q "$MARK" "$AGENT_DIR/$l.plist"; then run rm -f "$AGENT_DIR/$l.plist"; fi
  done
  if [ -f "$BIN_DIR/vyre-server" ] && grep -q "$MARK" "$BIN_DIR/vyre-server"; then run rm -f "$BIN_DIR/vyre-server"; fi
  if [ "$PURGE" = 1 ]; then
    d=$(cat "$DIR/data-dir" 2>/dev/null || printf '%s' "$DATA_DIR")
    run rm -rf "$d" "$DIR"
    say "Removed Vyre Server and its data."
  else
    run rm -rf "$DIR/releases" "$DIR/current" "$DIR/previous"
    say "Removed Vyre Server. The Space's data and backups stay in $(cat "$DIR/data-dir" 2>/dev/null || printf '%s' "$DATA_DIR") and $DIR/backups."
  fi
}

node_own_data() { :; }   # Docker Desktop shares the folder under the person's own account

# ---- the compute role (identical in both installers; the test compares the two copies) ----------------------------------------------
# BEGIN node
# `--role compute --server ADDRESS` with VYRE_JOIN=<the one-time code> in the environment makes this machine a server of someone's Space: it holds no Space data, only its own key and the
# credential the Space hands it after a person approves it. It runs the release's vyred image with --role compute and the Docker socket, so agent computers can run here. The same signed
# manifest and checksum checks as the server install run first (fetch_release); the join code is read from the environment, written only to node.env at mode 0600, and removed once the
# machine has joined. Docker restarts the container (restart: unless-stopped), so there is no unit of our own.
NODE_JOIN_RE='^VYRE-[A-Z2-9]{4}-[A-Z2-9]{4}$'

# node_check_args: what --role, --server and the join code must look like. Called once the flags are read.
node_check_args() {
  case "$ROLE" in space|compute) ;; *) die "--role is space or compute" 2 ;; esac
  if [ "$ROLE" != compute ]; then
    [ -z "$SERVER_ARG" ] || die "--server is for --role compute (the address of the Space this machine joins)" 2
    return 0
  fi
  case "$SERVER_ARG" in
    http://?*|https://?*) ;;
    *) die "--role compute needs --server <the address of your Space>, like https://home.example.com" 2 ;;
  esac
  case "$SERVER_ARG" in *[!A-Za-z0-9_@%+=:,./~?-]*) die "--server holds a character that is not part of an address" 2 ;; esac
  if [ -n "$JOIN_ARG" ]; then
    printf '%s' "$JOIN_ARG" | grep -Eq "$NODE_JOIN_RE" || die "the join code looks like VYRE-ABCD-2345; copy it again from the Add a server sheet" 2
  fi
  [ -z "$DOMAIN$RELAY" ] || die "--domain and --relay are for a server that runs a Space, not for --role compute" 2
}

# node_need_code: a first install needs the code; a re-run on a machine that already joined does not.
node_need_code() {
  [ -n "$JOIN_ARG" ] && return 0
  [ -f "$DIR/data/compute-state.json" ] && return 0
  die "give the one-time join code: VYRE_JOIN=VYRE-ABCD-2345 in the environment of this command (make one in Vyre: Settings, Computers, Add a server)." 2
}

# The same Caddy the Space server runs (images/vyred/compose.server.yml); a test checks the two pins match.
CADDY_IMAGE=caddy:2-alpine@sha256:eb4d35b7452d1ab6171fbdbe8d9275b2301dad6dad92115d91e19fb9b24d510f

# node_ports_free: are 80 and 443 free here? Another web server on this machine keeps them, and this machine then simply serves no custom domain.
node_ports_free() {
  command -v ss >/dev/null 2>&1 || return 0
  [ -z "$(ss -ltnH '( sport = :80 or sport = :443 )' 2>/dev/null)" ]
}

# node_write_config: node.env (0600), compose.env, compose.node.yml and Caddyfile, and the data folder the container's user (uid 1000) owns.
node_write_config() {
  if [ "$DRY" = 1 ]; then say "would write $DIR/node.env (0600), $DIR/compose.env, $DIR/compose.node.yml and $DIR/Caddyfile, and create $DIR/data"; return 0; fi
  mkdir -p "$DIR/data" "$DIR/state"
  chmod 0700 "$DIR/data"
  node_own_data
  ( umask 077; { printf 'VYRE_ROLE=compute\nVYRE_SERVER=%s\n' "$SERVER_ARG"; [ -z "$JOIN_ARG" ] || printf 'VYRE_JOIN=%s\n' "$JOIN_ARG"; } >"$DIR/node.env.new" )
  chmod 0600 "$DIR/node.env.new"
  mv "$DIR/node.env.new" "$DIR/node.env"
  gid=$(stat -c %g /var/run/docker.sock 2>/dev/null || stat -f %g /var/run/docker.sock 2>/dev/null || printf '0')
  NODE_PORTS='      - "80:80"
      - "443:443"'
  # a running Vyre keeps its own ports through a re-run
  if ! node_ports_free && ! grep -q '"443:443"' "$DIR/compose.node.yml" 2>/dev/null; then
    say "  Ports 80 and 443 are in use here, so this machine will serve no custom domains. Everything else works."
    NODE_PORTS='      - "127.0.0.1:0:80"'
  fi
  {
    printf 'VYRE_IMAGE=%s\n' "$(lock_get VYRE_IMAGE)"
    printf 'VYRE_AGENT_IMAGE=%s\n' "$(lock_get VYRE_AGENT_IMAGE)"
    printf 'VYRE_BROWSER_IMAGE=%s\n' "$(lock_get VYRE_BROWSER_IMAGE)"
    printf 'VYRE_WORKSPACE_IMAGE=%s\n' "$(lock_get VYRE_WORKSPACE_IMAGE)"
    printf 'DOCKER_GID=%s\n' "$gid"
  } >"$DIR/compose.env"
  cat >"$DIR/compose.node.yml" <<COMPOSE
# $MARK (compute role). The Space this machine joined is in node.env; the Docker socket is how agent computers run here.
name: vyre-node
services:
  vyred:
    image: \${VYRE_IMAGE}
    restart: unless-stopped
    command: ["node", "/opt/vyre/host/src/daemon/main.ts", "--role", "compute"]
    env_file:
      - ./node.env
    # bridge: the network agent computers are on, so Caddy (which shares this network namespace) reaches a site on a computer here. vyred in compute role listens on nothing.
    network_mode: bridge
    environment:
      VYRE_AGENT_COMPUTER_IMAGE: \${VYRE_AGENT_IMAGE}
      VYRE_SPACE_BROWSER_IMAGE: \${VYRE_BROWSER_IMAGE}
      VYRE_WORKSPACE_IMAGE: \${VYRE_WORKSPACE_IMAGE}
      VYRE_CADDY_ADMIN: http://127.0.0.1:2019
    volumes:
      - ./data:/data
      - /var/run/docker.sock:/var/run/docker.sock
    group_add:
      - "\${DOCKER_GID}"
    ports:
$NODE_PORTS
    cap_drop: [ALL]
    # bubblewrap (the engine's sandbox) needs user namespaces and a readable /proc, which Docker's default profile withholds. This container already holds the Docker socket, which is root on this
    # machine, so these two add no reach the socket does not; the engine itself still runs inside bubblewrap with the network wall.
    security_opt:
      - no-new-privileges:true
      - seccomp=unconfined
      - systempaths=unconfined
  # Caddy, as on the Space server: a site's custom domain gets its route here and its certificate by ACME. It starts empty and keeps what vyred writes across a restart.
  caddy:
    image: $CADDY_IMAGE
    restart: unless-stopped
    network_mode: "service:vyred"
    depends_on:
      vyred:
        condition: service_started
    # r40: when vyred restarts, the namespace Caddy joined is dead (its network card is gone) and nothing answers until Caddy starts again; this exits so Docker starts it on the new one (compute role: vyred listens on nothing, so the card is what is watched)
    command:
      - sh
      - -c
      - |
        caddy run --resume --config /etc/caddy/Caddyfile --adapter caddyfile &
        pid=\$\$!
        trap 'kill \$\$pid 2>/dev/null; wait \$\$pid; exit 143' TERM INT
        miss=0
        while kill -0 \$\$pid 2>/dev/null; do
          sleep 3 &
          wait \$\$!
          if [ -e /sys/class/net/eth0 ]; then miss=0; else miss=\$\$((miss + 1)); fi
          if [ \$\$miss -ge 5 ]; then
            echo "vyred's network is gone from this namespace; leaving so Docker starts Caddy on the one vyred has now" >&2
            kill \$\$pid 2>/dev/null
            wait \$\$pid
            exit 1
          fi
        done
        wait \$\$pid
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./caddy/data:/data
      - ./caddy/config:/config
    cap_drop: [ALL]
    cap_add: [NET_BIND_SERVICE]
    security_opt:
      - no-new-privileges:true
COMPOSE
  printf '{\n\tadmin 127.0.0.1:2019\n}\n' >"$DIR/Caddyfile"
  mkdir -p "$DIR/caddy/data" "$DIR/caddy/config"
  printf '%s\n' "$CHANNEL" >"$DIR/channel"
}

node_compose() { docker compose --project-directory "$DIR" --env-file "$DIR/compose.env" -f "$DIR/compose.node.yml" "$@"; }

node_start() {
  if [ "$DRY" = 1 ]; then say "would start the server: docker compose up -d in $DIR"; return 0; fi
  node_compose up -d || die "the server did not start; read: docker compose -f $DIR/compose.node.yml logs"
}

# node_wait_fingerprint: the machine prints the eight characters a person compares when they approve it; show them here too, then forget the one-time code.
node_wait_fingerprint() {
  [ "$DRY" = 1 ] && return 0
  say "  Waiting for this machine to ask to join (up to ${VYRE_UP_WAIT:-90} s)"
  n=0
  while [ "$n" -lt "${VYRE_UP_WAIT:-90}" ]; do
    fp=$(node_compose logs --no-color 2>/dev/null | grep -Eo 'Fingerprint [A-Z2-9]{4}-[A-Z2-9]{4}' | tail -n 1 | awk '{print $2}')
    if [ -n "$fp" ]; then
      NODE_FP=$fp
      if grep -q '^VYRE_JOIN=' "$DIR/node.env" 2>/dev/null; then
        ( umask 077; grep -v '^VYRE_JOIN=' "$DIR/node.env" >"$DIR/node.env.new" || true )
        chmod 0600 "$DIR/node.env.new"
        mv "$DIR/node.env.new" "$DIR/node.env"
      fi
      return 0
    fi
    [ -f "$DIR/data/compute-state.json" ] && { NODE_FP=""; return 0; }
    n=$((n + 3))
    sleep 3
  done
  die "this machine did not ask to join. Read: docker compose -f $DIR/compose.node.yml logs (is the Space address reachable from here, and is the code still valid? It lasts ten minutes)."
}

node_finish() {
  say ""
  if [ "$DRY" = 1 ]; then
    say "That is the whole plan. Nothing on this machine changed. Run it again without --dry-run when you are ready."
  else
    say "This machine asked to join your Space."
    [ -z "${NODE_FP:-}" ] || say "Fingerprint $NODE_FP. Compare it with the one in Vyre, then approve."
    say "Docker keeps it running, and starts it again after a restart. Remove it with: the same command and --uninstall."
  fi
  say ""
}

node_uninstall() {
  [ -d "$DIR" ] || die "nothing is installed at $DIR."
  if [ -f "$DIR/compose.node.yml" ] && command -v docker >/dev/null 2>&1; then
    # shellcheck disable=SC2086
    run docker compose --project-directory "$DIR" --env-file "$DIR/compose.env" -f "$DIR/compose.node.yml" down --remove-orphans || true
  fi
  run rm -rf "$DIR"
  say "Removed this server. Remove it from Settings, Computers in Vyre too, so its access ends there."
}
# END node

# compute_main: add this machine to a Space as a server.
compute_main() {
  node_need_code
  say "Adding this machine to your Space as a server. It checks the download against Vyre's signature before installing anything."
  need_tools
  MIN_FREE_MB=${VYRE_MIN_FREE_MB:-4096}
  check_space "$DIR"
  need_docker
  fetch_release
  unpack_release
  node_write_config
  pull_images
  node_start
  node_wait_fingerprint
  node_finish
}


main() {
  umask 022
  parse_args "$@"
  TMP=$(mktemp -d "${TMPDIR:-/tmp}/vyre-install.XXXXXX")
  trap cleanup EXIT
  case "$(uname -s)" in Darwin) ;; *) [ "${VYRE_TEST_MODE:-0}" = 1 ] || die "this installer is for a Mac; on Linux use the Linux installer (https://vyre.run/install.sh)." ;; esac
  case "$(uname -m)" in x86_64|amd64|aarch64|arm64) ;; *) die "Vyre Server runs on Intel and Apple silicon Macs; this machine is $(uname -m)." ;; esac
  is_user || die "run this as your own account, not with sudo: Docker Desktop and the launchd agent belong to the person who is logged in."
  if [ "$UNINSTALL" = 1 ] && [ "$ROLE" = compute ]; then node_uninstall; return 0; fi
  if [ "$UNINSTALL" = 1 ]; then uninstall; return 0; fi
  if [ "$ROLE" = compute ]; then compute_main; return 0; fi
  say "Installing Vyre Server on this Mac. It checks the download against Vyre's signature before installing anything."
  say "Vyre Server needs a Vyre license, also for one person. The Vyre app for Mac is free for one person: https://vyre.run"
  need_tools
  check_encrypted "$DATA_DIR"
  check_space "$DATA_DIR"
  need_docker
  fetch_release
  unpack_release
  write_config
  link_current
  write_agents
  pull_images
  start_stack
  wait_green
  finish
}

if [ "${VYRE_SOURCE_ONLY:-0}" != 1 ]; then main "$@"; fi
