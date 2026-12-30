// Claude signed in on the server by Claude Code itself (ticket 732): each person has one folder under VYRE_SIGNINS_DIR where Claude Code keeps its own sign-in file. Vyre never opens that file. It only
// looks whether it is there, names the folder to Claude Code, and removes it. A server without the variable has no such folder and signs in as before.
import fs from "node:fs";
import path from "node:path";

/** The field an account carries instead of a token. Its value is not a secret and is never used to find the folder: the folder comes from who is asking. */
export const SERVER_SIGNIN_FIELD = "server_signin";
/** The fill puts the field here; the engine launcher takes it out and points Claude Code at the asker`s own folder. */
export const SERVER_SIGNIN_MARK = "claude-on-server";
export const SERVER_SIGNIN_ENV = "VYRE_SERVER_SIGNIN";
/** What Claude Code reads: the folder it keeps only its sign-in in. Histories and settings stay in its config folder. */
export const CLAUDE_STORE_ENV = "CLAUDE_SECURESTORAGE_CONFIG_DIR";
const FILE = ".credentials.json";

let program: () => string = () => "claude";
/** The engine says where the Claude Code program is (it may be Vyre`s own copy); the host, which may not import the engine, asks here. */
export const setClaudeProgram = (find: () => string): void => void (program = find);
export const claudeProgram = (): string => program();

export const signinsDir = (env: Record<string, string | undefined> = process.env): string | null => {
  const dir = env["VYRE_SIGNINS_DIR"];
  return dir && path.isAbsolute(dir) ? dir : null;
};

/** One person`s folder. The name is the person`s id written in hex, so no id can name a path. */
export const signinFolder = (root: string, person: string): string =>
  path.join(root, Buffer.from(person, "utf8").toString("hex"));

export function openSigninFolder(root: string, person: string): string {
  const dir = signinFolder(root, person);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export const hasSigninFile = (dir: string): boolean => fs.existsSync(path.join(dir, FILE));

/** Has this person a Claude sign-in on the machine this runs on? */
export const signedInHere = (person: string, env: Record<string, string | undefined> = process.env): boolean => {
  const root = signinsDir(env);
  return root !== null && hasSigninFile(signinFolder(root, person));
};

export const removeSigninFolder = (root: string, person: string): void =>
  fs.rmSync(signinFolder(root, person), { recursive: true, force: true });
