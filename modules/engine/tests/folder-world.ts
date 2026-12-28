// A pretend Files for the folder sync tests (goal-folder.test.ts, chat-folder.test.ts).
import type { GoalFolderPorts } from "../goal-folder.ts";

interface F {
  id: string;
  folder: string;
  name: string;
  bytes: Buffer;
  version: number;
  deleted?: boolean;
  state: "clear" | "hidden" | "reviewed" | "needs_review" | "off";
  shown?: string;
  kind?: string;
}
interface D {
  id: string;
  parent: string | null;
  name: string;
  value: "on" | "off";
}
const err = (code: string): Error => Object.assign(new Error(code), { error: { code } });

export function world() {
  const files: F[] = [];
  const dirs: D[] = [{ id: "fld_root", parent: null, name: "Goal", value: "on" }];
  const writes: Array<{ cap: string; input: Record<string, unknown> }> = [];
  let n = 0;
  const blobs = new Map<string, Buffer>();
  const trashed: string[] = [];
  const put = (folder: string, name: string, text: string, extra: Partial<F> = {}): F => {
    const f: F = { id: `fil_${++n}`, folder, name, bytes: Buffer.from(text), version: 1, state: "clear", ...extra };
    files.push(f);
    return f;
  };
  const ports: GoalFolderPorts = {
    async read(cap, input) {
      const i = input as Record<string, unknown>;
      if (cap === "goals.get") return { goal: { folderId: "fld_root" } };
      if (cap === "files.list")
        return {
          files: files
            .filter((f) => f.folder === i.folder && !f.deleted)
            .map((f) => ({
              fileId: f.id,
              name: f.name,
              version: f.version,
              size: f.bytes.length,
              kind: f.kind ?? "text",
            })),
          folders: dirs.filter((d) => d.parent === i.folder).map((d) => ({ folderId: d.id, name: d.name })),
        };
      if (cap === "files.agent_states")
        return {
          files: files.filter((f) => f.folder === i.folderId).map((f) => ({ fileId: f.id, state: f.state })),
          folders: dirs.filter((d) => d.parent === i.folderId).map((d) => ({ folderId: d.id, value: d.value })),
        };
      if (cap === "files.get") {
        const f = files.find((x) => x.id === i.fileId);
        return { file: f ? { version: f.version, ...(f.deleted ? { deletedAt: 1 } : {}) } : undefined };
      }
      if (cap === "files.read") {
        const f = files.find((x) => x.id === i.fileId)!;
        if (f.state === "off" || f.state === "needs_review") throw err("permission.no_grant");
        return {
          base64: (f.state === "clear" ? f.bytes : Buffer.from(f.shown ?? "")).toString("base64"),
          truncated: false,
          version: f.version,
        };
      }
      throw new Error(`unexpected read ${cap}`);
    },
    async act(cap, input) {
      const i = input as Record<string, unknown>;
      writes.push({ cap, input: i });
      const bytesOf = (c: { base64?: string; blobId?: string }): Buffer =>
        c.blobId ? blobs.get(c.blobId)! : Buffer.from(String(c.base64), "base64");
      if (cap === "files.upload_url") {
        const id = `blb_${++n}`;
        blobs.set(id, Buffer.alloc(0));
        return { blobId: id, url: `/slot/${id}` };
      }
      if (cap === "files.write") {
        const f = files.find((x) => x.id === i.fileId)!;
        if (i.baseVersion !== f.version) throw err("validation.version_conflict");
        f.bytes = bytesOf(i.content as never);
        f.version++;
        return { file: { fileId: f.id, version: f.version } };
      }
      if (cap === "files.create") {
        if (files.some((x) => x.folder === i.folderId && x.name === i.name)) throw err("validation.duplicate");
        const f = put(String(i.folderId), String(i.name), "", { bytes: bytesOf(i.content as never) });
        return { file: { fileId: f.id, version: 1 } };
      }
      if (cap === "files.folder.create") {
        if (dirs.some((x) => x.parent === i.parentId && x.name === i.name)) throw err("validation.duplicate");
        const d: D = { id: `fld_${++n}`, parent: String(i.parentId), name: String(i.name), value: "on" };
        dirs.push(d);
        return { folder: { folderId: d.id } };
      }
      throw new Error(`unexpected act ${cap}`);
    },
  };
  ports.put = async (url, bytes) => {
    blobs.set(url.replace("/slot/", ""), Buffer.from(bytes));
  };
  const gate = { hold: false };
  const act0 = ports.act;
  ports.act = async (cap, input, who) => {
    if (cap !== "files.delete") return act0(cap, input, who);
    const f = files.find((x) => x.id === (input as { fileId: string }).fileId)!;
    writes.push({ cap, input: input as Record<string, unknown> });
    if (gate.hold) throw Object.assign(new Error("held"), { code: "permission.on_hold", taskId: `tsk_${f.id}` });
    f.deleted = true;
    trashed.push(f.id);
    return { deleted: true };
  };
  return { files, dirs, writes, put, ports, trashed, gate };
}
