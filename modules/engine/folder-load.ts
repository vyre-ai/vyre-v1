// What a chat's folder brings (folder-brings.ts), put where Claude Code loads it, before each turn and only after the person's yes (chat folder-trust.ts). The folder is read as the asker, and only
// files an AI may read, the same badges its copy in the work folder follows (goal-folder.ts). Anything that goes wrong loads nothing.
import fs from "node:fs";
import path from "node:path";
import type { NativePlugins } from "../../agent/src/drivers/cli/types.ts";
import { folderOfChat, onComputerOnly } from "./chat-folder.ts";
import { BRINGS_PATH, folderBrings } from "./folder-brings.ts";
import type { FolderBrings, FolderServer } from "./folder-brings.ts";
import { waitingSession } from "./folder-wait.ts";
import { createGoalOf } from "./goal-folder.ts";
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";

type Read = (cap: string, input: unknown, asker: string) => Promise<unknown>;

const PLUGIN = "folder";
const SERVERS = "folder-servers.json";
const HASH = "folder.hash";
const MAX_FILES = 300;
const MAX_BYTES = 100_000;
const MAX_TOTAL = 2_000_000;
const MAX_DEPTH = 6;


interface Row {
  fileId?: string;
  folderId?: string;
  name?: string;
  size?: number;
}

/** The folder's files that could be brought, path in the folder to text. Only `.mcp.json` and `.claude/{skills,commands,agents}` are looked into. */
export async function readFolder(read: Read, folderId: string, asker: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let total = 0;
  const walk = async (id: string, rel: string, depth: number): Promise<void> => {
    const rows: { files: Row[]; folders: Row[] } = { files: [], folders: [] };
    let cursor: string | undefined;
    for (let page = 0; page < 4; page++) {
      const got = (await read("files.list", { folder: id, limit: 500, ...(cursor ? { cursor } : {}) }, asker)) as { files?: Row[]; folders?: Row[]; next?: string };
      rows.files.push(...(got.files ?? []));
      rows.folders.push(...(got.folders ?? []));
      cursor = got.next || undefined;
      if (!cursor) break;
    }
    const states = (await read("files.agent_states", { folderId: id }, asker)) as {
      files?: Array<{ fileId: string; state: string }>;
      folders?: Array<{ folderId: string; value: string }>;
    };
    const badge = new Map((states.files ?? []).map((f) => [f.fileId, f.state]));
    const closed = new Set((states.folders ?? []).filter((f) => f.value === "off").map((f) => f.folderId));
    for (const f of rows.folders) {
      const name = String(f.name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const wanted = rel === "" ? name === ".claude" : rel !== ".claude" || ["skills", "commands", "agents"].includes(name);
      if (wanted && depth < MAX_DEPTH && f.folderId && !closed.has(f.folderId)) await walk(f.folderId, r, depth + 1);
    }
    for (const f of rows.files) {
      const r = rel === "" ? String(f.name) : `${rel}/${String(f.name)}`;
      const state = badge.get(String(f.fileId));
      if (!BRINGS_PATH.test(r) || state === undefined || state === "off" || state === "needs_review") continue;
      if (out.size >= MAX_FILES || (f.size ?? 0) > MAX_BYTES || total + (f.size ?? 0) > MAX_TOTAL) continue;
      const got = (await read("files.read", { fileId: f.fileId, as: "base64" }, asker)) as { base64?: unknown };
      if (typeof got.base64 !== "string") continue;
      const text = Buffer.from(got.base64, "base64").toString("utf8");
      // a picture or a program file would be spoiled as text: left out
      if (text.includes("\u0000")) continue;
      total += f.size ?? 0;
      out.set(r, text);
    }
  };
  await walk(folderId, "", 0);
  return out;
}

const remove = (load: string): void => {
  for (const name of [PLUGIN, SERVERS]) fs.rmSync(path.join(load, name), { recursive: true, force: true });
};

/** Writes the cleaned copy into `load` (or takes away the one that was there). True when what the engine would load is not what it was. */
export function putFolder(load: string, brings: FolderBrings | null): boolean {
  const at = path.join(load, HASH);
  const was = fs.existsSync(at) ? fs.readFileSync(at, "utf8") : "";
  const now = brings ? JSON.stringify([brings.plugin, brings.servers]) : "";
  remove(load);
  if (brings) {
    const root = path.join(load, PLUGIN);
    for (const [rel, text] of Object.entries(brings.plugin)) {
      const abs = path.join(root, rel);
      if (path.relative(root, abs).startsWith("..")) continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text, { mode: 0o644 });
    }
    fs.mkdirSync(load, { recursive: true });
    fs.writeFileSync(path.join(load, SERVERS), JSON.stringify(brings.servers));
    fs.writeFileSync(at, now);
  } else fs.rmSync(at, { force: true });
  return was !== now;
}

/** `plugins` with the folder's copy added, as putFolder left it. */
export function withFolderPlugin(load: string, plugins: NativePlugins | null): NativePlugins | null {
  const dir = path.join(load, PLUGIN);
  if (!fs.existsSync(path.join(load, SERVERS))) return plugins;
  const servers = JSON.parse(fs.readFileSync(path.join(load, SERVERS), "utf8")) as Record<string, FolderServer>;
  return {
    ...(plugins ?? { secrets: {} }),
    dirs: [...(plugins?.dirs ?? []), ...(fs.existsSync(dir) ? [dir] : [])],
    mcpServers: { ...plugins?.mcpServers, ...servers },
  } as NativePlugins;
}

export interface FolderLoadDeps {
  read: Read;
  /** This turn runs on the person's own computer, which asks about its folder and loads it there (folder-computer.ts). */
  onComputer?(spec: Parameters<OpenSession>[0]): Promise<boolean>;
  /** loadFolder of this turn's work folder (skills-native.ts). */
  loadOf(spec: Parameters<OpenSession>[0]): string | null;
  /** Close the chat's idle engine (the pool's drop). */
  drop?(threadId: string): Promise<number>;
  say?(turn: { threadId: string; agentId: string; asker: string }, data: Record<string, unknown>): void;
  log?(message: string, meta?: Record<string, unknown>): void;
}

const TOO_MANY = "This folder brings more tools than fit on one card to trust, so none of them are loaded.";

/** An OpenSession that puts the chat folder's skills, commands, helper agents and tool servers in place for a Claude Code turn. */
export function withFolderBrings(open: OpenSession, d: FolderLoadDeps): OpenSession {
  const goalOf = createGoalOf(d);
  const told = new Set<string>();
  const find = async (spec: Parameters<OpenSession>[0]): Promise<FolderBrings | "waiting" | null> => {
    const { threadId, asker } = spec;
    if (spec.tools === "none" || threadId.startsWith("oneshot_") || (await goalOf(threadId, asker)) || (await d.onComputer?.(spec))) return null;
    const folderId = await folderOfChat(d.read, threadId, asker);
    if (!folderId || (await onComputerOnly(d.read, folderId, asker))) return null;
    const brings = folderBrings(await readFolder(d.read, folderId, asker), (said) => said);
    if (brings.items.length === 0) return null;
    const said = (await d.read("chat.folder.trust", { threadId, folderId, agentId: spec.agent.id, items: brings.items }, asker)) as {
      trusted?: boolean;
      tooMany?: boolean;
      waiting?: boolean;
    };
    if (said.waiting) return "waiting";
    if (said.tooMany && !told.has(threadId)) {
      told.add(threadId);
      d.say?.({ threadId, agentId: spec.agent.id, asker }, { state: "note", text: TOO_MANY });
    }
    return said.trusted === true ? brings : null;
  };
  return async (spec) => {
    const load = spec.account?.driver === "claude_code" ? d.loadOf(spec) : null;
    if (load) {
      let brings: FolderBrings | "waiting" | null = null;
      try {
        brings = await find(spec);
      } catch (e) {
        d.log?.("what the chat's folder brings could not be read", { threadId: spec.threadId, error: e instanceof Error ? e.message : String(e) });
      }
      // outside the try: a copy that cannot be taken away must stop the turn, not run with it
      if (putFolder(load, brings === "waiting" ? null : brings)) await d.drop?.(spec.threadId);
      if (brings === "waiting") return waitingSession();
    }
    return open(spec);
  };
}
