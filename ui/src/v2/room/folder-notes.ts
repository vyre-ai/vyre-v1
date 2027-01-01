// The chat's folder, and the notes it follows (CLAUDE.md and AGENTS.md of that folder and of every folder above it), said in one quiet line under the message box.
// The rule is the server's (modules/engine/folder-notes.ts and folderOfChat in chat-folder.ts): the screen lists the files the engine is given, read as the person looking.
import type { CapMap } from "../../../../generated/types.ts";
import { outsideGuide } from "../../../../lib/memory-guide.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import type { SurfaceData } from "../surface.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface FollowedFile {
  fileId: string;
  name: string;
  folderName: string;
}

/** The folder the chat works in, and the notes it follows from there up. No folder for a chat without one. */
export interface Follows {
  folder: { id: string; name: string } | null;
  files: FollowedFile[];
}
export const NO_FOLDER: Follows = { folder: null, files: [] };
export const followsOf = (x: unknown): Follows => (Array.isArray(obj(x)["files"]) ? (x as Follows) : NO_FOLDER);

const NAMES = ["claude.md", "agents.md"];
const DEEPEST = 16;
/** All notes together, as the engine counts them: a file that no longer fits is not followed. */
const NOTES_ROOM = 16_000;
const SHOWN = 4;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
/** What this person may not open, or what is gone, is left out without a word. */
const quiet = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p;
  } catch {
    return undefined;
  }
};

/** A side thread has no folder of its own: it works in its parent's. */
async function folderOfThread(first: unknown, call: LiveCall): Promise<string> {
  let got = first;
  for (let step = 0; step < DEEPEST; step++) {
    const t = obj(obj(got)["thread"]);
    if (str(t["folderId"])) return str(t["folderId"]);
    const up = str(t["parentThreadId"]);
    if (!up) return "";
    got = await quiet(call("threads.get", { threadId: up }));
  }
  return "";
}

async function notesIn(folder: string, call: LiveCall): Promise<{ fileId: string; name: string }[]> {
  const found: { fileId: string; name: string }[] = [];
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const got = obj(await quiet(call("files.list", { folder, limit: 500, ...(cursor ? { cursor } : {}) })));
    for (const f of Array.isArray(got["files"]) ? (got["files"] as unknown[]) : []) {
      const { fileId, name } = obj(f);
      if (str(fileId) && NAMES.includes(str(name).toLowerCase())) found.push({ fileId: str(fileId), name: str(name) });
    }
    cursor = str(got["next"]);
    if (!cursor) break;
  }
  return found.sort((a, b) => NAMES.indexOf(a.name.toLowerCase()) - NAMES.indexOf(b.name.toLowerCase()));
}

/** A file's own words, without Vyre's guide. "" for one with nothing of somebody's own, or one that cannot be read. */
async function wordsOf(fileId: string, call: LiveCall): Promise<string> {
  const got = (await quiet(call("files.read", { fileId, as: "base64" }))) as CapMap["files.read"]["out"] | undefined;
  const base64 = str(obj(got)["base64"]);
  if (!base64) return "";
  const text = new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  const guide = outsideGuide(text);
  return (guide.kind === "none" ? text : guide.kind === "rest" ? guide.text : "").trim();
}

/** A folder, and the files followed from it, outermost first. */
async function followed(start: string, call: LiveCall): Promise<Follows> {
  // nearest first, as the walk goes up; a folder this person may not open ends it
  const levels: { id: string; name: string }[] = [];
  let at = start;
  while (at && levels.length < DEEPEST) {
    const folder = obj(obj(await quiet(call("files.folder.get", { folderId: at })))["folder"]);
    if (typeof folder["name"] !== "string") break;
    levels.push({ id: at, name: folder["name"].replace(/\s+/g, " ").slice(0, 80) });
    at = str(folder["parentId"]);
  }
  const files: FollowedFile[] = [];
  let room = NOTES_ROOM;
  for (const level of levels) {
    const here: FollowedFile[] = [];
    const seen = new Set<string>();
    for (const f of await notesIn(level.id, call)) {
      const words = await wordsOf(f.fileId, call);
      if (words === "" || seen.has(words) || room <= 0) continue;
      seen.add(words);
      room -= words.length;
      here.push({ fileId: f.fileId, name: f.name, folderName: level.name });
    }
    files.unshift(...here);
  }
  const own = levels[0];
  return { folder: own ? { id: own.id, name: own.name } : null, files };
}

/** A project's main chat: its header already names the project, so the line does not name the folder again. */
const isMainChat = (got: unknown): boolean => obj(obj(got)["thread"])["kind"] === "channel";

export const folderNotesMap: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: async (raw, _input, _also, call) => {
    if (!call) return NO_FOLDER;
    const got = await followed(await folderOfThread(raw, call), call);
    return isMainChat(raw) ? { ...got, folder: null } : got;
  },
};

const latest = new WeakMap<RoomState, number>();

/** Read when a chat opens and when a reply ends. A read that fails shows nothing. */
export async function readFolderNotes(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  if (!thread || state.guest) return;
  const mine = (latest.get(state) ?? 0) + 1;
  latest.set(state, mine);
  const got = await data.get("room.folder_notes", { thread }).catch(() => null);
  // another chat was opened, or a later read is on its way
  if (state.view?.thread.id !== thread || latest.get(state) !== mine) return;
  const next = { thread, ...followsOf(got) };
  const was = state.follows?.thread === thread ? state.follows : { thread, ...NO_FOLDER };
  if (JSON.stringify(next) === JSON.stringify(was)) return;
  state.follows = next;
  redraw();
}

/** The words of the line, the same on every screen. The nearest files are last, and they are the ones kept. */
export function followsShown(all: FollowedFile[]): { shown: { id: string; label: string }[]; more: string } {
  const kept = all.slice(-SHOWN);
  return { shown: kept.map((f) => ({ id: f.fileId, label: `${f.name} in ${f.folderName}` })), more: all.length > kept.length ? ` and ${all.length - kept.length} more` : "" };
}

/** The one quiet line under the box: which computer, which folder, and the instructions it follows. */
export function folderNotesLine(s: RoomState, place: VNode[] = []): VNode | null {
  const runs = place.length > 0;
  const { folder, files: all } = s.follows && s.follows.thread === s.view?.thread.id ? s.follows : NO_FOLDER;
  if (!runs && !folder && !all.length) return null;
  const { shown, more } = followsShown(all);
  return h(
    "p",
    { cls: [runs ? "rm-runs" : "", folder || all.length ? "rm-follows" : ""].filter(Boolean).join(" ") },
    place,
    folder ? [runs ? ", in " : "In ", h("button", { act: "open-chat-folder", data: { id: folder.id }, attrs: { type: "button" } }, folder.name)] : [],
    (runs || folder) && all.length ? " · " : "",
    all.length ? "Follows " : "",
    shown.flatMap((f, i) => [
      i ? ", " : "",
      h("button", { act: "open-file", data: { id: f.id }, attrs: { type: "button" } }, f.label),
    ]),
    more,
  );
}
