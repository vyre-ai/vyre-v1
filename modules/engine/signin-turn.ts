// A turn that runs on Claude's sign-in on the server (ticket 732). The launch is changed here: Claude Code is pointed at the asker's own folder, its commands go through the second wall, its own read and
// edit tools are refused the folder, and its plugins are the safe copy. Anything missing refuses the turn.
import fs from "node:fs";
import { LaunchError } from "../../agent/src/drivers/cli/launcher.ts";
import { CLAUDE_STORE_ENV, SERVER_SIGNIN_ENV, hasSigninFile, signinFolder, signinsDir } from "../../lib/claude-signin.ts";
import { safePluginDir } from "./signin-plugins.ts";

/** Where the server image puts the second wall (images/vyred/Dockerfile): root's, read only, and seen inside the first wall like the rest of /usr. */
export const SIGNIN_WALL = "/usr/local/lib/vyre/signin-wall";

export interface SigninTurn {
  env: Record<string, string>;
  argv: readonly string[];
  /** The person's folder, which the first wall shows to this process. */
  folder: string;
  /** Removes the plugin copies. */
  end(): void;
}

/** Null when the turn does not use the server's sign-in. `person` is whoever's work folder the program runs in, which is who asked. */
export function signinTurn(
  env: Readonly<Record<string, string>>,
  argv: readonly string[],
  person: string | undefined,
  o: { wall?: string; root?: string | null } = {},
): SigninTurn | null {
  if (env[SERVER_SIGNIN_ENV] === undefined) return null;
  const root = o.root === undefined ? signinsDir() : o.root;
  const wall = o.wall ?? SIGNIN_WALL;
  const no = (message: string): never => {
    throw new LaunchError("engine.account_unavailable", message);
  };
  if (!root || !fs.existsSync(wall)) no("This server cannot use a Claude sign-in yet. Add an API key in AI accounts.");
  if (!person || !hasSigninFile(signinFolder(root as string, person)))
    no("Sign in to Claude again in AI accounts.");
  // A hook written as a program with arguments does not go through the second wall (seen with Claude Code 2.1.358), so a folder's own settings, skills and agents must not be loaded at all.
  const loads = argv.flatMap((a, i) => (a === "--setting-sources" ? [argv[i + 1]] : []));
  if (loads.length === 0 || loads.some((v) => v !== "")) no("This chat could not be kept apart from the sign-in, so it did not start.");
  const folder = fs.realpathSync(signinFolder(root as string, person as string));
  const { [SERVER_SIGNIN_ENV]: _mark, ...rest } = env;
  const made: string[] = [];
  const end = (): void => {
    for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  };
  const out = [...argv];
  try {
    for (let i = 0; i < out.length - 1; i++)
      if (out[i] === "--plugin-dir") {
        out[i + 1] = safePluginDir(out[i + 1] as string);
        made.push(out[i + 1] as string);
      }
  } catch {
    end();
    no("The plugins could not be made safe for this sign-in, so the chat did not start.");
  }
  // every person's folder, by both names the root may have
  const shut = [...new Set([root as string, fs.realpathSync(root as string)])].flatMap((r) => [`Read(/${r}/**)`, `Edit(/${r}/**)`]);
  const at = out.indexOf("--disallowedTools");
  if (at >= 0) out.splice(at + 1, 0, ...shut);
  else out.push("--disallowedTools", ...shut);
  return { env: { ...rest, [CLAUDE_STORE_ENV]: folder, CLAUDE_CODE_SHELL_PREFIX: wall }, argv: out, folder, end };
}
