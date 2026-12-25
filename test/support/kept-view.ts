// What the kept-view tests share: a member who joins, what a person's folder list shows, and which path served a read (the kept view in place, or a rebuild).
// Joining is limited to 10 people a minute for one Space (members.accept), so a test file keeps well under ten members and a new group of tests gets its own file, with its own Space.
import { shareKept } from "../../modules/access/handlers/share.ts";
import { join } from "./member-hour.ts";
import type { Hour, Person } from "./member-hour.ts";

/** Whether the folder is in the person's lists: a member sees a folder shared with them under "shared", the owner sees their own under "personal". */
export const seesFolder = async (
  p: { call(cap: string, input?: Record<string, unknown>): Promise<unknown> },
  id: string,
  section: "personal" | "shared" = "shared",
): Promise<boolean> => {
  const out = (await p.call("access.lists", { type: "folder", section })) as { rows: Array<{ id: string }> };
  return out.rows.some((r) => r.id === id);
};

export const served = async <T>(read: () => Promise<T>): Promise<{ out: T; kept: boolean; built: boolean }> => {
  const k0 = shareKept.hits + shareKept.incremental;
  const b0 = shareKept.built;
  const out = await read();
  return { out, kept: shareKept.hits + shareKept.incremental > k0, built: shareKept.built > b0 };
};
export const forPerson = (p: Person) => ({ kind: "person", id: p.personId });

/** The helpers that need the running Space; `hour` is asked at each call, because it boots after the file is read. */
export function keptView(hour: () => Hour) {
  async function member(label: string, username: string): Promise<Person> {
    const h = hour();
    const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
    const role = roles.find((r) => r.name === "Member")!;
    const inv = await h.owner.call("members.invites.create", { role: role.id, email: `${username}@firm.test` });
    const p = h.person(label, username, `${username}@firm.test`, `${username} horse battery staple 9`);
    await join(h, p, decodeURIComponent(new URL(String(inv.link)).pathname.split("/").pop()!), { device: "web" });
    return p;
  }
  const folderIn = async (parent: string | undefined, name: string, key: string): Promise<string> => {
    const made = (await hour().owner.call("files.folder.create", { parentId: parent, name, idempotencyKey: key })) as {
      folder: { folderId: string };
    };
    return made.folder.folderId;
  };
  const personalRoot = async (): Promise<string> => {
    const tree = (await hour().owner.call("files.tree", {})) as { roots: Array<{ key: string; folderId?: string }> };
    return tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)!.folderId!;
  };
  return { member, folderIn, personalRoot };
}
