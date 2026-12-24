// Files model: the pure part. Where the list is (a folder, Recent, Shared with me, Trash, Knowledge), what a line is, how a selection grows with click, Cmd-click and Shift-click,
// what a drop does, and how long a dragged item rests on a folder before it opens (spring-load). No React and no clock; every rule is tested without a renderer.
import { unnamed } from "../../chats/names.ts";
import type { CapMap } from "../../../../../../generated/types.ts";
import { clockIn, currentZones, dayIn, partsIn } from "../../../../../../lib/zones.ts";

export type FileRow = CapMap["files.list"]["out"]["files"][number];
export type FolderRow = CapMap["files.list"]["out"]["folders"][number];
export type FileKind = FileRow["kind"];
export type TreeRoots = CapMap["files.tree"]["out"]["roots"];

export const SCREENS = { tree: "files.tree", list: "files.list" } as const;

/** Where the list is. */
export type Where =
  | { kind: "folder"; id: string | null }
  | { kind: "recent" }
  | { kind: "starred" }
  | { kind: "shared" }
  | { kind: "trash" }
  | { kind: "knowledge" };
export type SortKey = "name" | "updated" | "by" | "size" | "kind";
export type ViewMode = "list" | "grid";

export interface FilesState {
  where: Where;
  /** Selected line keys ("file:fil_1", "folder:fld_2"), in the order they were added. */
  selection: readonly string[];
  /** The line the next Shift-click ranges from. */
  anchor: string | null;
  sort: SortKey;
  dir: "asc" | "desc";
  /** The line Quick Look shows, or null. */
  quickLook: string | null;
  /** The list as rows with columns, or as a grid of tiles (P-L9e_01b). */
  view: ViewMode;
  /** Names that start with a dot (.vyre, .index) stay out of the list unless this is on. */
  showHidden: boolean;
  /** Where the list was before, newest last: the back arrow walks it. */
  back: readonly Where[];
  /** Where Back came from, newest last: the forward arrow walks it. */
  forward: readonly Where[];
}

export const INITIAL_STATE: FilesState = {
  where: { kind: "folder", id: null },
  selection: [],
  anchor: null,
  sort: "name",
  dir: "asc",
  quickLook: null,
  view: "list",
  showHidden: false,
  back: [],
  forward: [],
};

export const SORT_LABEL: Record<SortKey, string> = {
  name: "Name",
  updated: "Date modified",
  by: "Made by",
  size: "Size",
  kind: "Kind",
};
export const SORTS: readonly SortKey[] = ["name", "updated", "by", "size", "kind"];

// ---------------------------------------------------------------- lines

export interface Line {
  /** "file:<id>" or "folder:<id>": unique in the list and the payload of a drag. */
  key: string;
  type: "file" | "folder";
  id: string;
  name: string;
  kind: FileKind | "folder";
  size: number;
  updatedAt: number;
  updatedBy: string | null;
  thumb: boolean;
  source: string | null;
  /** The file's type as the files module guessed it (a Google-native file is kept as its export, so this says which Google app it came from). */
  mime?: string;
  /** What the line holds, for a folder. */
  items: number;
  folderId: string | null;
  /** The person starred this file (files.star). */
  starred?: boolean;
  /** Two edits of this file wait for a choice (the Conflict tag). */
  conflict?: boolean;
}

export function fileLine(f: FileRow): Line {
  return {
    key: `file:${f.fileId}`,
    type: "file",
    id: f.fileId,
    name: f.name,
    kind: f.kind,
    size: f.size,
    updatedAt: f.updatedAt,
    updatedBy: f.updatedBy,
    thumb: f.thumb,
    source: f.source?.provider ?? null,
    mime: f.mime,
    items: 0,
    folderId: f.folderId,
    ...(f.starred === true ? { starred: true } : {}),
    ...(f.conflict === true ? { conflict: true } : {}),
  };
}

export function folderLine(f: FolderRow): Line {
  return {
    key: `folder:${f.folderId}`,
    type: "folder",
    id: f.folderId,
    name: f.name,
    kind: "folder",
    size: 0,
    updatedAt: f.updatedAt ?? 0,
    updatedBy: f.createdBy ?? null,
    thumb: false,
    source: f.source?.provider ?? null,
    items: f.fileCount + f.folderCount,
    folderId: f.parentId ?? null,
  };
}

// an older Word, Excel or PowerPoint file wears the same tile as a new one: the list, the grid and the viewer's header say Word, Excel or PowerPoint the same way
const EXT_LABEL: Readonly<Record<string, string>> = {
  pdf: "PDF",
  md: "MD",
  markdown: "MD",
  csv: "CSV",
  docx: "DOCX",
  doc: "DOCX",
  xlsx: "XLSX",
  xls: "XLSX",
  pptx: "PPTX",
  ppt: "PPTX",
  txt: "TXT",
  json: "JSON",
  zip: "ZIP",
};

/** The short label on a file's type tile (PDF, MD, CSV, DOCX), from its extension; pictures, folders and files with no known extension get an icon instead (null). */
export function tileLabel(name: string, kind: FileKind | "folder"): string | null {
  if (kind === "folder" || kind === "image") return null;
  const dot = name.lastIndexOf(".");
  return dot < 0 ? null : (EXT_LABEL[name.slice(dot + 1).toLowerCase()] ?? null);
}

const KIND_LABEL: Record<FileKind | "folder", string> = {
  folder: "Folder",
  text: "Text",
  markdown: "Markdown",
  document: "Document",
  spreadsheet: "Spreadsheet",
  presentation: "Presentation",
  pdf: "PDF",
  image: "Image",
  video: "Video",
  audio: "Audio",
  code: "Code",
  archive: "Archive",
  google_native: "Google file",
  other: "File",
};
export const kindLabel = (k: FileKind | "folder"): string => KIND_LABEL[k];

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0).replace(/\.0$/, "")} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1).replace(/\.0$/, "")} GB`;
}

const DAY = 86_400_000;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Today: the clock time. Yesterday: the word. Otherwise the date. In the Space's zone (a file is shared); `_offsetMin` is the old fixed offset, no longer used. */
export function updatedText(at: number, now: number, _offsetMin?: number): string {
  if (at <= 0) return "";
  const zone = currentZones().space;
  const age = dayIn(now, zone) - dayIn(at, zone);
  if (age <= 0) return clockIn(at, zone);
  if (age === 1) return "Yesterday";
  const p = partsIn(at, zone);
  return `${MONTH[p.month - 1] ?? ""} ${p.day}${p.year === partsIn(now, zone).year ? "" : `, ${p.year}`}`;
}

/** Folders first, then files, each by the chosen key. Name sorts without case and with numbers in order ("file 2" before "file 10"). */
export function sortLines(
  lines: readonly Line[],
  key: SortKey,
  dir: "asc" | "desc",
  nameOf: (id: string) => string = unnamed,
): Line[] {
  const sign = dir === "asc" ? 1 : -1;
  const cmp = (a: Line, b: Line): number => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    const byName = a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true });
    switch (key) {
      case "name":
        return sign * byName;
      case "updated":
        return sign * (a.updatedAt - b.updatedAt) || byName;
      case "by":
        return (
          sign *
            (a.updatedBy === null
              ? b.updatedBy === null
                ? 0
                : -1
              : b.updatedBy === null
                ? 1
                : nameOf(a.updatedBy).localeCompare(nameOf(b.updatedBy), "en", { sensitivity: "base" })) || byName
        );
      case "size":
        return sign * (a.size - b.size) || byName;
      case "kind":
        return sign * a.kind.localeCompare(b.kind) || byName;
    }
  };
  return lines.slice().sort(cmp);
}

// ---------------------------------------------------------------- selection

export type Mods = { meta: boolean; shift: boolean };

/** Finder rules: a plain click selects one; Cmd or Ctrl toggles one; Shift selects the range from the anchor to the line. */
export function clickSelect(s: FilesState, order: readonly string[], key: string, mods: Mods): FilesState {
  if (mods.shift && s.anchor !== null && order.includes(s.anchor)) {
    const a = order.indexOf(s.anchor),
      b = order.indexOf(key);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return { ...s, selection: order.slice(lo, hi + 1) };
  }
  if (mods.meta) {
    const on = s.selection.includes(key);
    return { ...s, selection: on ? s.selection.filter((k) => k !== key) : [...s.selection, key], anchor: key };
  }
  return { ...s, selection: [key], anchor: key };
}

/** An arrow key moves the selection to the neighbour; Shift keeps the anchor and grows the range. Nothing selected starts at the first or last line. */
export function arrowSelect(s: FilesState, order: readonly string[], dir: 1 | -1, shift: boolean): FilesState {
  if (order.length === 0) return s;
  const last = s.selection[s.selection.length - 1];
  const at = last === undefined ? -1 : order.indexOf(last);
  const next = at < 0 ? (dir === 1 ? 0 : order.length - 1) : Math.max(0, Math.min(order.length - 1, at + dir));
  const key = order[next]!;
  if (!shift) return { ...s, selection: [key], anchor: key };
  return clickSelect({ ...s, anchor: s.anchor ?? key }, order, key, { meta: false, shift: true });
}

export function selectAll(s: FilesState, order: readonly string[]): FilesState {
  return { ...s, selection: [...order], anchor: order[0] ?? null };
}

/** A right-click on a line inside the selection keeps the selection; on a line outside it, selects that line. */
export function contextSelect(s: FilesState, key: string): FilesState {
  return s.selection.includes(key) ? s : { ...s, selection: [key], anchor: key };
}

// ---------------------------------------------------------------- drag and drop

/** What a drag carries: the dragged lines (the whole selection when the dragged line is in it), as one string. */
export function dragPayload(s: FilesState, key: string): string {
  return (s.selection.includes(key) ? s.selection : [key]).join(",");
}

export function parsePayload(payload: string): { type: "file" | "folder"; id: string }[] {
  const out: { type: "file" | "folder"; id: string }[] = [];
  for (const part of payload.split(",")) {
    const m = /^(file|folder):(.+)$/.exec(part.trim());
    if (m) out.push({ type: m[1] as "file" | "folder", id: m[2]! });
  }
  return out;
}

export interface Move {
  cap: "files.move" | "files.folder.move";
  input: Record<string, unknown>;
}

/** The moves a drop makes: each file to the folder, each folder under it. A folder never moves into itself, and an item already there stays put. */
export function dropMoves(
  items: readonly { type: "file" | "folder"; id: string }[],
  target: string | null,
  here: (item: { type: "file" | "folder"; id: string }) => string | null,
): Move[] {
  const out: Move[] = [];
  for (const it of items) {
    if (it.type === "folder" && it.id === target) continue;
    if (here(it) === target) continue;
    out.push(
      it.type === "file"
        ? { cap: "files.move", input: { fileId: it.id, toFolderId: target } }
        : { cap: "files.folder.move", input: { folderId: it.id, ...(target === null ? {} : { toParentId: target }) } },
    );
  }
  return out;
}

const PROVIDER_WORD: Record<string, string> = {
  google_drive: "Google Drive",
  drive: "Google Drive",
  google: "Google Drive",
  onedrive: "OneDrive",
  sharepoint: "SharePoint",
  microsoft: "OneDrive",
  dropbox: "Dropbox",
  github: "GitHub",
};
/** A provider as the person says it. */
export const providerWord = (p: string): string => PROVIDER_WORD[p] ?? p;

export interface MoveAsk {
  dir: "out" | "in";
  provider: string;
  names: string[];
  moves: Move[];
  /** Out only: the same files copied into the target instead, so the original stays where it is at the provider. */
  copies: Move[];
  sentence: string;
}

/**
 * A drop that takes a file out of a connected folder, or puts one into it, is asked about before it happens. Out: the provider's copy goes with it, for everyone it is shared with there.
 * In: the file will be uploaded there. Returns null for a drop that crosses nothing.
 */
export function askMove(
  items: readonly { type: "file" | "folder"; id: string }[],
  target: { id: string | null; source: string | null },
  lineOf: (it: { type: "file" | "folder"; id: string }) => Line | undefined,
  moves: readonly Move[],
): MoveAsk | null {
  const out: Line[] = [];
  const into: Line[] = [];
  for (const it of items) {
    const line = lineOf(it);
    if (line === undefined || line.folderId === target.id) continue;
    if (line.source !== null && line.source !== target.source) out.push(line);
    else if (line.source === null && target.source !== null) into.push(line);
  }
  if (out.length > 0) {
    const provider = out[0]?.source ?? "";
    const word = providerWord(provider);
    const names = out.map((l) => l.name);
    const what = out.length === 1 ? "it" : "them";
    return {
      dir: "out",
      provider,
      names,
      moves: [...moves],
      copies: moves
        .filter((m) => m.cap === "files.move")
        .map(
          (m) =>
            ({ cap: "files.copy", input: { fileId: m.input["fileId"], toFolderId: m.input["toFolderId"] } }) as Move,
        ),
      sentence: `This will remove ${what} from ${word} for everyone ${what === "it" ? "it is" : "they are"} shared with there.`,
    };
  }
  if (into.length > 0) {
    const provider = target.source ?? "";
    const names = into.map((l) => l.name);
    return {
      dir: "in",
      provider,
      names,
      moves: [...moves],
      copies: [],
      sentence: `${into.length === 1 ? "It" : "They"} will be uploaded to ${providerWord(provider)}.`,
    };
  }
  return null;
}

export interface Spring {
  enter(id: string): void;
  leave(id: string): void;
  cancel(): void;
}

export const SPRING_MS = 700;

/** Spring-load: a dragged item resting on a folder for `delay` ms opens it. Moving to another folder restarts the wait; leaving cancels it. */
export function createSpring(
  fire: (id: string) => void,
  delay: number = SPRING_MS,
  schedule: (fn: () => void, ms: number) => unknown = setTimeout,
  clear: (h: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
): Spring {
  let on: string | null = null;
  let handle: unknown = null;
  const stop = (): void => {
    if (handle !== null) clear(handle);
    handle = null;
    on = null;
  };
  return {
    enter(id) {
      if (on === id) return;
      stop();
      on = id;
      handle = schedule(() => {
        handle = null;
        on = null;
        fire(id);
      }, delay);
    },
    leave(id) {
      if (on === id) stop();
    },
    cancel: stop,
  };
}

// ---------------------------------------------------------------- the state

export type Action =
  | { type: "go"; where: Where }
  | { type: "click"; order: readonly string[]; key: string; mods: Mods }
  | { type: "arrow"; order: readonly string[]; dir: 1 | -1; shift: boolean }
  | { type: "all"; order: readonly string[] }
  | { type: "context"; key: string }
  | { type: "clear" }
  | { type: "sort"; key: SortKey }
  | { type: "dir"; dir: "asc" | "desc" }
  | { type: "quicklook"; key: string | null }
  | { type: "view"; view: ViewMode }
  | { type: "hidden"; on: boolean }
  | { type: "back" }
  | { type: "forward" };

/** Recent is a list of what you opened last, so it opens newest first; leaving it puts the sort back to the name. A sort you chose inside another place stays. */
function sortFor(from: Where, to: Where, s: FilesState): Pick<FilesState, "sort" | "dir"> {
  if (from.kind === to.kind) return { sort: s.sort, dir: s.dir };
  if (to.kind === "recent") return { sort: "updated", dir: "desc" };
  if (from.kind === "recent") return { sort: "name", dir: "asc" };
  return { sort: s.sort, dir: s.dir };
}

export function reduce(s: FilesState, a: Action): FilesState {
  switch (a.type) {
    case "go":
      return sameWhere(s.where, a.where)
        ? { ...s, where: a.where, selection: [], anchor: null, quickLook: null }
        : {
            ...s,
            ...sortFor(s.where, a.where, s),
            where: a.where,
            selection: [],
            anchor: null,
            quickLook: null,
            back: [...s.back, s.where].slice(-50),
            forward: [],
          };
    case "hidden":
      return { ...s, showHidden: a.on };
    case "back": {
      const prev = s.back[s.back.length - 1];
      return prev === undefined
        ? s
        : {
            ...s,
            ...sortFor(s.where, prev, s),
            where: prev,
            selection: [],
            anchor: null,
            quickLook: null,
            back: s.back.slice(0, -1),
            forward: [...s.forward, s.where],
          };
    }
    case "forward": {
      const next = s.forward[s.forward.length - 1];
      return next === undefined
        ? s
        : {
            ...s,
            ...sortFor(s.where, next, s),
            where: next,
            selection: [],
            anchor: null,
            quickLook: null,
            back: [...s.back, s.where],
            forward: s.forward.slice(0, -1),
          };
    }
    case "click":
      return clickSelect(s, a.order, a.key, a.mods);
    case "arrow":
      return arrowSelect(s, a.order, a.dir, a.shift);
    case "all":
      return selectAll(s, a.order);
    case "context":
      return contextSelect(s, a.key);
    case "clear":
      return { ...s, selection: [], anchor: null, quickLook: null };
    case "sort":
      return s.sort === a.key
        ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" }
        : { ...s, sort: a.key, dir: a.key === "updated" ? "desc" : "asc" };
    case "dir":
      return { ...s, dir: a.dir };
    case "quicklook":
      return { ...s, quickLook: a.key };
    case "view":
      return { ...s, view: a.view };
  }
}

export function sameWhere(a: Where, b: Where): boolean {
  return a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.id === b.id));
}

export const WHERE_LABEL: Record<Exclude<Where["kind"], "folder">, string> = {
  recent: "Recent",
  starred: "Starred",
  shared: "Shared with me",
  trash: "Trash",
  knowledge: "Knowledge",
};

/** The capability and input that list a place. */
export function sourceOf(where: Where): {
  cap: "files.list" | "files.recent" | "files.shared_with_me" | "files.knowledge" | "files.trash.list";
  input: Record<string, unknown>;
} {
  switch (where.kind) {
    case "folder":
      return { cap: "files.list", input: where.id === null ? {} : { folder: where.id } };
    case "recent":
      return { cap: "files.recent", input: { limit: 50 } };
    // Starred reads the starred flag on the files the copy holds; the list keeps the flagged ones
    case "starred":
      return { cap: "files.recent", input: { limit: 500 } };
    case "shared":
      return { cap: "files.shared_with_me", input: {} };
    case "trash":
      return { cap: "files.trash.list", input: {} };
    case "knowledge":
      return { cap: "files.knowledge", input: {} };
  }
}

/** The titles from the top of the tree down to a folder. */
export function crumbs(
  nodes: readonly { id: string; name: string; parentId: string | null }[],
  id: string | null,
): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  let cur = id === null ? undefined : nodes.find((n) => n.id === id);
  while (cur && out.length < 16) {
    out.unshift({ id: cur.id, name: cur.name });
    const parent: string | null = cur.parentId;
    cur = parent === null ? undefined : nodes.find((n) => n.id === parent);
  }
  return out;
}

/** The empty state's line: two or three words, the way the prototype says it. */
export function emptyText(where: Where): string {
  switch (where.kind) {
    case "folder":
      return "Empty folder";
    case "recent":
      return "Nothing recent";
    case "starred":
      return "Nothing starred";
    case "shared":
      return "Nothing shared";
    case "trash":
      return "Trash is empty";
    case "knowledge":
      return "No notes yet";
  }
}

/** The empty state's icon, from the shared set: each place gets its own so the page reads as designed. */
export function emptyIcon(where: Where): "files" | "search" | "inbox" | "doc" | "trash" {
  switch (where.kind) {
    case "folder":
      return "files";
    case "recent":
      return "search";
    case "starred":
      return "doc";
    case "shared":
      return "inbox";
    case "trash":
      return "trash";
    case "knowledge":
      return "doc";
  }
}

// ---------------------------------------------------------------- the Space's root folders (ruling 65)

export type TreeRoot = TreeRoots[number];

/** Files registers its root folders itself (Agents, Projects, People, Channels, Shared knowledge, ...) and files.tree lists them in order. The sidebar shows them in that order. */
export function rootRank(roots: TreeRoots): Map<string, number> {
  const out = new Map<string, number>();
  roots.forEach((r, i) => {
    if (r.kind === "folder" && r.folderId !== undefined) out.set(r.folderId, i);
  });
  return out;
}

/** The roots Files registers for the Space (ruling 65, spec 3.5). Personal and Knowledge are not Space roots (Knowledge has its own section), and any other top folder is not listed under Space. */
export const SPACE_ROOT_KEYS: ReadonlySet<string> = new Set([
  "agents",
  "projects",
  "people",
  "channels",
  "shared_knowledge",
  "agent_template",
  "deployments",
  "github",
]);

/** The folder ids of the Space's registered roots: the only top folders the sidebar lists under Space. */
export function spaceRoots(roots: TreeRoots): Set<string> {
  const out = new Set<string>();
  for (const r of roots)
    if (r.kind === "folder" && SPACE_ROOT_KEYS.has(r.key) && r.folderId !== undefined) out.add(r.folderId);
  return out;
}

/** An agent's own folder (subject agent with an id) shows the agent's face; the Agents folder itself and every other folder show the folder icon. */
export function hasAgentFace(f: FolderRow): boolean {
  return f.subject?.kind === "agent" && f.subject.id !== undefined;
}

/** Folders in the order the sidebar lists them: registered roots in files.tree order, everything else by name. */
export function orderFolders<T extends { folderId: string; name: string }>(
  folders: readonly T[],
  rank: ReadonlyMap<string, number>,
): T[] {
  return folders.slice().sort((a, b) => {
    const ra = rank.get(a.folderId),
      rb = rank.get(b.folderId);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  });
}

/** Agents and Projects open when the sidebar first draws, as the prototype's do (an agent's or project's own folder, with an id, starts closed). */
export function openByDefault(f: FolderRow): boolean {
  return (
    f.parentId === undefined && f.subject !== undefined && f.subject.kind !== "space" && f.subject.id === undefined
  );
}

/** The path above the Move picker's list after going into `folderId`: going into a folder already on the path steps back to it; otherwise it is added. */
export function pathInto(
  trail: readonly { id: string | null; name: string }[],
  _from: string | null,
  folderId: string,
  name: string,
): { id: string | null; name: string }[] {
  const i = trail.findIndex((c) => c.id === folderId);
  return i >= 0 ? trail.slice(0, i + 1).slice() : [...trail, { id: folderId, name }];
}

/** Delete and Restore in Files are one pair: a folder goes to Trash with files.folder.delete and comes back with files.folder.restore. */
export function trashCall(type: "file" | "folder", id: string): { cap: string; input: Record<string, unknown> } {
  return type === "file"
    ? { cap: "files.delete", input: { fileId: id } }
    : { cap: "files.folder.delete", input: { folderId: id } };
}
export function restoreCall(type: "file" | "folder", id: string): { cap: string; input: Record<string, unknown> } {
  return type === "file"
    ? { cap: "files.restore", input: { fileId: id } }
    : { cap: "files.folder.restore", input: { folderId: id } };
}
