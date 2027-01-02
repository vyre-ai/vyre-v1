// The sample set for Files: the harness and the tests. Never used on a live Space.
import { sample as share } from "../share/sample.ts";
import { memoryGuide } from "../../../../lib/memory-guide.ts";
import type { SampleSet } from "../provider/types.ts";

const GUIDE = memoryGuide("Mira", "");
const TURN = "Edited in a terminal turn";
const ver = (versionId: string, day: number, reason?: string) => ({ versionId, at: Date.UTC(2026, 11, day, 9), ...(reason ? { reason } : {}) });
const T = Date.UTC(2026, 11, 17, 9, 0, 0);
const min = (n: number): number => T - n * 60_000;
const file = (fileId: string, name: string, m: number, by: string, kind = "markdown") => ({ fileId, name, kind, updatedAt: min(m), updatedBy: by });
const folder = (folderId: string, name: string, fileCount: number) => ({ folderId, name, fileCount, folderCount: 0, createdBy: folderId === "f_web" ? "mira" : "otto" });

const FILES: Record<string, ReturnType<typeof file>[]> = {
  f_web: [file("x_price", "Pricing page", 2, "mira"), file("x_copy", "Home page copy", 12, "otto"), file("x_site", "Website", 27, "mira")],
  f_calls: [file("x_replies", "What clinics wrote back", 33, "otto"), file("x_prop", "Proposal for 40 seats", 26, "mira", "document")],
  f_inv: [file("x_inv", "12 invoices for December", 60, "mira", "pdf")],
  f_me: [],
  // a folder where Vyre's guide landed in the company's own notes, and an agent's own folder, which keeps it
  f_old: [file("g_agents", "AGENTS.md", 90000, "mira"), file("g_claude", "CLAUDE.md", 90001, "mira"), file("g_copy", "CLAUDE (agent copy).md", 90002, "otto")],
  f_mira: [file("g_mine", "CLAUDE.md", 90003, "mira")],
};
const VERSIONS: Record<string, ReturnType<typeof ver>[]> = {
  g_agents: [ver("a2", 9, TURN), ver("a1", 3)],
  g_claude: [ver("c2", 9, TURN), ver("c1", 8)],
  g_copy: [ver("k2", 9, "Saved"), ver("k1", 8)],
  g_mine: [ver("m1", 8)],
};
const TEXT: Record<string, string> = {
  g_agents: GUIDE,
  g_claude: GUIDE,
  g_copy: GUIDE,
  g_mine: GUIDE,
  a1: "# House rules\nWrite in short sentences.",
  c1: GUIDE,
  k1: GUIDE,
  x_copy: "# Fewer no-shows, without calling anyone\nYour front desk stops chasing people.\nPatients get a call that sounds like you.",
  x_replies: "# What clinics wrote back\n\"What would 40 seats cost?\"\n\"Call me after Christmas.\"",
  x_price: "# Pricing\nSolo $9\nTeam $29\nBusiness $59",
  x_prop: "# Proposal for Tidewater Clinic\nFront desk agents for 40 seats, starting on 1 January.",
};
const DIRS: Record<string, ReturnType<typeof folder>[]> = {
  f_projects: [folder("f_web", "Website", 3), folder("f_calls", "Demo calls", 2), folder("f_inv", "Invoices", 1)],
};
const trash = new Map<string, () => void>();
/** Take one thing out of the sample, remembering how to put it back. */
function bin<T extends object>(lists: Record<string, T[]>, key: keyof T, id: string): T | undefined {
  for (const list of Object.values(lists)) {
    const at = list.findIndex((x) => x[key] === id);
    if (at < 0) continue;
    const [item] = list.splice(at, 1);
    trash.set(id, () => void list.splice(at, 0, item!));
    return item;
  }
  return undefined;
}
/** Give one thing another name, refusing a name already beside it. */
function call<T extends { name: string }>(lists: Record<string, T[]>, key: keyof T, id: string, name: string): void {
  for (const list of Object.values(lists)) {
    const one = list.find((x) => x[key] === id);
    if (!one) continue;
    taken(list.map((x) => x.name), name);
    one.name = name;
  }
}
const taken = (names: readonly string[], name: string): void => {
  if (names.includes(name)) throw Object.assign(new Error("That name is already in this folder."), { code: "validation.duplicate" });
};
const every = (): ReturnType<typeof file>[] => Object.values(FILES).flat().sort((a, b) => b.updatedAt - a.updatedAt);

let limited = false;

export const sample: SampleSet = {
  ...share,
  "files.place.open": (input) => ((input as { folderId: string }).folderId === "f_web" ? { recordId: "rec_web", limited, mayLimit: !limited } : null),
  "files.place.limit": () => {
    limited = true;
    return { ok: true };
  },
  "files.place.uploadUrl": { url: "/upload/sample", blobId: "blb_sample" },
  "files.place.create": (input) => {
    const { folderId, name } = input as { folderId: string; name: string };
    const made = file(`x_new${every().length}`, name, 0, "you", "other");
    (FILES[folderId] ??= []).push(made);
    return { file: { fileId: made.fileId, name } };
  },
  "files.place.remove": (input) => {
    bin(FILES, "fileId", (input as { fileId: string }).fileId);
    return { deleted: true };
  },
  "files.place.restore": (input) => {
    trash.get((input as { fileId: string }).fileId)?.();
    return {};
  },
  "files.place.removeFolder": (input) => {
    bin(DIRS, "folderId", (input as { folderId: string }).folderId);
    return { deleted: true };
  },
  "files.place.restoreFolder": (input) => {
    trash.get((input as { folderId: string }).folderId)?.();
    return {};
  },
  "files.place.newFolder": (input) => {
    const { parentId, name } = input as { parentId: string; name: string };
    const list = (DIRS[parentId] ??= []);
    taken(list.map((f) => f.name), name);
    const made = { ...folder(`f_new${list.length}`, name, 0), createdBy: "you" };
    list.push(made);
    return { folder: made };
  },
  "files.place.rename": (input) => {
    const { fileId, name } = input as { fileId: string; name: string };
    call(FILES, "fileId", fileId, name);
    return {};
  },
  "files.place.renameFolder": (input) => {
    const { folderId, name } = input as { folderId: string; name: string };
    call(DIRS, "folderId", folderId, name);
    return {};
  },
  "files.place.move": (input) => {
    const { fileId, toFolderId } = input as { fileId: string; toFolderId: string };
    const was = bin(FILES, "fileId", fileId);
    if (was) (FILES[toFolderId] ??= []).push(was);
    return {};
  },
  "files.place.moveFolder": (input) => {
    const { folderId, toParentId } = input as { folderId: string; toParentId: string };
    const was = bin(DIRS, "folderId", folderId);
    if (was) (DIRS[toParentId] ??= []).push(was);
    return {};
  },
  "files.place.file": (input) => ({ file: { folderId: Object.keys(FILES).find((k) => FILES[k]!.some((f) => f.fileId === (input as { fileId: string }).fileId)) } }),
  "files.place.roots": { roots: [{ key: "personal", title: "Personal", folderId: "f_me", count: 0 }, { key: "projects", title: "Projects", folderId: "f_projects", count: 3 }] },
  "files.place.pages": { sites: [] },
  "files.place.changed": () => ({ files: every().slice(0, 6) }),
  "files.place.folder": (input) => {
    const id = (input as { folderId: string }).folderId;
    const folders = (DIRS[id] ?? []).map((f) => ({ ...f, parentId: id }));
    const files = (FILES[id] ?? []).map((f) => ({ ...f, folderId: id }));
    return { folders, files, total: folders.length + files.length };
  },
  "files.place.lists": { types: [{ key: "customers", plural: "Customers", rowCount: 214 }, { key: "leads", plural: "Leads", rowCount: 318 }] },
  "files.place.drives": { mounts: [{ folderId: "f_drive", name: "Marketing", provider: "Google Drive", state: "ok" }] },
  "files.place.databases": { databases: [{ databaseId: "mdb_shop", name: "Shop" }] },
  "files.place.dbTables": { tables: [{ id: "public.orders", schema: "public", name: "orders" }, { id: "public.customers", schema: "public", name: "customers" }] },
  "files.place.dbRows": { columns: [{ name: "id", type: "integer", key: true }, { name: "status", type: "text", key: false }], rows: [["1", "new"], ["2", "paid"]], more: false },
  "files.place.folderName": (input) => ({ folder: { name: ({ f_web: "Website", f_calls: "Demo calls", f_projects: "Projects", f_old: "Code", f_mira: "Mira" } as Record<string, string>)[(input as { folderId: string }).folderId] ?? "Folder", ...((input as { folderId: string }).folderId === "f_mira" ? { path: "Agents/Mira" } : {}) } }),
  "files.place.versions": (input) => ({ versions: VERSIONS[(input as { fileId: string }).fileId] ?? [] }),
  "files.place.versionText": (input) => {
    const { fileId, versionId } = input as { fileId: string; versionId?: string };
    return { text: TEXT[versionId && versionId !== VERSIONS[fileId]?.[0]?.versionId ? versionId : fileId] ?? "" };
  },
  "files.place.restoreVersion": (input) => {
    const { fileId, versionId } = input as { fileId: string; versionId: string };
    TEXT[fileId] = TEXT[versionId] ?? "";
    return {};
  },
  "files.place.findFolders": (input) => ({ folders: [folder("f_calls", "Demo calls", 2)].filter((f) => f.name.toLowerCase().includes((input as { q: string }).q.toLowerCase())).map((f) => ({ ...f, path: "Projects/Demo calls" })) }),
  "files.place.findFiles": (input) => ({ hits: every().filter((f) => f.name.toLowerCase().includes((input as { q: string }).q.toLowerCase())).map((f) => ({ id: f.fileId, title: f.name, updatedAt: f.updatedAt, path: `Projects/Website/${f.name}` })) }),
  "files.place.thumbs": { items: [] },
  "files.place.text": (input) => ({ text: TEXT[(input as { fileId: string }).fileId] ?? "" }),
  "files.place.chats": (input) => ({
    threads: (input as { folderId: string }).folderId === "f_web" ? [{ threadId: "th_hero", title: "Tighten the home page copy", preview: "Rewriting the first line of the home page.", with: [{ id: "mira", name: "Mira" }, { id: "you", name: "You" }], at: Date.parse("2026-12-17T08:00:00Z"), working: true }, { threadId: "th_price", title: "Check the pricing table", preview: "Two prices differ from the invoice template.", with: [{ id: "you", name: "You" }], at: Date.parse("2026-12-16T09:00:00Z") }, { threadId: "th_form", title: "Why the contact form fails", preview: "", with: [{ id: "otto", name: "Otto" }, { id: "you", name: "You" }], at: Date.parse("2026-12-10T09:00:00Z") }] : [],
  }),
  "files.place.who": [{ id: "plain|anthropic|claude-sonnet-5-6", name: "Claude \u00b7 Sonnet 5.6", group: "Claude" }, { id: "plain|openai|gpt-5", name: "ChatGPT \u00b7 GPT-5", group: "ChatGPT" }, { id: "mira", name: "Mira", group: "Agents" }],
  "files.place.startChat": { thread: { threadId: "th_new" } },
  "files.place.makeProject": { projectId: "prj_new" },
  "files.place.projectChat": { thread: { threadId: "th_new" } },
  "files.place.projectAsk": {},
  "files.place.agents": { agents: [{ id: "mira", name: "Mira" }, { id: "otto", name: "Otto" }] },
  "session.principals": [],
  "session.me": { id: "you", name: "You" },
};
