// Sign-in files a crash left behind. They are removed when an engine ends (credential-files.ts), but a power cut or a hard stop ends Vyre before that, and the file stays in the clear on the disk.
// This finds them by name and only by name: what Vyre wrote down when it placed them, and the names every version before that list used. A file a live engine runs on is never one of them.
import fs from "node:fs";
import path from "node:path";
import { inUse, readPlain, readPlaced, wipe, writePlaced } from "./credential-files.ts";
import { idOfSegment, layoutRoots } from "./sandbox.ts";

/** Where the sign-ins went before Vyre wrote down what it placed (1.0). */
const KNOWN = [".codex/auth.json", ".grok/auth.json", ".claude/.credentials.json"] as const;

export interface LeftSignin {
  person: string;
  /** The files of one sign-in: path in the engine's home to text, null for one that is not readable. */
  files: Record<string, string | null>;
  /** The number of the sign-in they were placed for; "" when two sign-ins ran on them; absent for files an earlier version placed. */
  signinNo?: string;
  /** Overwrite and remove them, unless an engine has started on them meanwhile. Answers whether they are gone. */
  clear(): boolean;
}

const climbs = (rel: string): boolean =>
  rel === "" || rel.includes("\0") || rel.split("/").some((s) => s === "" || s === "." || s === "..");

/** The file, when it lies in the home itself: a folder on the way that is a link leads out of it, and nothing there is Vyre's to clear. */
function inHome(home: string, rel: string): string | null {
  if (climbs(rel)) return null;
  const p = path.join(home, rel);
  try {
    if (fs.realpathSync(path.dirname(p)) !== path.dirname(p)) return null;
    fs.lstatSync(p);
    return p;
  } catch {
    return null; // no such file
  }
}

export function leftSignins(dataDir: string): LeftSignin[] {
  let scratch: string, people: string[];
  try {
    scratch = fs.realpathSync(path.join(dataDir, layoutRoots().scratch));
    people = fs.readdirSync(scratch);
  } catch {
    return []; // no engine ever ran here
  }
  const out: LeftSignin[] = [];
  for (const seg of people) {
    const person = idOfSegment(dataDir, "person", seg);
    const home = path.join(scratch, seg, "home");
    if (person === null) continue;
    // one sign-in keeps its files in one folder of the home (.codex, .grok)
    const groups = new Map<string, string[]>();
    const placed = readPlaced(home);
    for (const rel of new Set([...Object.keys(placed), ...KNOWN])) {
      const p = inHome(home, rel);
      if (p === null || inUse(p)) continue;
      const top = rel.split("/")[0]!;
      groups.set(top, [...(groups.get(top) ?? []), rel]);
    }
    for (const names of groups.values()) {
      const paths = names.map((rel) => path.join(home, rel));
      const numbers = new Set(names.map((rel) => placed[rel]));
      const signinNo = numbers.size === 1 ? [...numbers][0] : "";
      out.push({
        person,
        ...(signinNo === undefined ? {} : { signinNo }),
        files: Object.fromEntries(names.map((rel, i) => [rel, readPlain(paths[i]!)])),
        clear() {
          if (paths.some(inUse)) return false;
          for (const [i, p] of paths.entries()) if (inHome(home, names[i]!) !== null) wipe(p);
          if (paths.some((p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined)) return false;
          writePlaced(home, Object.fromEntries(Object.entries(readPlaced(home)).filter(([rel]) => !names.includes(rel))));
          return true;
        },
      });
    }
  }
  return out;
}
