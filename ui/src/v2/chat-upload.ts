// Putting a person's files into Files before a message goes out. One way for every chat: the 1.0 conversation and the new one.
import type { CapMap } from "../../../generated/types.ts";
import { DIRECT_BYTES } from "../../../lib/file-limits.ts";
import { fileBody } from "./file-body.ts";
import type { FileBody } from "./file-body.ts";
import { spent, uploaded } from "./upload-early.ts";

export interface UploadData {
  call(cap: string, input: unknown): Promise<unknown>;
  putBlob?: ((url: string, bytes: Uint8Array) => Promise<void>) | undefined;
}
/** A chosen file: its name, what it holds and what kind it says it is. */
export interface UploadFile {
  name: string;
  file?: unknown;
  mime?: string;
}

/** Most bytes sent inside one call: the server's own limit. A bigger file goes through the one-time upload address. */
export const INLINE_LIMIT = DIRECT_BYTES;

const withSuffix = (name: string, tag: string): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${tag})${name.slice(dot)}` : `${name} (${tag})`;
};

/** The name to ask for on the n-th try. A pasted picture is always "image.png", so after a few numbers a random tag takes over: a name never runs out. */
const nameFor = (name: string, n: number): string =>
  n === 1 ? name : withSuffix(name, n <= 4 ? String(n) : globalThis.crypto.randomUUID().slice(0, 6));

interface BlobLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  size?: number;
  type?: string;
}
const isBlob = (v: unknown): v is BlobLike =>
  typeof v === "object" && v !== null && typeof (v as BlobLike).arrayBuffer === "function";

/** The folder of the project or channel a chat belongs to, when it belongs to one. A reply thread belongs where the chat it hangs off does. */
async function placeFolder(data: Pick<UploadData, "call">, threadId: string): Promise<string | undefined> {
  const { thread } = (await data.call("threads.get", { threadId })) as CapMap["threads.get"]["out"];
  if (thread.folderId) return thread.folderId;
  if (thread.projectId) return ((await data.call("projects.get", { projectId: thread.projectId })) as CapMap["projects.get"]["out"]).project.folderId;
  return thread.parentThreadId ? placeFolder(data, thread.parentThreadId) : undefined;
}

/** The folder a chat's files go to: the project's or channel's own folder, so everyone there finds and opens them; else "Chat uploads" in the person's Personal folder, made the first time. */
export async function uploadFolder(data: Pick<UploadData, "call">, threadId?: string): Promise<string> {
  const place = threadId ? await placeFolder(data, threadId) : undefined;
  if (place) return place;
  const tree = (await data.call("files.tree", {})) as CapMap["files.tree"]["out"];
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId);
  if (!root?.folderId) throw new Error("No place to keep the file");
  const list = (await data.call("files.list", {
    section: "personal",
    folder: root.folderId,
  })) as CapMap["files.list"]["out"];
  const have = list.folders.find((f) => f.name === "Chat uploads");
  if (have) return have.folderId;
  const made = (await data.call("files.folder.create", {
    parentId: root.folderId,
    name: "Chat uploads",
    idempotencyKey: `chat-uploads:${root.folderId}`,
  })) as CapMap["files.folder.create"]["out"];
  return made.folder.folderId;
}

/** Store each file in Files and return their ids, in order. A name already taken in the folder gets (2), (3), then a random tag. Nothing is sent if one cannot be read. */
export async function uploadAttachments(
  data: UploadData,
  files: readonly UploadFile[],
  key: string,
  onStored?: (count: number) => void,
  threadId?: string,
): Promise<string[]> {
  if (files.length === 0) return [];
  // the folder is looked up while what was picked finishes going up
  const [folder] = await Promise.all([uploadFolder(data, threadId), ...files.map((f) => uploaded(f.file as object))]);
  return storeFiles(data, folder, files, key, onStored);
}

/** Store each file in a folder and return their ids, in order (the same rules as an attachment: fileBody: in the call or through the upload address; a taken name gets (2), (3), then a random tag). */
export async function storeFiles(
  data: UploadData,
  folderId: string,
  files: readonly UploadFile[],
  key: string,
  onStored?: (count: number) => void,
): Promise<string[]> {
  const ids: string[] = [];
  try {
    for (const [i, f] of files.entries()) {
      if (!isBlob(f.file)) throw new Error(`${f.name} cannot be read`);
      const picked = f.file;
      const ready = await uploaded(picked);
      // a picture made smaller is another kind of file, with its own name
      const smaller = ready.file && ready.file !== picked ? ready.file : undefined;
      const name = smaller?.name ?? f.name;
      const mime = smaller?.type || f.mime || picked.type || "application/octet-stream";
      const source: BlobLike = ready.file ?? picked;
      const send = async (): Promise<FileBody> =>
        fileBody(
          { slot: (input) => data.call("files.upload_url", input), put: data.putBlob, ...(ready.wait ? { wait: ready.wait } : {}) },
          name,
          // a picked file is read a piece at a time; anything else that only hands over its bytes is read whole
          source instanceof Blob ? source : new Uint8Array(await source.arrayBuffer()),
          mime,
        );
      // most often it went up when it was picked
      let early = ready.blobId !== null;
      let again = "";
      let content: FileBody = ready.blobId === null ? await send() : { blobId: ready.blobId };
      let made: CapMap["files.create"]["out"] | undefined;
      for (let n = 1; n <= 20 && !made; n++) {
        try {
          made = (await data.call("files.create", {
            folderId,
            name: nameFor(name, n),
            content,
            mime,
            idempotencyKey: `${key}:${i}:${n}${again}`,
          })) as CapMap["files.create"]["out"];
        } catch (e) {
          // the server deletes a picked file after a day: it goes up again, once
          if (early && /blob is not in the store/.test(String((e as Error).message))) {
            early = false;
            again = ":again"; // a refused try is never run again under its own key
            spent(picked);
            content = await send();
            n--;
            continue;
          }
          if (!/duplicate/.test(JSON.stringify(e) + String((e as { code?: unknown })?.code ?? ""))) throw e;
        }
      }
      if (!made) throw new Error(`${f.name} could not be saved`);
      spent(picked);
      ids.push(made.file.fileId);
      onStored?.(ids.length);
    }
  } catch (e) {
    // the files stored before the failure are handed back on the error, so the send keeps them and a retry does not upload them again
    if (e !== null && typeof e === "object") (e as { stored?: string[] }).stored = [...ids];
    throw e;
  }
  return ids;
}

/** What is already in Files, so trying a send again stores nothing twice. */
const held = new WeakMap<File, string>();

/** Store the files not yet stored. Each try has its own key: the server never runs a refused or cut try again. */
export async function storeOnce(client: Parameters<typeof uploadAttachments>[0], files: readonly File[], message: string, onStored?: (n: number) => void, threadId?: string): Promise<string[]> {
  const todo = files.filter((f) => !held.has(f));
  const done = files.length - todo.length;
  const keep = (ids: readonly string[]): void => ids.forEach((id, k) => held.set(todo[k] as File, id));
  if (done) onStored?.(done);
  try {
    keep(await uploadAttachments(client, todo.map((f) => ({ name: f.name, mime: f.type, file: f })), `chat-attach:${message}:${globalThis.crypto.randomUUID()}`, (n) => onStored?.(done + n), threadId));
  } catch (e) {
    keep((e as { stored?: string[] }).stored ?? []);
    throw e;
  }
  return files.map((f) => held.get(f) as string);
}
