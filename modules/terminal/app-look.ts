// What an app or a program on a computer offers, asked of the computer itself: its version, its own commands, the words it can be scripted with, the files and links it opens.
// It reads what the system already knows about every program. No program is named here, none is opened, and nothing is changed. The name goes in a setting, never into the command.
import type { Machine } from "./device-files.ts";

/** The most that comes back: a list of every app is a few thousand letters. */
const MOST = 12_000;

const LOOK = String.raw`# What does a program on this computer offer? Reads only, opens nothing, knows no program by name.
# VYRE_APP = a name as the person says it. Empty = the names of what is here. VYRE_HOME = their own folder (a clean command has none).
q=$VYRE_APP; HOME=$VYRE_HOME
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/bin:$HOME/.cargo/bin"
low() { printf %s "$1" | tr 'A-Z' 'a-z'; }
row() { [ -n "$2" ] && printf '%s: %s\n' "$1" "$2"; }
join() { sort -u | head -$1 | tr '\n' ',' | sed 's/,$//;s/,/, /g'; }
want=$(low "$q")
os=$(uname -s)
commands() { # commands of that name, and ones that start with it
  dash=$(printf %s "$want" | tr ' ' '-')
  { printf '%s\n' "$exact"; command -v "$(printf %s "$want" | tr -d ' ')"; IFS=:; for d in $PATH; do ls -1 "$d" 2>/dev/null | grep -i "^$dash" | sed "s#^#$d/#"; done; } 2>/dev/null | grep . | awk -F/ '!s[$NF]++' | head -12 | tr '\n' ',' | sed 's/,$//;s/,/, /g'
}
apps() {
  if [ "$os" = Darwin ]; then
    for d in /Applications /Applications/* /System/Applications /System/Applications/Utilities /System/Library/CoreServices/Applications "$HOME/Applications"; do
      case $d in *.app) continue;; esac; [ -d "$d" ] && find "$d" -maxdepth 1 -name '*.app' 2>/dev/null; done | sort -u
  else
    for d in /usr/share/applications /usr/local/share/applications "$HOME/.local/share/applications" /var/lib/flatpak/exports/share/applications /var/lib/snapd/desktop/applications; do
      [ -d "$d" ] && find "$d" -name '*.desktop' 2>/dev/null; done
  fi
}
name() { if [ "$os" = Darwin ]; then basename "$1" .app; else sed -n 's/^Name=//p' "$1" | head -1; fi; }
if [ -z "$q" ]; then apps | while IFS= read -r a; do name "$a"; done | join 400; echo; exit 0; fi
exact=$(command -v "$(printf %s "$want" | tr ' ' '-')" 2>/dev/null)
named() { if [ "$os" = Darwin ]; then apps | awk -F/ '{n=$NF; sub(/\.app$/,"",n); print n "\t" $0}'; else apps | while IFS= read -r a; do printf '%s\t%s\n' "$(name "$a")" "$a"; done; fi; }
# the same name first, then one that starts with it, then one that has it somewhere; a command of exactly that name beats the last two
list=$(named | WANT=$want EXACT=$exact awk -F'\t' '{w=ENVIRON["WANT"]; n=tolower($1); f=tolower($2); sub(/.*\//,"",f); r=(n==w)?0:(index(n,w)==1)?1:index(n,w)?2:index(f,w)?3:9; if(r<9&&!(r&&ENVIRON["EXACT"]!="")) print r "\t" $2}' | sort | cut -f2-)
near=$([ -n "$exact" ] && named | WANT=$want awk -F'\t' '{n=tolower($1); if(n!=ENVIRON["WANT"]&&index(n,ENVIRON["WANT"])) print $1}' | head -6)
if [ -z "$list$exact" ] && [ "$os" = Darwin ]; then list=$(mdfind "kMDItemContentType == 'com.apple.application-bundle' && kMDItemDisplayName == '*$(printf %s "$q" | tr -d "'\"*\\")*'cd" 2>/dev/null | head -5); fi
one=$(printf '%s\n' "$list" | head -1)
if [ -n "$one" ] && [ "$os" = Darwin ]; then
  p="$one/Contents/Info.plist"; c="$one/Contents"
  get() { plutil -extract "$1" raw -o - "$p" 2>/dev/null; }
  within() { /usr/libexec/PlistBuddy -c "Print :$1" "$p" 2>/dev/null | awk -v k="$2" '$1==k&&/Array/{on=1;next} on&&/}/{on=0} on{sub(/^ +/,"");print}'; }
  row app "$(name "$one") $(v=$(get CFBundleShortVersionString); echo "$v")"
  row where "$one"
  row running "$(pgrep -f "^$one/Contents/MacOS/" >/dev/null && echo yes || echo no)"
  row "own programs" "$(find "$c/MacOS" "$c/SharedSupport/bin" "$c/Resources/bin" "$c/Resources/app/bin" -maxdepth 1 -type f -perm +111 2>/dev/null | join 12)"
  sdef=$(find "$c/Resources" -maxdepth 1 -name '*.sdef' 2>/dev/null | head -1)
  if [ -n "$sdef" ]; then row "script words (osascript)" "$(grep -o '<command [^>]*name="[^"]*"' "$sdef" | sed 's/.*name="//;s/"$//' | join 60)"
  elif [ "$(get NSAppleScriptEnabled)" = true ]; then row "script words (osascript)" "yes, the app does not list them"; fi
  [ -e "$c/Resources/Metadata.appintents" ] && row "shortcut actions" yes
  row "opens or saves" "$({ within CFBundleDocumentTypes CFBundleTypeExtensions; within CFBundleDocumentTypes LSItemContentTypes; } | join 40)"
  row "links" "$(within CFBundleURLTypes CFBundleURLSchemes | sed 's/$/:/' | join 20)"
elif [ -n "$one" ]; then
  key() { sed -n "s/^$1=//p" "$one" | head -1; }
  row app "$(name "$one")"; row where "$one"; row "starts with" "$(key Exec)"
  row "opens or saves" "$(key MimeType | tr ';' '\n' | grep -v x-scheme-handler | grep . | join 40)"
  row links "$(key MimeType | tr ';' '\n' | sed -n 's#x-scheme-handler/##p' | sed 's/$/:/' | join 20)"
fi
row commands "$(commands)"
more=$(printf '%s\n' "$list" | sed 1d | head -6 | while IFS= read -r a; do [ -n "$a" ] && name "$a"; done; printf '%s\n' "$near"); row "also here" "$(printf '%s\n' "$more" | grep . | join 6)"
if [ -z "$one" ] && [ -z "$(commands)" ]; then echo "Nothing by that name is on this computer."; fi`;

/** The answer as lines "what: value". Without a name: the names of the apps that are there. */
export async function lookAtApp(m: Machine, name: string, signal: AbortSignal): Promise<string> {
  const parts: string[] = [];
  await m.run({ command: LOOK, cwd: m.home, env: { VYRE_APP: name.trim(), VYRE_HOME: m.home }, clean: true, signal, onData: (t) => parts.push(t) });
  const text = parts.join("").trim();
  return text.length > MOST ? `${text.slice(0, MOST)}\n(there is more: ask for one by its name)` : text;
}
