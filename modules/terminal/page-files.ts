// The files of a page an agent made, for its look at it (beta 22; guard's conditions 7kh57vf7). Read inside the agent's workspace by a small node program that runs as the agent's own user, or as the
// person the agent acts for, so the file system decides what may be read. It takes the page's folder only: no hidden names, no links, only plain files, and never more than the limits.
import type { AskerPlace } from "./asker.ts";
import { askerPlaceFor } from "./handlers/sessions.ts";
import { boundWorkspaces } from "./impl.ts";
import { ensure as ensureTerminalTables } from "./projections.ts";
import { WORKSPACE_HOME } from "./workspace.ts";
import type { WorkspaceManager } from "./workspace.ts";
import type { TermCtx } from "./projections.ts";

export const PAGE_LIMITS = { files: 500, bytes: 8 * 1024 * 1024 };

/** `node -e PAGE_READER -- <path> <max files> <max bytes>`: prints {files: {path: base64}, entry} or {error}. */
export const PAGE_READER = `
const fs = require("node:fs"), p = require("node:path");
const [given, maxFiles, maxBytes] = process.argv.slice(1);
const out = (o) => process.stdout.write(JSON.stringify(o));
const hidden = (s) => s.split("/").some((n) => n.startsWith("."));
let total = 0, seen = 0, count = 0;
const files = Object.create(null);
function read(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    // a folder on the way can be swapped for a link while we read: what was really opened must be the very path asked for
    if (!st.isFile() || fs.readlinkSync("/proc/self/fd/" + fd) !== file) return null;
    if (total + st.size > Number(maxBytes)) throw "too_big";
    const b = fs.readFileSync(fd);
    total += b.length;
    if (total > Number(maxBytes)) throw "too_big";
    return b.toString("base64");
  } finally { fs.closeSync(fd); }
}
function walk(root, rel) {
  for (const e of fs.readdirSync(p.join(root, rel), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    if (++seen > Number(maxFiles) * 4) throw "too_many";
    const r = rel ? rel + "/" + e.name : e.name;
    try {
      if (e.isDirectory()) walk(root, r);
      else if (e.isFile() && files[r] === undefined) {
        if (count >= Number(maxFiles)) throw "too_many";
        const data = read(p.join(root, r));
        if (data !== null) { files[r] = data; count++; }
      }
    } catch (x) { if (typeof x === "string") throw x; }
  }
}
try {
  const home = process.env.HOME || "";
  let path = given === "~" ? home : given.startsWith("~/") ? p.join(home, given.slice(2)) : given;
  if (!p.isAbsolute(path)) {
    if (!p.isAbsolute(home) || home === "/") throw "not_found";
    path = p.join(home, path);
  }
  path = p.resolve(path);
  if (fs.lstatSync(path).isDirectory()) path = p.join(path, "index.html");
  if (fs.lstatSync(path).isSymbolicLink()) throw "link";
  const root = fs.realpathSync(p.dirname(path));
  const entry = p.basename(path);
  if (root === "/" || hidden(root) || hidden(entry)) throw "hidden";
  if (!/\\.html?$/i.test(entry)) throw "not_html";
  const data = read(p.join(root, entry));
  if (data === null) throw "not_found";
  files[entry] = data; count++;
  walk(root, "");
  out({ files, entry });
} catch (x) {
  out({ error: typeof x === "string" ? x : x && x.code === "EACCES" ? "not_allowed" : "not_found" });
}
`;

const SAID: Record<string, string> = {
  not_found: "There is no page file there.",
  not_allowed: "You may not read that file.",
  link: "That is a link to another file. Give the file itself.",
  hidden: "A page in a hidden folder can not be looked at. Put it in an ordinary folder.",
  not_html: "Only an HTML page can be looked at. Give the .html file or its folder.",
  too_big: "The page's folder is too big to look at. Put the page and what it needs in a folder of its own.",
  too_many: "The page's folder has too many files. Put the page and what it needs in a folder of its own.",
};
const refuse = (code: string, message: string, reason: string): never => {
  throw Object.assign(new Error(message), { error: { code, message, details: { reason } } });
};

export interface PageFiles {
  files: Record<string, string>;
  entry: string;
}

/** The page at `path` in the agent's workspace, read as the agent or as the person it acts for (`person`, "" for nobody). */
export async function readPage(
  ctx: TermCtx,
  a: { agentId: string; person: string; path: string },
  manager: Pick<WorkspaceManager, "exec"> | null = boundWorkspaces(),
): Promise<PageFiles> {
  if (manager === null)
    return refuse("provider.unavailable", "This agent has no computer of its own here, so it can not look at a page.", "no_workspace");
  // FAIL CLOSED: for a person, whose files these are must be decided; without the way to ask, nothing is read (never the agent's home in their place)
  if (a.person.startsWith("usr_") && ctx.call === undefined)
    return refuse("provider.unavailable", "Could not open the page. Try again.", "no_asker");
  ensureTerminalTables(ctx.db);
  const place: AskerPlace | undefined = await askerPlaceFor(ctx, a.agentId, a.person);
  const argv = ["node", "-e", PAGE_READER, "--", a.path, String(PAGE_LIMITS.files), String(PAGE_LIMITS.bytes)];
  const r = await manager.exec(
    a.agentId,
    argv,
    place === undefined ? { env: { HOME: WORKSPACE_HOME } } : { env: place.env, user: place.uid },
  );
  let got: { files?: Record<string, string>; entry?: string; error?: string } = {};
  try {
    got = JSON.parse(r.stdout) as typeof got;
  } catch {
    return refuse("provider.unavailable", "Could not read the page. Try again.", "unreadable");
  }
  if (got.files === undefined || got.entry === undefined)
    return refuse("validation.bad_input", SAID[got.error ?? ""] ?? "There is no page file there.", got.error ?? "not_found");
  return { files: got.files, entry: got.entry };
}
