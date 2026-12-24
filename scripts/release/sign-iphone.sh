#!/usr/bin/env bash
# Signs an iPhone app that was built without a key, and packs it as an .ipa. Runs in the only job that holds the certificate: it builds nothing and runs nothing from the app or its packages.
#   sign-iphone.sh <Vyre.app> <profile.mobileprovision> <signing identity> <out.ipa>
set -euo pipefail
app="$1"; profile="$2"; identity="$3"; out="$4"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/Payload"
cp -R "$app" "$work/Payload/"
target="$work/Payload/$(basename "$app")"
bundle=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$target/Info.plist")

# what the app may do comes from Apple's profile, never from the build
security cms -D -i "$profile" > "$work/profile.plist"
/usr/libexec/PlistBuddy -x -c "Print :Entitlements" "$work/profile.plist" > "$work/entitlements.plist"
appid=$(/usr/libexec/PlistBuddy -c "Print :application-identifier" "$work/entitlements.plist")
# our team and the whole app id: a part of one ("app", "vyre.app") is not the app
[ "$appid" = "SC8RPNCZNL.$bundle" ] || { echo "the profile is for $appid, the app is $bundle" >&2; exit 1; }
[ "$(/usr/libexec/PlistBuddy -c "Print :get-task-allow" "$work/entitlements.plist" 2>/dev/null || echo false)" = false ] || { echo "this is a development profile: a debugger could attach to the app" >&2; exit 1; }
# the profile grants a wildcard keychain group; the app gets only its own
if /usr/libexec/PlistBuddy -c "Print :keychain-access-groups" "$work/entitlements.plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c "Delete :keychain-access-groups" -c "Add :keychain-access-groups array" -c "Add :keychain-access-groups:0 string $appid" "$work/entitlements.plist"
fi

cp "$profile" "$target/embedded.mobileprovision"
# anything inside the app is signed before the app around it
if [ -d "$target/Frameworks" ]; then
  for f in "$target/Frameworks"/*; do [ -e "$f" ] && codesign --force --sign "$identity" "$f"; done
fi
codesign --force --sign "$identity" --entitlements "$work/entitlements.plist" "$target"
codesign --verify --strict "$target"
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
(cd "$work" && zip -qry "$out" Payload)
