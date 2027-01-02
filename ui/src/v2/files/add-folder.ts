// A whole folder from the person's computer, chosen or dragged in: its folders are made first, then each file goes into the one it was in.
import { newKey } from "../forum/outbox.ts";
import type { SurfaceData } from "../surface.ts";
import { why } from "../why.ts";
import { addFiles } from "./add.ts";
import type { Added, PutBlob, Wait } from "./add.ts";

/** What was chosen: each file with the folders it sits in, and every folder, so an empty one is made too. */
export interface Tree {
  files: { file: File; dirs: string[] }[];
  dirs: string[][];
}
export interface AddedTree extends Added {
  folders: { folderId: string; name: string }[];
}

/** Written by the computer for itself, never something a person means to keep. */
const JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini", "__MACOSX"]);

/** From the folder picker: every file says where it was, as "Top/sub/name". */
export function treeOf(files: readonly File[]): Tree {
  const out: Tree = { files: [], dirs: [] };
  for (const file of files) {
    const parts = ((file as { webkitRelativePath?: string }).webkitRelativePath || file.name).split("/");
    if (parts.some((p) => JUNK.has(p))) continue;
    out.files.push({ file, dirs: parts.slice(0, -1) });
  }
  return out;
}

/** What a browser gives for a dragged file or folder. */
export interface Entry {
  name: string;
  isDirectory: boolean;
  file?(ok: (f: File) => void, no: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (e: Entry[]) => void, no: (e: unknown) => void): void };
}

/** Reads dragged folders all the way down. The entries must be taken while the drop is still happening; this may run after it. */
export async function walk(entries: readonly Entry[]): Promise<Tree> {
  const out: Tree = { files: [], dirs: [] };
  const visit = async (e: Entry, dirs: string[]): Promise<void> => {
    if (JUNK.has(e.name)) return;
    if (!e.isDirectory) {
      const file = await new Promise<File>((ok, no) => e.file!(ok, no));
      out.files.push({ file, dirs });
      return;
    }
    const here = [...dirs, e.name];
    out.dirs.push(here);
    const reader = e.createReader!();
    // a browser hands a folder over in batches: ask until it has no more
    for (;;) {
      const some = await new Promise<Entry[]>((ok, no) => reader.readEntries(ok, no));
      if (!some.length) break;
      for (const child of some) await visit(child, here);
    }
  };
  for (const e of entries) await visit(e, []);
  return out;
}

/** A folder of that name already there is left alone: this one gets a number, as a file does. */
export async function makeFolder(data: SurfaceData, parentId: string, name: string): Promise<{ folderId: string; name: string }> {
  for (let n = 1; ; n++) {
    try {
      const r = (await data.act("files.place.newFolder", { parentId, name: n === 1 ? name : `${name} (${n})`, idempotencyKey: newKey() })) as { folder: { folderId: string; name: string } };
      return r.folder;
    } catch (e) {
      if ((e as { code?: string }).code !== "validation.duplicate" || n >= 20) throw e;
    }
  }
}

/** One file after the other. A folder that can not be made fails its own files, never the rest. */
export async function addTree(data: SurfaceData, put: PutBlob | undefined, parentId: string, tree: Tree, on?: (done: number, of: number) => void, wait?: Wait): Promise<AddedTree> {
  const out: AddedTree = { added: [], failed: [], folders: [] };
  const made = new Map<string, Promise<string>>();
  const folder = (dirs: readonly string[]): Promise<string> => {
    if (!dirs.length) return Promise.resolve(parentId);
    const at = dirs.join("/");
    let id = made.get(at);
    if (!id) {
      id = folder(dirs.slice(0, -1)).then(async (inside) => {
        const f = await makeFolder(data, inside, dirs[dirs.length - 1]!);
        if (dirs.length === 1) out.folders.push(f);
        return f.folderId;
      });
      made.set(at, id);
    }
    return id;
  };
  // an empty folder has no file to fail it, so it says so itself
  for (const dirs of tree.dirs) {
    const empty = !tree.files.some((f) => f.dirs.join("/").startsWith(dirs.join("/")));
    await folder(dirs).catch((e) => {
      if (empty) out.failed.push({ name: dirs.join("/"), why: why(e, "It did not go through.") });
    });
  }
  let done = 0;
  for (const f of tree.files) {
    on?.(done++, tree.files.length);
    try {
      const r = await addFiles(data, put, await folder(f.dirs), [f.file], wait);
      out.added.push(...r.added);
      out.failed.push(...r.failed);
    } catch (e) {
      out.failed.push({ name: f.file.name, why: why(e, "It did not go through.") });
    }
  }
  return out;
}

/** What the screen says afterwards. Plain text: the caller escapes it. */
export function saidTree(r: AddedTree, where: string): string {
  const files = `${r.added.length} file${r.added.length === 1 ? "" : "s"}`;
  const what = r.folders.length === 1 ? `the folder ${r.folders[0]!.name}` : `${r.folders.length} folders`;
  const ok = !r.folders.length && !r.added.length ? "" : `Added ${r.folders.length ? `${what} (${files})` : files}${where ? ` to ${where}` : ""}.`;
  const bad = !r.failed.length ? "" : `${r.failed.length === 1 ? r.failed[0]!.name : `${r.failed.length} items`} could not be added. ${r.failed[0]!.why}`;
  return [ok, bad].filter(Boolean).join(" ");
}
