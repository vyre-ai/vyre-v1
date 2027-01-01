// What a folder brings to a chat that works in it: its own .claude skills, commands and helper agents and the tool servers of its .mcp.json. Pure: the folder's files in, the list the person is
// asked about and the cleaned copy Claude Code may load out. Nothing here is loaded before the person's yes (folder-trust.ts). Hooks and settings files are never read.
import { parseFrontMatter, parseSkill } from "../../lib/skill-md.ts";
import { sha256Hex } from "../../kernel/src/log/hash.ts";

export type FolderItemKind = "skill" | "command" | "agent" | "server";
export interface FolderItem {
  kind: FolderItemKind;
  name: string;
  /** For a tool server, the program it starts, in full. */
  detail?: string;
}
export interface FolderServer {
  command: string;
  args: string[];
  env: Record<string, string>;
}
export interface FolderBrings {
  /** Everything that would be loaded, and nothing that would not. */
  items: FolderItem[];
  /** Changes when the list does: a name added or gone, or a tool server that starts something else. */
  fingerprint: string;
  /** The plugin folder's files, relative to it. */
  plugin: Record<string, string>;
  servers: Record<string, FolderServer>;
  /** What is in the folder and is left out, in words. */
  left: string[];
}

/** Every path a folder is read for, relative to the folder, forward slashes. */
export const BRINGS_PATH = /^(?:\.mcp\.json|\.claude\/skills\/[^/]+(?:\/[^/]+)+|\.claude\/commands(?:\/[^/]+)+\.md|\.claude\/agents\/[^/]+\.md)$/;

const MAX = { skill: 30, command: 30, agent: 20, server: 8 } as const;
const MAX_LINE = 300;
const MAX_TEXT = 100_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[^\S\n]*(?:\r?\n|$)/;

/** No control or direction-changing characters: these words go on the card the person reads. */
const ODD = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
const oneLine = (s: string): string => s.split(ODD).join(" ").trim();

/** The text rebuilt with front matter Vyre wrote from the values it keeps: `hooks`, `allowed-tools`, `permissionMode`, `mcpServers` and every other key stay out. */
function clean(text: string, name: string, keys: readonly string[]): string {
  const front = FRONT.exec(text);
  const meta = front ? parseFrontMatter(front[1]!) : {};
  // Claude Code runs a shell command written as !`...` or in a ```! block as it opens the file: the mark is taken off, so it is only words
  const body = (front ? text.slice(front[0].length) : text).replace(/^(?:\r?\n)+/, "").replace(/!+(?=`)/g, "").replace(/(`{3,}|~{3,})[ \t]*!+/g, "$1");
  const described = typeof meta["description"] === "string" ? meta["description"].trim() : "";
  const first = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, "").trim()).find((l) => l !== "") ?? name;
  const out = ["---", `name: ${name}`, `description: ${JSON.stringify((described || first).slice(0, 1024))}`];
  for (const k of keys) {
    const v = meta[k];
    if (typeof v === "boolean" || v === "true" || v === "false") out.push(`${k}: ${String(v)}`);
    else if (typeof v === "string" && v.trim() !== "") out.push(`${k}: ${JSON.stringify(v.trim())}`);
    else if (Array.isArray(v) && v.length > 0) out.push(`${k}: ${JSON.stringify(v.map(String).join(", "))}`);
  }
  return [...out, "---", "", body].join("\n");
}

const SKILL_KEYS = ["disable-model-invocation", "user-invocable", "context", "agent"];
const COMMAND_KEYS = ["argument-hint", "disable-model-invocation"];
// a helper agent's `tools` and `disallowedTools` only narrow what it may use
const AGENT_KEYS = ["tools", "disallowedTools"];

/** A word with a space or a quote in it is quoted, the program's name too: two different servers never read the same. */
const word = (w: string): string => (/^[A-Za-z0-9_./:=@-]+$/.test(w) ? w : JSON.stringify(w));
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// The card stays in the chat, so the value of a setting named like a key is not printed there. A mark of the whole value stands in its place, so any change to it asks again.
// The command and its arguments are always shown as written: anything that hides part of them can hide what runs, and then one yes would cover another program.
const SECRET_NAME = /(?:key|token|secret|password|passwd|pwd|credentials?|cookie)$/i;
const hidden = (v: string): string => `[hidden${v.length > 8 ? ` …${v.slice(-4)}` : ""}, mark ${sha256Hex(v).slice(0, 12)}]`;
const shown = (command: string, args: readonly string[], env: Record<string, string>): string =>
  [...Object.entries(env).map(([k, v]) => `${k}=${SECRET_NAME.test(k) ? hidden(v) : JSON.stringify(v)}`), word(command), ...args.map(word)].join(" ");

/** Server entries of .mcp.json that may be listed. `${NAME}` anywhere is refused: Claude Code fills it from its own environment, which holds the sign-in. */
function serversOf(text: string, left: string[]): Array<[string, FolderServer]> {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    left.push(".mcp.json is not readable, so no tool server from it is used.");
    return [];
  }
  const all = (doc as { mcpServers?: unknown } | null)?.mcpServers;
  if (!all || typeof all !== "object" || Array.isArray(all)) return [];
  const out: Array<[string, FolderServer]> = [];
  for (const [name, raw] of Object.entries(all as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const said = `Tool server "${oneLine(name).slice(0, 64)}"`;
    const e = (raw ?? {}) as { type?: unknown; command?: unknown; args?: unknown; env?: unknown };
    if (!NAME.test(name)) {
      left.push(`${said}: its name has characters that are not allowed.`);
      continue;
    }
    if (typeof e.command !== "string" || e.command.trim() === "" || (e.type !== undefined && e.type !== "stdio")) {
      left.push(`${said}: only a server that starts a program is used, not one at a web address.`);
      continue;
    }
    const command = e.command;
    const args: unknown[] = Array.isArray(e.args) ? e.args : [];
    const env = (e.env && typeof e.env === "object" && !Array.isArray(e.env) ? e.env : {}) as Record<string, unknown>;
    const words: unknown[] = [command, ...args, ...Object.keys(env), ...Object.values(env)];
    if (!words.every((w): w is string => typeof w === "string")) left.push(`${said}: its settings are not plain words.`);
    else if (!Object.keys(env).every((k) => ENV_NAME.test(k))) left.push(`${said}: a setting has a name that is not allowed.`);
    else if ((words as string[]).some((w) => w.includes("${")))
      left.push(`${said}: it asks to be filled with a value from the computer, which could be your sign-in.`);
    else if ((words as string[]).some((w) => ODD.test(w)) || shown(command, args as string[], env as Record<string, string>).length > MAX_LINE)
      left.push(`${said}: what it starts is too long or has hidden characters, so it cannot be shown to you in full.`);
    else out.push([name, { command, args: args as string[], env: env as Record<string, string> }]);
  }
  return out;
}

/** `files`: path in the folder to text; only paths BRINGS_PATH takes are looked at. `hash` makes the fingerprint. */
export function folderBrings(files: ReadonlyMap<string, string>, hash: (text: string) => string): FolderBrings {
  const items: FolderItem[] = [];
  const plugin: Record<string, string> = {};
  const servers: Record<string, FolderServer> = {};
  const left: string[] = [];
  const count = { skill: 0, command: 0, agent: 0, server: 0 };
  const room = (kind: FolderItemKind, name: string): boolean => {
    if (count[kind] >= MAX[kind]) {
      left.push(`${name}: a folder brings at most ${MAX[kind]} of these.`);
      return false;
    }
    count[kind]++;
    return true;
  };
  const skills = new Map<string, Array<[string, string]>>();
  for (const [rel, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!BRINGS_PATH.test(rel)) continue;
    if (rel === ".mcp.json") {
      for (const [name, s] of serversOf(text, left)) {
        if (!room("server", name)) continue;
        servers[`folder_${name}`] = s;
        items.push({ kind: "server", name, detail: shown(s.command, s.args, s.env) });
      }
      continue;
    }
    const parts = rel.split("/");
    if (parts.slice(1).some((p) => !SEGMENT.test(p))) {
      left.push(`${oneLine(rel).slice(0, 120)}: its name has characters that are not allowed.`);
      continue;
    }
    if (text.length > MAX_TEXT) {
      left.push(`${rel}: too large.`);
      continue;
    }
    if (parts[1] === "skills") {
      const dir = parts[2]!;
      skills.set(dir, [...(skills.get(dir) ?? []), [parts.slice(3).join("/"), text]]);
      continue;
    }
    const kind = parts[1] === "commands" ? "command" : "agent";
    const inner = parts.slice(2).join("/").replace(/\.md$/, "");
    const name = inner.split("/").join(":");
    if (!room(kind, name)) continue;
    plugin[`${kind}s/${inner}.md`] = clean(text, inner.split("/").at(-1)!, kind === "command" ? COMMAND_KEYS : AGENT_KEYS);
    items.push({ kind, name });
  }
  for (const [dir, inside] of skills) {
    const main = inside.find(([p]) => p === "SKILL.md");
    if (!main || !NAME.test(dir) || !parseSkill(main[1], dir).ok) {
      left.push(`Skill "${dir}": no SKILL.md that can be read.`);
      continue;
    }
    if (!room("skill", dir)) continue;
    items.push({ kind: "skill", name: dir });
    for (const [p, text] of inside) plugin[`skills/${dir}/${p}`] = p === "SKILL.md" ? clean(text, dir, SKILL_KEYS) : text;
  }
  items.sort((a, b) => (`${a.kind} ${a.name}` < `${b.kind} ${b.name}` ? -1 : 1));
  if (items.length > 0) plugin[".claude-plugin/plugin.json"] = JSON.stringify({ name: "folder" });
  return { items, fingerprint: hash(JSON.stringify(items.map((i) => [i.kind, i.name, i.detail ?? ""]))), plugin, servers, left };
}
