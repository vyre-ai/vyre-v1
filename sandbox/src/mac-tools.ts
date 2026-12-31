// Where a Mac keeps git, make, clang and Apple's python. /usr/bin/git and the others are only doors: they start the real program from the developer folder this Mac has chosen (xcode-select), which is
// Xcode under any name or the small Command Line Tools. An engine may read that folder and never change it.
import fs from "node:fs";
import path from "node:path";

const overlaps = (a: string, b: string): boolean => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};

/** The place a path really is, or null when it is not there. */
function there(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** What `xcode-select -p` would say: the chosen folder, else Xcode where it normally is, else the Command Line Tools. */
function chosen(root: string): string | null {
  const linked = there(`${root}/var/db/xcode_select_link`);
  if (linked) return linked;
  return there(`${root}/Applications/Xcode.app/Contents/Developer`) ?? there(`${root}/Library/Developer/CommandLineTools`);
}

/**
 * The folders and files an engine needs to read for Apple's developer tools, or none. Only the two shapes Apple ships are taken, by their real place, and never one that touches a closed folder: these
 * are opened after the closing, so a link that led into Vyre's data would open it. `root` is for tests.
 */
export function macDeveloperTools(closed: readonly string[], root = ""): string[] {
  const dir = chosen(root);
  if (dir === null) return [];
  const app = /^(.+\.app\/Contents)\/Developer$/.exec(dir)?.[1];
  if (!app && dir !== there(`${root}/Library/Developer/CommandLineTools`)) return [];
  // the whole Contents: Developer alone loads libraries from the folder beside it
  const tools = app ?? dir;
  if (closed.some((c) => overlaps(tools, c) || overlaps(tools, there(c) ?? c))) return [];
  // whether Xcode's licence was accepted: without it every tool stops with "You have not agreed to the Xcode license"
  const licence = path.posix.join(root || "/", "Library/Preferences/com.apple.dt.Xcode.plist");
  return app && fs.existsSync(licence) ? [tools, licence] : [tools];
}

/** What is a program in a Homebrew prefix or /usr/local. The rest there is what the programs keep: databases in var, settings and passwords in etc. Of etc only what a program needs to start and to trust a server. */
export const MAC_PROGRAMS: readonly string[] = ["/opt/homebrew", "/usr/local"].flatMap((prefix) =>
  ["bin", "sbin", "lib", "libexec", "include", "share", "opt", "Cellar", "Caskroom", "Frameworks", "Library", "Homebrew", "etc/openssl@3", "etc/openssl@1.1", "etc/ca-certificates", "etc/gitconfig"].map(
    (d) => `${prefix}/${d}`,
  ),
);
