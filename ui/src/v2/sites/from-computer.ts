// A website from a folder or a .zip on this computer: it is put in Files, under Deployments, and published from there.
import { addFiles } from "../files/add.ts";
import type { PutBlob, Wait } from "../files/add.ts";
import { addTree, makeFolder, treeOf } from "../files/add-folder.ts";
import type { SurfaceData } from "../surface.ts";

export interface Picked {
  name: string;
  files: File[];
  zip: boolean;
}
export type Source = { folderId: string } | { fileId: string };

/** What a build makes for itself, or a program keeps for itself: never part of the website. */
const SKIP = new Set(["node_modules", ".git", ".next", ".venv", "venv", "__pycache__"]);
const ZIP = /\.(zip|tar\.gz|tgz)$/i;

export function pickedFolder(files: readonly File[]): Picked {
  const tree = treeOf(files).files.filter((f) => !f.dirs.slice(1).some((d) => SKIP.has(d)));
  return { name: tree[0]?.dirs[0] ?? "website", files: tree.map((f) => f.file), zip: false };
}

export const pickedZip = (file: File): Picked => ({ name: file.name.replace(ZIP, ""), files: [file], zip: true });
export const isZip = (file: File): boolean => ZIP.test(file.name);

/** Uploads into a folder of its own. A file that does not go up stops it: half a website is never published. */
export async function upload(data: SurfaceData, put: PutBlob | undefined, picked: Picked, now: number, on: (done: number, of: number) => void, wait?: Wait): Promise<Source> {
  const tree = (await data.get("sites.folders")) as { roots?: { key?: string; folderId?: string }[] } | null;
  const root = tree?.roots?.find((r) => r.key === "deployments")?.folderId;
  if (!root) throw new Error("The Deployments folder in Files is not there. Ask an admin.");
  const top = (await makeFolder(data, root, `${picked.name} ${new Date(now).toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}`)).folderId;
  if (picked.zip) {
    const r = await addFiles(data, put, top, picked.files, wait);
    if (r.failed.length) throw new Error(`${r.failed[0]!.name} could not be uploaded. ${r.failed[0]!.why}`);
    return { fileId: r.added[0]!.fileId };
  }
  // the chosen folder itself is the website: its own name is not a folder inside it
  const inside = treeOf(picked.files).files.map((f) => ({ file: f.file, dirs: f.dirs.slice(1) }));
  const r = await addTree(data, put, top, { files: inside, dirs: [] }, on, wait);
  if (r.failed.length) throw new Error(`${r.failed[0]!.name} could not be uploaded. ${r.failed[0]!.why}`);
  return { folderId: top };
}
