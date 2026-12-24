// Who, besides the person it is done for, can see a page an agent is about to write. The Gate asks this to decide whether the write waits for a yes, and to name those people on the question.
// Publishing finds its page by id, else by its owner and title (modules/sites/handlers/route.ts), and so does this. Anything that cannot be read throws: the caller then holds.

import type { AlsoShown } from "./page-files.ts";

export interface Reader {
  kind: string;
  id: string;
}
export interface PageAudience {
  name?: string;
  seenBy: Reader[];
}
type Read = (cap: string, input: unknown) => Promise<unknown>;

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error("A list could not be read.");
  return v;
};

async function pagesFor(read: Read, i: Record<string, unknown>, person: string): Promise<Record<string, unknown>[]> {
  const id = text(i["artifactId"]) ?? text(i["siteId"]);
  if (id) return [rec(rec(await read("sites.get", { siteId: id }))["site"])];
  const title = text(i["title"])?.trim();
  const found: Record<string, unknown>[] = [];
  for (let cursor: string | undefined, turn = 0; title; turn++) {
    const page = rec(await read("sites.list", { kind: "artifact", limit: 100, ...(cursor ? { cursor } : {}) }));
    found.push(...list(page["sites"]).map(rec).filter((s) => s["owner"] === person && s["name"] === title));
    cursor = text(page["next"]);
    if (!cursor) break;
    if (turn > 50) throw new Error("Too many pages to look through.");
  }
  return found;
}

export async function pageAudience(read: Read, input: unknown, person: string, agent?: string, alsoShown?: (folderId: string) => AlsoShown): Promise<PageAudience> {
  const i = rec(input);
  const pages = await pagesFor(read, i, person);
  const seen = new Map<string, Reader>();
  const add = (kind: string, id: string): void => {
    if ((kind === "person" && id === person) || (kind === "agent" && id === agent)) return;
    seen.set(`${kind}:${id}`, { kind, id });
  };
  const resources: { type: string; id: string }[] = [];
  const byAccess = (access: unknown): void => {
    if (access === "space") add("group", "grp_everyone");
    else if (access !== "private") add("link", "");
  };
  for (const p of pages) {
    const siteId = text(p["siteId"]);
    if (!siteId) throw new Error("The page could not be read.");
    resources.push({ type: "site", id: siteId });
    // a folder can be shared on its own, in Files. Only a call that writes words puts anything new in it: pointing the page at a folder writes nothing there.
    const own = ["html", "path", "fileId"].some((k) => text(i[k]) !== undefined) ? text(p["folderId"]) : undefined;
    if (own) resources.push({ type: "folder", id: own });
    byAccess(p["access"]);
    // the same folder can be behind another page, and a file in it can be shared alone: they show the new words too
    const also = own ? alsoShown?.(own) : undefined;
    for (const other of also?.pages ?? []) {
      if (other.id === siteId) continue;
      byAccess(other.access);
      add("person", other.owner);
      if (other.owner === person) resources.push({ type: "site", id: other.id });
    }
    for (const id of also?.files ?? []) resources.push({ type: "file", id });
  }
  for (const resource of resources)
    for (const s of list(rec(await read("access.shares_of", { resource }))["shares"])) {
      const who = rec(rec(rec(s)["grant"])["subject"]);
      add(String(who["kind"]), String(who["id"] ?? ""));
    }
  const name = text(pages[0]?.["name"]) ?? text(i["title"]);
  return { ...(name ? { name } : {}), seenBy: [...seen.values()] };
}
