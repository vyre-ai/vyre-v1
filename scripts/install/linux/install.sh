#!/bin/sh
# install.sh: put Vyre Server on a Linux machine. This is what `curl -fsSL https://vyre.run/install.sh | sh` runs, and
# what `vyre-server` is installed by. Spec 3.13 (Install, Add a server), ARCH 7.13 (installer), b13 (server channel).
#
#   --dry-run          print every change, make none (read-only checks still run)
#   --yes              answer yes to every question (Docker's apt repository, a missing tool)
#   --channel C        stable (default), beta or nightly
#   --version V        install release V; the channel's manifest must name exactly that version
#   --domain NAME      serve this Space on your own domain (Caddy gets the certificate by ACME, ports 80 and 443 must reach this machine)
#   --relay [URL]      serve through Vyre's relay instead (default https://relay.vyre.run); the machine opens no public port
#   --data-dir DIR     where the Space's data lives (default $VYRE_DIR/data); must be on an encrypted volume unless you choose one of the two below
#   --provider-encrypted   your word that the volume is encrypted at rest by your cloud provider (this server cannot see that); recorded
#   --allow-plain-disk     install on a plain disk anyway; recorded, and doctor and the Console warn that the data is not encrypted at rest
#   --no-docker-install    stop instead of installing Docker when it is missing (Debian and Ubuntu otherwise get Docker's own packages)
#   --role compute     with --server ADDRESS and VYRE_JOIN=<code>: add this machine to your Space as a server (agent computers run here)
#   --uninstall        stop the server, remove the units and /usr/local/bin/vyre-server; data and backups stay
#   --purge            with --uninstall: also delete the data and backups, after asking
#
# Environment: VYRE_DIR (default /srv/vyre), VYRE_UPDATE_URL (default: the signed release feed on GitHub, for the channel), VYRE_CODE (the one-time setup
# code the Vyre app makes when a server is added, for the install line `curl -fsSL https://vyre.run/install.sh | VYRE_CODE=... sh`;
# it is written only to $VYRE_DIR/vyre.env at mode 0600 and is never printed or taken as an argument).
#
# What it does, in order, and stops at the first thing that is wrong:
#   1. checks the machine: Linux, root, curl/tar/sha256sum/openssl/jq, 10 GB free, and that the data directory sits on an ENCRYPTED volume
#      (LUKS or dm-crypt, an encrypted ZFS dataset, or ecryptfs). Without one it refuses and shows two ways forward; the choice is yours and is recorded.
#   2. installs Docker Engine and the Compose plugin from Docker's signed apt repository on Debian and Ubuntu when they are missing (the repository key's fingerprint is checked).
#   3. downloads the channel's signed manifest and checks its Ed25519 signature against the Vyre release key in this script (the signature covers
#      "vyre-release-sums\n" and the exact manifest bytes, the same scheme the server's own updater checks), then downloads the release tarball and
#      checks its sha256 against the manifest. A bad signature or hash stops everything; nothing from an unchecked file is ever run or read.
#   4. unpacks the release to $VYRE_DIR/releases/<version>, writes vyre.env (0600), compose.env and a compose override that keeps the data
#      under the data directory, writes the systemd units (the server, a daily update timer), pulls the images by digest (the server and the
#      agent computer) and starts it.
#   5. waits for `vyre-server doctor` to be green and says what to do next.
#
# A release tarball unpacks to one folder holding: VERSION, compose.server.yml, Caddyfile, images.lock (KEY=value lines VYRE_IMAGE=...@sha256:,
# VYRE_AGENT_IMAGE=...@sha256:, VYRE_SANDBOX_IMAGE=...@sha256:), bin/vyre-server and units/ (the three systemd unit files).
#
# Everything lives inside functions and main is called on the last line, so the shell has read the whole script before anything runs: piped
# from curl, a command that reads stdin would otherwise eat the rest of the script. VYRE_SOURCE_ONLY=1 loads the functions and runs nothing (tests).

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
PROVIDER_ENC=0
ENC_KIND=""
ENC_EXPLICIT=0
NO_DOCKER=0
NETWORK_CHANGED=0
ROLE=space
SERVER_ARG=""
JOIN_ARG=${VYRE_JOIN:-}
TMP=""

DIR=${VYRE_DIR:-/srv/vyre}
UPDATE_URL=${VYRE_UPDATE_URL:-}   # empty until parse_args knows the channel
BIN_DIR=${VYRE_BIN_DIR:-/usr/local/bin}
UNIT_DIR=${VYRE_SYSTEMD_DIR:-/etc/systemd/system}
DEFAULT_RELAY=https://relay.vyre.run
MIN_FREE_MB=${VYRE_MIN_FREE_MB:-10240}
# The mark only our script writes into units and the command, so we never replace or remove someone else's file.
MARK="Vyre Server, installed by install.sh"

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

# ---- disk encryption (identical in vyre-server; the test compares the two copies) -------------------------------------------------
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

usage() { sed -n '2,20p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || true; }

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
      --provider-encrypted) PROVIDER_ENC=1 ;;
      --allow-plain-disk) ALLOW_PLAIN=1 ;;
      --no-docker-install) NO_DOCKER=1 ;;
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
  [ $((ALLOW_PLAIN + PROVIDER_ENC)) -le 1 ] || die "--provider-encrypted and --allow-plain-disk are two different answers to the disk question; choose one" 2
  node_check_args
  # a machine that joins someone else's Space keeps its own small folder, apart from any server's
  if [ "$ROLE" = compute ] && [ -z "${VYRE_DIR:-}" ]; then DIR=/srv/vyre-node; fi
  DATA_DIR=${DATA_DIR_ARG:-${VYRE_DATA_DIR:-$DIR/data}}
  [ -n "$UPDATE_URL" ] || UPDATE_URL=$(default_feed "$CHANNEL")
}

# ---- the machine --------------------------------------------------------------------------------------------------------------------
is_root() {
  [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ "${VYRE_TEST_NONROOT:-0}" = 1 ] && return 0
  [ "$(id -u)" = 0 ]
}

# apt_install PKG...: through apt-get on Debian and Ubuntu; returns 1 anywhere else.
apt_install() {
  command -v apt-get >/dev/null 2>&1 || return 1
  if [ "$DRY" = 1 ]; then say "would run: apt-get install -y $*"; return 0; fi
  DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" >/dev/null
}

need_tools() {
  missing=""
  for t in curl tar sha256sum openssl jq awk; do command -v "$t" >/dev/null 2>&1 || missing="$missing $t"; done
  [ -n "$missing" ] || return 0
  say "Needs:$missing"
  pkgs=""
  for t in $missing; do
    case "$t" in sha256sum|tar|awk) pkgs="$pkgs coreutils tar gawk" ;; *) pkgs="$pkgs $t" ;; esac
  done
  if ask "Install$missing now?" && apt_install $pkgs; then return 0; fi
  die "Install$missing, then run this installer again."
}

check_openssl() {
  # Ed25519 raw verification (-rawin) needs OpenSSL 3.
  v=$(openssl version 2>/dev/null | awk '{print $2}')
  case "$v" in 3.*|[4-9].*) return 0 ;; esac
  die "OpenSSL 3 or newer is needed to check Vyre's signature (this machine has ${v:-none}). Update it, then run this installer again."
}

check_space() {
  d=$1
  while [ ! -d "$d" ]; do d=$(dirname "$d"); done
  free_mb=$(df -Pm "$d" 2>/dev/null | awk 'NR==2 {print $4}')
  [ -n "$free_mb" ] || return 0
  [ "$free_mb" -ge "$MIN_FREE_MB" ] || die "$d has $free_mb MB free; Vyre Server needs at least $MIN_FREE_MB MB (images, the Space, backups)."
}

# What this installer recorded about the disk question (state/encryption: kind=plain|provider|detected, since=, data_dir=). A recorded choice is only ever changed in the open: a re-run says what changed.
enc_file() { printf '%s/state/encryption' "$DIR"; }
enc_get() { sed -n "s/^$1=//p" "$(enc_file)" 2>/dev/null | head -n 1; }
enc_prior() { enc_get kind; }

refuse_plain_disk() {
  d=$1; rc=$2
  printf 'vyre: the data directory %s is not on an encrypted volume%s.\n' "$d" "$([ "$rc" = 2 ] && printf ' that this installer can verify')" >&2
  cat >&2 <<EOT

Vyre keeps your Space's data, keys and backups there, so by default it will not install onto a plain disk.
Choose one of these, then run the installer again:

  1. Use your cloud provider's encrypted volume (the usual choice on a cloud server).
     Attach an encrypted volume at your provider and mount it, then add:  --data-dir <its folder> --provider-encrypted
     This server cannot see the provider's encryption from the inside, so --provider-encrypted is your word that it is on.
     Vyre records that as your statement, and says so in vyre-server doctor and in the Console: it is not shown as verified.
     Backups are kept on that volume too. Which providers do this, and how: docs/getting-started.md, "Encrypting the data disk".

  2. Install on the plain disk anyway:  --allow-plain-disk
     Vyre records your choice. vyre-server doctor and the Console then say, every time, that the data is not encrypted at rest.

  If you would rather encrypt the disk yourself (for example with LUKS) before installing, see "Encrypting the data disk" in docs/getting-started.md.
EOT
  exit 3
}

plain_notice() {
  say "  !!  the data directory $1 is on a plain disk. You chose that: the Space's data is NOT encrypted at rest."
  say "      Anyone who gets a copy of this disk, a snapshot or a backup can read it. vyre-server doctor and the Console will keep saying so."
}

# The data directory must sit on an encrypted volume, or the person must choose how to go on (one of two ways, recorded). Refuse, with the two ways, when they have not.
check_encrypted() {
  d=$1
  probe=$d
  while [ ! -d "$probe" ]; do probe=$(dirname "$probe"); done
  disk_encrypted "$probe" && rc=0 || rc=$?
  prior=$(enc_prior)
  if [ "$rc" = 0 ]; then
    ENC_KIND=detected
    say "  ok  the data directory $d is on an encrypted volume (verified here: the disk has an encryption layer; this installer cannot see where its key is kept)"
    return 0
  fi
  if [ "$PROVIDER_ENC" = 1 ]; then
    ENC_KIND=provider; ENC_EXPLICIT=1
    say "  ok  you said the volume holding $d is encrypted at rest by your provider. This installer cannot check that from the inside; it is recorded as your statement, not as verified."
    return 0
  fi
  if [ "$ALLOW_PLAIN" = 1 ]; then ENC_KIND=plain; ENC_EXPLICIT=1; plain_notice "$d"; return 0; fi
  case "$prior" in
    provider|plain)
      # the earlier choice was about a folder: another folder is another question
      if [ -n "$(enc_get data_dir)" ] && [ "$(enc_get data_dir)" != "$d" ]; then refuse_plain_disk "$d" "$rc"; fi
      ENC_KIND=$prior
      say "  ok  $d: your earlier choice stands ($prior); to change it, run the installer with the other disk option"
      return 0 ;;
  esac
  refuse_plain_disk "$d" "$rc"
}

# ---- Docker -------------------------------------------------------------------------------------------------------------------------
compose_ok() {
  v=$(docker compose version --short 2>/dev/null | sed -n 's/^v\{0,1\}\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p')
  [ -n "$v" ] || return 1
  major=${v% *}
  minor=${v#* }
  [ "$major" -gt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -ge 24 ]; }
}

# Docker's apt repository key (the fingerprint Docker publishes at https://docs.docker.com/engine/install/ubuntu/): the key file is checked against it before the repository is trusted.
DOCKER_KEY_FPR=9DC858229FC7DD38854AE2D88D81803C0EBFCD88

# Docker Engine from Docker's own signed apt repository on Debian and Ubuntu. Anywhere else the person installs Docker and runs this again.
docker_apt_install() {
  osr=${VYRE_OS_RELEASE:-/etc/os-release}
  KEYRING_DIR=/etc/apt/keyrings; APT_LIST_DIR=/etc/apt/sources.list.d
  if [ "${VYRE_TEST_MODE:-0}" = 1 ]; then KEYRING_DIR=${VYRE_KEYRING_DIR:-$KEYRING_DIR}; APT_LIST_DIR=${VYRE_APT_LIST_DIR:-$APT_LIST_DIR}; fi
  [ -r "$osr" ] || return 1
  os_id=$(. "$osr"; printf '%s' "${ID:-}")
  case "$os_id" in ubuntu|debian) ;; *) return 1 ;; esac
  command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 || return 1
  os_code=$(. "$osr"; if [ "${ID:-}" = ubuntu ]; then printf '%s' "${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"; else printf '%s' "${VERSION_CODENAME:-}"; fi)
  [ -n "$os_code" ] || return 1
  if [ "$DRY" = 1 ]; then say "would install Docker Engine and the Compose plugin from Docker's apt repository for $os_id $os_code (its key checked against Docker's published fingerprint)"; return 0; fi
  # Docker's packages replace these: on a machine that already runs one of them (a Kubernetes node, a Podman host) the installer does not decide for the person.
  have=""
  for pkg in containerd runc docker.io podman-docker; do dpkg -s "$pkg" 2>/dev/null | grep -q '^Status: install ok installed' && have="$have $pkg"; done
  [ -z "$have" ] || die "this machine already has${have} installed, which Docker's own packages would replace, and something else may depend on it. Install Docker Engine yourself (https://docs.docker.com/engine/install/) or remove${have}, then run this installer again. Nothing was changed."
  mkdir -p "$DIR/state"
  log=$DIR/state/docker-install.log
  say "  Docker is not installed. This installer will now install Docker Engine and the Compose plugin from Docker's own apt repository (about a minute). Add --no-docker-install to stop here instead."
  export DEBIAN_FRONTEND=noninteractive
  {
    apt-get update -y && apt-get install -y ca-certificates curl gnupg \
      && install -m 0755 -d "$KEYRING_DIR" \
      && curl -fsSL "https://download.docker.com/linux/$os_id/gpg" -o "$TMP/docker.asc"
  } >"$log" 2>&1 || die "Docker did not install. Its own output is in $log; after fixing that, run this installer again."
  # The keyring apt trusts is built from the one key Docker publishes, by its fingerprint: a downloaded file that holds that key and any other key gives apt only that key.
  gh=$TMP/gnupg; mkdir -p "$gh"; chmod 0700 "$gh"
  GNUPGHOME=$gh gpg --batch --no-default-keyring --keyring "$gh/in.gpg" --import "$TMP/docker.asc" >>"$log" 2>&1 || die "the Docker repository key could not be read. Its own output is in $log; nothing was installed."
  GNUPGHOME=$gh gpg --batch --no-default-keyring --keyring "$gh/in.gpg" --export "$DOCKER_KEY_FPR" >"$TMP/docker.gpg" 2>>"$log" || true
  # the keyring must hold exactly one key, and it must be Docker's: a key has a signing subkey whose own fingerprint line follows its `sub` record, so only the fingerprint after a `pub` record counts
  listing=$(GNUPGHOME=$gh gpg --batch --with-colons --show-keys "$TMP/docker.gpg" 2>/dev/null || true)
  pubs=$(printf '%s\n' "$listing" | awk -F: '$1 == "pub" { n++ } END { print n + 0 }')
  fprs=$(printf '%s\n' "$listing" | awk -F: '$1 == "pub" { p = 1; next } $1 == "sub" { p = 0; next } p && $1 == "fpr" { print $10; p = 0 }')
  if [ "$pubs" != 1 ] || [ "$fprs" != "$DOCKER_KEY_FPR" ]; then die "the Docker repository key file does not hold the key Docker publishes (${DOCKER_KEY_FPR}); nothing was installed."; fi
  install -m 0644 "$TMP/docker.gpg" "$KEYRING_DIR/docker.gpg"
  say "  ok  Docker's repository key matches the fingerprint Docker publishes (only that key is trusted)"
  {
    printf 'deb [arch=%s signed-by=%s/docker.gpg] https://download.docker.com/linux/%s %s stable\n' "$(dpkg --print-architecture)" "$KEYRING_DIR" "$os_id" "$os_code" >"$APT_LIST_DIR/docker.list" \
      && apt-get update -y \
      && apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
  } >>"$log" 2>&1 || die "Docker did not install. Its own output is in $log; after fixing that, run this installer again."
  command -v systemctl >/dev/null 2>&1 && systemctl enable --now docker >/dev/null 2>&1 || true
  return 0
}

need_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    [ "$NO_DOCKER" != 1 ] || { say "Docker is not installed, and --no-docker-install was given. Install Docker Engine and the Compose plugin (https://docs.docker.com/engine/install/), then run this installer again."; exit 1; }
    if docker_apt_install; then
      [ "$DRY" = 1 ] && return 0
    else
      say "Vyre Server runs in Docker, and this installer adds it only on Debian and Ubuntu. Install Docker Engine and the Compose plugin (https://docs.docker.com/engine/install/), then run this installer again."
      exit 1
    fi
  fi
  if [ "$DRY" = 1 ] && ! command -v docker >/dev/null 2>&1; then return 0; fi
  docker info >/dev/null 2>&1 || die "Docker is installed but not running or not reachable by this account. Start it (systemctl start docker) and run this installer again."
  compose_ok || die "This machine needs Docker Compose 2.24 or newer (the docker compose plugin, found $(docker compose version --short 2>/dev/null || echo none)). Update docker-compose-plugin and run this installer again."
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

# ---- configuration, units, start ---------------------------------------------------------------------------------------------------
# lock_get KEY: a value from the release's images.lock.
lock_get() { sed -n "s/^$1=\\(.*\\)\$/\\1/p" "$DIR/releases/$REL_VERSION/images.lock" 2>/dev/null | head -n 1; }

# space_id: the Space's id. The daemon refuses to boot a data directory that has no Space, and compose passes an empty VYRE_SPACE through as empty,
# so the installer names one: the id of an earlier install (compose.env), else one handed in (VYRE_SPACE), else a new spc_ id. A re-run keeps it.
space_id() {
  _s=$(sed -n 's/^VYRE_SPACE=\(.*\)$/\1/p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  [ -n "$_s" ] || _s=${VYRE_SPACE:-}
  [ -n "$_s" ] || _s=spc_$(openssl rand -hex 12)
  printf '%s' "$_s"
}

# fs_device PATH: the device the folder holding PATH sits on (first column of df). VYRE_TEST_FS_DEVICE ("prefix=device,...") stands in for df in tests.
fs_device() {
  _p=$1
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_FS_DEVICE:-}" ]; then
    printf '%s' "$VYRE_TEST_FS_DEVICE" | tr ',' '\n' | awk -F= -v p="$_p" 'index(p, $1) == 1 { print $2; exit }'
    return 0
  fi
  while [ ! -e "$_p" ]; do _p=$(dirname "$_p"); done
  df -P "$_p" 2>/dev/null | awk 'NR==2 {print $1}'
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

# enc_since_for KIND: the date the recorded choice was made (today when it is being made now).
enc_since_for() { if [ "$(enc_prior)" = "$1" ] && [ -n "$(enc_get since)" ]; then enc_get since; else date -u +%Y-%m-%d; fi; }

# access_words ADDRESS RELAY: how a server is reached, in a few plain words.
access_words() { if [ -n "$1" ]; then printf 'your own name, https://%s' "$1"; elif [ -n "$2" ]; then printf "Vyre's relay (%s)" "$2"; else printf 'no way set yet'; fi; }

write_config() {
  if [ "$DRY" = 1 ]; then say "would write $DIR/vyre.env (0600), $DIR/compose.env and $DIR/compose.override.yml, and create $DATA_DIR"; return 0; fi
  mkdir -p "$DIR" "$DATA_DIR/space" "$DATA_DIR/work" "$DATA_DIR/caddy" "$DATA_DIR/caddy-config" "$DIR/state"
  chmod 0700 "$DATA_DIR"
  # vyred runs as uid 1000 (the node user of the image) and writes the Space and the work folder; Caddy runs as root in its own container.
  chown 1000:1000 "$DATA_DIR/space" "$DATA_DIR/work" 2>/dev/null || [ "${VYRE_TEST_MODE:-0}" = 1 ] || die "could not give the data folders to the server's user (uid 1000)."
  # vyre.env keeps what the person set; a re-run never overwrites it.
  if [ ! -f "$DIR/vyre.env" ]; then
    ( umask 077; : >"$DIR/vyre.env" )
    chmod 0600 "$DIR/vyre.env"
    [ -z "${VYRE_CODE:-}" ] || printf 'VYRE_SETUP_CODE=%s\n' "$VYRE_CODE" >>"$DIR/vyre.env"
    # a server for a Personal Space (Settings, Computers, Add a server): VYRE_PEER_JOIN is the one-time code; the server joins through the relay, needs no address and holds a full copy
    if [ -n "${VYRE_PEER_JOIN:-}" ]; then printf 'VYRE_SPACE_KIND=personal\nVYRE_PEERS=1\nVYRE_PEER_KIND=server\nVYRE_PEER_JOIN=%s\n' "$VYRE_PEER_JOIN" >>"$DIR/vyre.env"; fi
  fi
  # How this server is reached: what the flags say, else what the earlier install had. Changing it on an existing install is said out loud and applied (the server is recreated below).
  old_addr=$(sed -n 's/^VYRE_ADDRESS=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  old_relay=$(sed -n 's/^VYRE_RELAY_URL=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  old_rev=$(sed -n 's/^VYRE_NETWORK_REV=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  old_bind=$(sed -n 's/^VYRE_BIND=//p' "$DIR/compose.env" 2>/dev/null | head -n 1)
  if [ -z "$DOMAIN$RELAY" ]; then DOMAIN=$old_addr; RELAY=$old_relay; fi
  rev=$old_rev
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
    # the agent computer image of this release, by digest: vyred asks for exactly this one
    [ -z "$(lock_get VYRE_AGENT_IMAGE)" ] || printf 'VYRE_AGENT_COMPUTER_IMAGE=%s\n' "$(lock_get VYRE_AGENT_IMAGE)"
    # the Space browser image of this release, by digest (images/space-browser)
    [ -z "$(lock_get VYRE_BROWSER_IMAGE)" ] || printf 'VYRE_SPACE_BROWSER_IMAGE=%s\n' "$(lock_get VYRE_BROWSER_IMAGE)"
    # the agent workspace image of this release, by digest, the same way
    [ -z "$(lock_get VYRE_WORKSPACE_IMAGE)" ] || printf 'VYRE_WORKSPACE_IMAGE=%s\n' "$(lock_get VYRE_WORKSPACE_IMAGE)"
    # the Word to PDF converter image, by digest: named here, fetched by the server on first use (not pulled at install)
    [ -z "$(lock_get VYRE_CONVERTER_IMAGE)" ] || printf 'VYRE_DOC_CONVERTER_IMAGE=%s\n' "$(lock_get VYRE_CONVERTER_IMAGE)"
    printf 'VYRE_PORT=8420\n'
    printf 'VYRE_SPACE=%s\n' "$(space_id)"
    [ -z "$DOMAIN" ] || printf 'VYRE_ADDRESS=%s\n' "$DOMAIN"
    [ -z "$RELAY" ] || printf 'VYRE_RELAY_URL=%s\n' "$RELAY"
    [ -z "$rev" ] || printf 'VYRE_NETWORK_REV=%s\n' "$rev"
    # without a domain no port is opened to the internet: 80 and 443 stay on this machine's own loopback address
    [ "$bind" != closed ] || printf 'VYRE_BIND=127.0.0.1\n'
    # what was chosen about disk encryption, for the Console's health page (the server inside Docker cannot see the host's disk); vyre-server start refreshes it from the real disk
    kind=${ENC_KIND:-$(enc_prior)}
    if [ -n "$kind" ]; then printf 'VYRE_DISK_ENCRYPTION=%s\nVYRE_DISK_ENCRYPTION_SINCE=%s\n' "$kind" "$(enc_since_for "$kind")"; fi
  } >"$DIR/compose.env.new"
  mv "$DIR/compose.env.new" "$DIR/compose.env"
  # the disk choice, written down: a standing fact doctor and the Console read. A recorded choice changes only in the open.
  if [ -n "${ENC_KIND:-}" ]; then
    prior=$(enc_prior)
    if [ -z "$prior" ] || [ "$prior" != "$ENC_KIND" ] || [ "$(enc_get data_dir)" != "$DATA_DIR" ]; then
      [ -z "$prior" ] || say "  The recorded disk choice changed: from $prior to $ENC_KIND."
      printf 'kind=%s\nsince=%s\ndata_dir=%s\n' "$ENC_KIND" "$(date -u +%Y-%m-%d)" "$DATA_DIR" >"$(enc_file)"
    fi
  fi
  # backups live with the data: on a data folder that is another volume (a provider's encrypted one) the backups are written there too, so they are as protected as the data
  if [ ! -f "$DIR/backup-dir" ]; then
    # next to the data when the data is under the install folder and on its disk (the old layout), else inside the data folder, so backups are on the same volume as the data
    case "$DATA_DIR" in
      "$DIR"/*) if [ "$(fs_device "$DATA_DIR")" = "$(fs_device "$DIR")" ]; then _b=$DIR/backups; else _b=$DATA_DIR/backups; fi ;;
      *) _b=$DATA_DIR/backups ;;
    esac
    printf '%s\n' "$_b" >"$DIR/backup-dir"
  fi
  mkdir -p "$(cat "$DIR/backup-dir")"; chmod 0700 "$(cat "$DIR/backup-dir")"
  printf '%s\n' "$CHANNEL" >"$DIR/channel"
  printf '%s\n' "${UPDATE_URL%/}/" >"$DIR/update-url"
  cat >"$DIR/compose.override.yml" <<EOF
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
EOF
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
  # The command is a small wrapper that runs the current release's own script, so an update changes it too.
  cat >"$BIN_DIR/vyre-server.new" <<EOF
#!/bin/sh
# $MARK
exec "$DIR/current/bin/vyre-server" "\$@"
EOF
  chmod 0755 "$BIN_DIR/vyre-server.new"
  mv "$BIN_DIR/vyre-server.new" "$BIN_DIR/vyre-server"
  printf 'VYRE_DIR=%s\n' "$DIR" >"$DIR/state/install.env"
}

write_units() {
  if [ "$DRY" = 1 ]; then say "would write $UNIT_DIR/vyre-server.service, vyre-server-update.service and vyre-server-update.timer and enable them"; return 0; fi
  install -d "$UNIT_DIR"
  for u in vyre-server.service vyre-server-update.service vyre-server-update.timer; do
    sed -e "s|@VYRE_DIR@|$DIR|g" -e "s|@BIN@|$BIN_DIR/vyre-server|g" -e "s|@MARK@|$MARK|g" "$DIR/releases/$REL_VERSION/units/$u" >"$UNIT_DIR/$u.new"
    chmod 0644 "$UNIT_DIR/$u.new"
    mv "$UNIT_DIR/$u.new" "$UNIT_DIR/$u"
  done
  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable vyre-server.service >/dev/null 2>&1 || true
    systemctl enable --now vyre-server-update.timer >/dev/null 2>&1 || true
  fi
}

# userns_setting: Ubuntu 24.04 blocks the user namespaces the engine sandbox needs; the release's own script writes /etc/sysctl.d/60-vyre-userns.conf where the kernel has the setting.
userns_setting() {
  if [ "$DRY" = 1 ]; then say "would write /etc/sysctl.d/60-vyre-userns.conf (kernel.apparmor_restrict_unprivileged_userns=0) where the kernel has that setting"; return 0; fi
  [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -n "${VYRE_SYSCTL_DIR:-}" ] || return 0
  VYRE_DIR="$DIR" sh "$DIR/current/bin/vyre-server" fix-userns >/dev/null 2>&1 || true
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
    docker pull -q "$ref" >/dev/null || die "could not pull $ref; check this machine's network (and the registry) and run the installer again."
  done
}

start_stack() {
  if [ "$DRY" = 1 ]; then say "would start the server: systemctl start vyre-server.service (docker compose up -d)"; return 0; fi
  # `up -d` recreates a container whose settings changed (a new address, a new release) and leaves the rest; a plain unit start does nothing when the server already runs
  if command -v systemctl >/dev/null 2>&1 && [ "${VYRE_TEST_MODE:-0}" != 1 ] && ! systemctl is-active --quiet vyre-server.service; then
    systemctl start vyre-server.service || die "the server did not start; read: journalctl -u vyre-server.service"
  fi
  "$DIR/current/bin/vyre-server" start || die "the server did not start; read: vyre-server logs"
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

# public_address: this machine's IPv4 address as the internet sees it, or nothing. Two outside services are asked (api.ipify.org, ifconfig.me): they see this machine's address and that it runs curl.
public_address() {
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_PUBLIC_IP:-}" ]; then printf '%s' "$VYRE_TEST_PUBLIC_IP"; return 0; fi
  for u in https://api.ipify.org https://ifconfig.me/ip; do
    a=$(curl -4 -fsS --max-time 5 "$u" 2>/dev/null | tr -d ' \r\n')
    case "$a" in ""|*[!0-9.]*) continue ;; esac
    printf '%s' "$a" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' && { printf '%s' "$a"; return 0; }
  done
  return 0
}

# resolve_a NAME: the first IPv4 address NAME has in public DNS, or nothing. dig asks a public resolver (not this machine's /etc/hosts, where a cloud image maps its own name to 127.0.1.1); without dig it falls back to getent.
resolve_a() {
  if [ "${VYRE_TEST_MODE:-0}" = 1 ] && [ -n "${VYRE_TEST_RESOLVE:-}" ]; then awk -v n="$1" '$1 == n { print $2; exit }' "$VYRE_TEST_RESOLVE"; return 0; fi
  if command -v dig >/dev/null 2>&1; then dig +short +time=3 +tries=1 A "$1" @1.1.1.1 2>/dev/null | grep -E '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' | head -n 1; return 0; fi
  getent ahostsv4 "$1" 2>/dev/null | awk 'NR == 1 { print $1 }'
}

# dns_lines NAME: what the name needs, one short line each, checked against this machine's address. Says which one differs, and that a proxy in front is fine.
dns_lines() {
  _n=$1
  mine=""
  if [ "${VYRE_TEST_MODE:-0}" != 1 ] || [ -n "${VYRE_TEST_PUBLIC_IP:-}" ] || [ -n "${VYRE_TEST_ALLOW_NET:-}" ]; then mine=$(public_address); fi
  say "  Before people can open https://$_n, your DNS and firewall need three things:"
  say "    1. An A record for $_n that points to this machine${mine:+ ($mine)}."
  say "    2. An A record for a.$_n that points to the same address (artifacts open there)."
  say "    3. Ports 80 and 443 open to the internet (in the provider's firewall too). The certificate is fetched over port 80."
  if [ -z "$mine" ]; then say "  This machine's public address could not be read, so the records are not checked here."; return 0; fi
  for _h in "$_n" "a.$_n"; do
    got=$(resolve_a "$_h")
    if [ -z "$got" ]; then say "  !!  $_h has no A record yet. Create one that points to $mine."
    elif [ "$got" != "$mine" ]; then say "  ??  $_h points to $got; this machine's public address appears to be $mine. If a proxy or load balancer is in front, that is fine; if not, point the record at $mine."
    else say "  ok  $_h points to this machine ($mine)"
    fi
  done
}

# relay_words: what the relay is, and is not, for a server installed without the app's install line.
relay_words() {
  say "It connects outward to $RELAY. No port is open to the internet on this machine."
  say ""
  if grep -q '^VYRE_SETUP_CODE=' "$DIR/vyre.env" 2>/dev/null; then
    say "This server was installed with a one-time code from the Vyre app. Go back to the app: it finds this server and finishes the setup."
  else
    say "A server reached through the relay has no web address that a browser can open. The relay finds it only for the Vyre app (Mac or Windows) that made its install line."
    say "  - With the Vyre app: in the app choose Create a Space, then Team Space, then add a server. The app shows an install line with a one-time code. Run that line here, then carry on in the app."
    say "  - With only a browser: install with your own name instead: run this installer again with --domain vyre.example.com (docs/getting-started.md, \"A name for your server\")."
  fi
}

finish() {
  say ""
  if [ "$DRY" = 1 ]; then
    say "That is the whole plan. Nothing on this machine changed. Run it again without --dry-run when you are ready."
  else
    say "Vyre Server $REL_VERSION is running."
    if [ -n "$DOMAIN" ]; then say "Your Space will answer at https://$DOMAIN once the records below are right and its certificate is issued."
         dns_lines "$DOMAIN"
    elif [ -n "$RELAY" ]; then relay_words
    else say "Choose how people reach it: run the installer again with --domain NAME or --relay."
    fi
    case "${ENC_KIND:-$(enc_prior)}" in
      plain) say ""; say "Reminder: the data is NOT encrypted at rest (you chose --allow-plain-disk). vyre-server doctor says so until that changes." ;;
      provider) say ""; say "The data volume's encryption is your provider's, as you said. This server cannot check it." ;;
    esac
    # the link itself is a credential and stays out of this output (it can end up in a provisioning log): the owner asks for it
    if [ -f "$DATA_DIR/space/logs/claim-link.txt" ]; then say ""; say "To claim this Space as its owner, run: sudo vyre-server claim-link and open the link it prints (once, within 24 hours)."; fi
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
    if (: </dev/tty) 2>/dev/null; then die "not purged: you did not answer yes. Nothing was removed."; fi
    die "not purged, and nothing was removed: this installer cannot ask you to confirm because it is reading from a pipe. To confirm, add --yes:  ... | sudo sh -s -- --uninstall --purge --yes"
  fi
  if command -v systemctl >/dev/null 2>&1; then
    run systemctl disable --now vyre-server-update.timer || true
    run systemctl disable --now vyre-server-wish.timer || true
    run systemctl disable --now vyre-server.service || true
  fi
  if [ -x "$DIR/current/bin/vyre-server" ]; then run "$DIR/current/bin/vyre-server" stop || true; fi
  # Remove the containers while the release's compose file still exists (once the releases are gone nothing can name them); --purge also drops the volumes.
  if [ -f "$DIR/current/compose.server.yml" ] && [ -f "$DIR/compose.env" ] && command -v docker >/dev/null 2>&1; then
    down_flags="--remove-orphans"; [ "$PURGE" != 1 ] || down_flags="-v --remove-orphans"
    # shellcheck disable=SC2086
    run docker compose --project-directory "$DIR/current" --env-file "$DIR/compose.env" -f "$DIR/current/compose.server.yml" -f "$DIR/compose.override.yml" down $down_flags || true
  fi
  # A purge after an earlier plain uninstall has no compose file left: find what is left by the compose project label.
  if [ "$PURGE" = 1 ] && [ "$DRY" != 1 ] && command -v docker >/dev/null 2>&1; then
    proj=${COMPOSE_PROJECT_NAME:-vyre-server}
    for c in $(docker ps -aq --filter "label=com.docker.compose.project=$proj" 2>/dev/null); do docker rm -f "$c" >/dev/null 2>&1 || true; done
    for v in $(docker volume ls -q --filter "label=com.docker.compose.project=$proj" 2>/dev/null); do docker volume rm -f "$v" >/dev/null 2>&1 || true; done
  fi
  if [ "$PURGE" = 1 ] && [ "$DRY" != 1 ]; then purge_browser; fi
  for u in vyre-server.service vyre-server-update.service vyre-server-update.timer vyre-server-wish.service vyre-server-wish.timer; do
    if [ -f "$UNIT_DIR/$u" ] && grep -q "$MARK" "$UNIT_DIR/$u"; then run rm -f "$UNIT_DIR/$u"; fi
  done
  if [ -f "$BIN_DIR/vyre-server" ] && grep -q "$MARK" "$BIN_DIR/vyre-server"; then run rm -f "$BIN_DIR/vyre-server"; fi
  command -v systemctl >/dev/null 2>&1 && run systemctl daemon-reload || true
  bdir=$(cat "$DIR/backup-dir" 2>/dev/null || printf '%s/backups' "$DIR")
  if [ "$PURGE" = 1 ]; then
    d=$(cat "$DIR/data-dir" 2>/dev/null || printf '%s' "$DATA_DIR")
    # a data folder that is a volume's mount point cannot be removed (it is busy): its contents go, the folder stays
    if [ "$DRY" != 1 ] && command -v mountpoint >/dev/null 2>&1 && mountpoint -q "$d" 2>/dev/null; then
      run find "$d" -mindepth 1 -delete || die "could not empty $d; nothing more was removed. Check what holds it open."
      folder="the folder $d stays, because it is a separate volume's mount point, but it is empty"
    else
      run rm -rf "$d" || die "could not remove $d; nothing more was removed."
      folder="the data folder $d"
    fi
    case "$bdir" in "$DIR"/*|"$d"/*) ;; *) run rm -rf "$bdir" ;; esac
    run rm -rf "$DIR"
    say "Removed: the server's containers and Docker volumes (this Space's agents' browser sign-ins too), the Space's data ($folder), every backup in $bdir, the install folder $DIR, the vyre-server command and its systemd units."
    say "Not removed: the Docker images it pulled (docker image prune -a clears them), Docker itself, your DNS records, certificates issued for the name, and any backup you copied somewhere else."
  else
    run rm -rf "$DIR/releases" "$DIR/current" "$DIR/previous"
    say "Removed Vyre Server. The Space's data and backups stay in $(cat "$DIR/data-dir" 2>/dev/null || printf '%s' "$DATA_DIR") and $bdir."
  fi
}

node_own_data() { chown 1000:1000 "$DIR/data" 2>/dev/null || [ "${VYRE_TEST_MODE:-0}" = 1 ] || die "could not give the data folder to the server's user (uid 1000)."; }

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
  check_openssl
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
  case "$(uname -s)" in Linux) ;; *) [ "${VYRE_TEST_MODE:-0}" = 1 ] || die "this installer is for Linux; on a Mac run: curl -fsSL https://vyre.run/install-mac.sh | sh" ;; esac
  case "$(uname -m)" in x86_64|amd64|aarch64|arm64) ;; *) die "Vyre Server runs on x86_64 and arm64; this machine is $(uname -m)." ;; esac
  is_root || die "run this as root (for example: curl -fsSL https://vyre.run/install.sh | sudo sh)."
  if [ "$UNINSTALL" = 1 ] && [ "$ROLE" = compute ]; then node_uninstall; return 0; fi
  if [ "$UNINSTALL" = 1 ]; then uninstall; return 0; fi
  if [ "$ROLE" = compute ]; then compute_main; return 0; fi
  say "Installing Vyre Server on this machine. It checks the download against Vyre's signature before installing anything."
  need_tools
  check_openssl
  check_encrypted "$DATA_DIR"
  check_space "$DATA_DIR"
  need_docker
  fetch_release
  unpack_release
  write_config
  link_current
  write_units
  userns_setting
  pull_images
  start_stack
  wait_green
  finish
}

if [ "${VYRE_SOURCE_ONLY:-0}" != 1 ]; then main "$@"; fi
