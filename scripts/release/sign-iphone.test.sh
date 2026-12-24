#!/usr/bin/env bash
# What sign-iphone.sh must refuse, tried with a made-up app and made-up profiles. Needs a Mac and no key: the signature is ad hoc.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=made-up -keyout k.pem -out c.pem 2>/dev/null
mkdir Vyre.app
printf 'int main(void){return 0;}' > m.c
cc m.c -o Vyre.app/Vyre
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string ai.vyre.app" -c "Add :CFBundleExecutable string Vyre" Vyre.app/Info.plist >/dev/null

# profile <file> <app id> <get-task-allow>
profile() {
  cat > p.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Entitlements</key><dict>
<key>application-identifier</key><string>$2</string>
<key>get-task-allow</key><$3/>
<key>keychain-access-groups</key><array><string>SC8RPNCZNL.*</string></array>
</dict></dict></plist>
PLIST
  openssl smime -sign -binary -nodetach -outform der -signer c.pem -inkey k.pem -in p.plist -out "$1"
}

refused() {
  profile bad.mobileprovision "$2" "$3"
  if bash "$here/sign-iphone.sh" Vyre.app bad.mobileprovision - bad.ipa >/dev/null 2>why; then echo "signed with $1: it must refuse" >&2; exit 1; fi
  grep -q "$4" why || { echo "$1 was refused for another reason:" >&2; cat why >&2; exit 1; }
}
refused "another app's profile" SC8RPNCZNL.ai.other.app false "the profile is for"
refused "a profile for a part of our id" SC8RPNCZNL.app false "the profile is for"
refused "another team's profile" OTHERTEAM1.ai.vyre.app false "the profile is for"
refused "a development profile" SC8RPNCZNL.ai.vyre.app true "development profile"

profile good.mobileprovision SC8RPNCZNL.ai.vyre.app false
bash "$here/sign-iphone.sh" Vyre.app good.mobileprovision - good.ipa
unzip -q good.ipa -d out
codesign -d --entitlements - --xml out/Payload/Vyre.app > got.plist 2>/dev/null
grep -q "SC8RPNCZNL\.ai\.vyre\.app" got.plist || { echo "the signed app does not carry its own id" >&2; exit 1; }
if grep -q "SC8RPNCZNL\.\*" got.plist; then echo "the signed app kept the wildcard keychain group" >&2; exit 1; fi
echo "sign-iphone.sh: refuses what it must"
