// Which CLI engine programs are installed on the computer a turn runs on, and what to tell the person when one is not. The engine's PATH is the one it is started with (sandbox-default.ts enginePath):
// the usual install folders and ~/.local/bin are on it, so a Claude Code in ~/.local/bin counts, and last Vyre's own engines folder (engine-install.ts), where Vyre installs what is missing.
import fs from "node:fs";
import path from "node:path";
import { enginePath } from "./sandbox-default.ts";
import { engines, ownedProgramDirs } from "./engine-install.ts";
import { ENGINE_PINS } from "./engine-pins.ts";

export interface NodeCliEnv {
  PATH?: string | undefined;
  HOME?: string | undefined;
}
export interface NodeCliProbe {
  platform?: NodeJS.Platform;
  env?: NodeCliEnv;
  exists?: (p: string) => boolean;
  bwrapPaths?: readonly string[];
  /** Vyre's engines folder to look in last (null: none). Default: the folder of this process's installer, when it has one. */
  enginesRoot?: string | null;
}

/** The folders of Vyre's own engines a lookup ends with, for this probe. */
export function ownedDirs(o: NodeCliProbe = {}): string[] {
  const root = o.enginesRoot !== undefined ? o.enginesRoot : (engines()?.root ?? null);
  return root === null ? [] : ownedProgramDirs(root);
}

/** The second program an engine looks for in its own folder, from the pins (Codex has one). */
const helperOf = (name: string): string | undefined =>
  Object.hasOwn(ENGINE_PINS, name)
    ? Object.values(ENGINE_PINS[name as keyof typeof ENGINE_PINS].builds).find((b) => b.helper)?.helper?.program
    : undefined;

/**
 * Is this program without the helper it cannot work without? Codex looks beside its own real file, wherever a link to it lies. npm's `codex` is a script that starts the program in its package, which brings
 * the helper (seen in 0.160 to 0.180), and Homebrew's link leads to a folder with both: so only a program copied by hand, or an older copy of Vyre's own, is passed over. What cannot be read is left alone.
 */
function lacksHelper(name: string, found: string, exists: (p: string) => boolean): boolean {
  const helper = helperOf(name);
  if (helper === undefined) return false;
  let real = found;
  let script = false;
  try {
    real = fs.realpathSync(found);
    const fd = fs.openSync(real, "r");
    try {
      const head = Buffer.alloc(2);
      fs.readSync(fd, head, 0, 2, 0);
      script = head.toString("latin1") === "#!";
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false; // not readable here (another computer's path in a test, a program only root may read)
  }
  return !script && !exists(path.join(path.dirname(real), `${helper}${found.endsWith(".exe") ? ".exe" : ""}`));
}

/** Find a program on the PATH an engine is started with. A Codex without its helper is not one: Vyre's own copy is taken, or installed. */
export function findProgram(name: string, o: NodeCliProbe = {}): string | null {
  const exists =
    o.exists ??
    ((p: string): boolean => {
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  // Windows starts only a program whose name ends in .exe without a shell (a .cmd shim from npm needs one, and is never run that way): Vyre's own copy is claude.exe, codex.exe, grok.exe
  const file = platform === "win32" ? `${name}.exe` : name;
  for (const dir of enginePath(
    env,
    env.HOME ?? "/",
    platform,
    o.exists ?? fs.existsSync,
    undefined,
    ownedDirs(o),
  ).split(path.delimiter)) {
    const p = path.join(dir, file);
    if (dir !== "" && exists(p) && !lacksHelper(name, p, exists)) return p;
  }
  return null;
}

/** Is this path one of Vyre's own engines? Such a program is started by its full path: a sandbox's PATH (bwrap's is fixed) does not hold the engines folder. */
export function isOwned(found: string, o: NodeCliProbe = {}): boolean {
  return ownedDirs(o).some((d) => path.dirname(found) === d);
}

/** The program each CLI driver starts. A driver that is not here (an API driver) needs no program. */
export const CLI_PROGRAM: Readonly<Record<string, string>> = { claude_code: "claude", codex: "codex", grok: "grok" };
/** What each program is called to a person. */
export const CLI_NAME: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", grok: "Grok" };
/** The program a connected provider's sign-in runs on (the Vault's provider keys, modules/vault/providers/*.json). An API key runs on Vyre's own API driver and needs no program. */
export const PROGRAM_OF_PROVIDER: Readonly<Record<string, string>> = {
  "claude-code": "claude",
  codex: "codex",
  grok: "grok",
};
