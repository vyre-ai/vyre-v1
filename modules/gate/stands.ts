// What the person read is what goes out. A held call's input is fixed, but the things it points at (a file, a draft, a form, a site, an account) can change while it waits.
// standsFor reads them as they are: the names the card shows, and one mark over name, version and destination. park keeps the mark; release reads again and sends nothing if it differs.
// Which fields of which capability are read, and which cannot be and why, is stands-list.ts. What a thing holds inside it (files in a folder, attachments, keys) is stands-inside.ts.
// Anything that cannot be read is reported as unread, and then nothing goes out: two unread looks say nothing about whether it changed.
import type { Pin } from "../../lib/pinned-files.ts";
import type { Words } from "../../lib/pinned-words.ts";
import { visibleText } from "../../lib/visible-text.ts";
import { LOCKED } from "./stands-list.ts";
import { insideOf, recordOf, sourceSent, vaultFolder } from "./stands-inside.ts";
import { formLines } from "./stands-forms.ts";
import { ownerLine } from "./stands-owner.ts";
import { emptiedBy, tablesAsTheyStand } from "./stands-tables.ts";
import { wordsGoing } from "./stands-words.ts";
import { moving } from "./stands-moves.ts";
import { putWords } from "./stands-put.ts";
import { sha } from "./projections.ts";
import type { GateCtx, Hold } from "./projections.ts";
import type { Emptied } from "../../lib/table-words.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const pick = (o: Obj, keys: string): Obj => Object.fromEntries(keys.split(" ").map((k) => [k, o[k] ?? null]));
const text = (v: unknown): string => (typeof v === "string" ? v : "");

interface Reader {
  /** the word before the name on the card */
  label: string;
  cap: string;
  input: (id: string, all: Obj) => Obj;
  /** the name the person knows it by, and what must still be the same at Allow */
  read: (out: Obj) => { name: string; facts: unknown } | null;
}
const reader = (label: string, cap: string, input: Reader["input"], root: string, name: string, keys: string): Reader => ({
  label,
  cap,
  input,
  read: (out) => {
    const o = obj(out[root]);
    return Object.keys(o).length === 0 ? null : { name: text(o[name]), facts: pick(o, keys) };
  },
});
const by = (key: string): Reader["input"] => (id) => ({ [key]: id });

const READERS: Record<string, Reader> = {
  file: reader("File", "files.get", by("fileId"), "file", "name", "name version size folderId label deletedAt"),
  folder: reader("Folder", "files.folder.get", by("folderId"), "folder", "name", "name path parentId label source fileCount folderCount deletedAt"),
  draft: {
    label: "Draft",
    cap: "mail.message.get",
    input: by("messageId"),
    read: (out) => {
      const m = obj(out["message"]);
      return Object.keys(m).length === 0
        ? null
        : { name: text(m["subject"]), facts: [pick(m, "from to cc subject mailboxId"), out["bcc"] ?? null, out["text"] ?? null, out["html"] ?? null, out["attachments"] ?? null] };
    },
  },
  form: {
    label: "Form",
    cap: "forms.get",
    input: by("formId"),
    read: (out) => {
      const f = obj(out["form"]);
      return Object.keys(f).length === 0
        ? null
        : { name: text(f["name"]), facts: [pick(f, "name kind recordType slug state"), pick(out, "fields choices settings html css js logic theme")] };
    },
  },
  site: reader("Site", "sites.get", by("siteId"), "site", "name", "name kind url source folderId port service access computerId"),
  view: reader("View", "views.get", by("viewId"), "view", "title", "title kind type config filter group hidden sort colorRules shared"),
  project: reader("Project", "projects.get", by("projectId"), "project", "title", "title type status folderId"),
  automation: {
    label: "Automation",
    cap: "automations.get",
    input: by("automationId"),
    read: (out) => {
      const a = obj(out["automation"]);
      return Object.keys(a).length === 0
        ? null
        : { name: text(a["name"]), facts: [pick(a, "name version definition runsAs ownerId"), obj(out["draft"])["rev"] ?? null, obj(out["proposal"])["at"] ?? null] };
    },
  },
  kit: reader("Kit", "kits.get", by("kitId"), "kit", "title", "title version channel contents"),
  webhook: reader("Webhook", "webhooks.get", by("webhookId"), "webhook", "name", "name url eventTypes filter active"),
  connection: reader("Account", "connections.get", by("connectionId"), "connection", "title", "title connector owner scopes"),
  connector: reader("App", "connectors.get", by("key"), "connector", "title", "title version domains mode"),
  mailbox: reader("Mailbox", "mail.mailbox.get", by("mailboxId"), "mailbox", "address", "address title agentId ownerId provider privacy"),
  number: reader("Number", "telephony.number.get", by("numberId"), "number", "e164", "e164 title assigneeKind assigneeId route"),
  event: reader("Event", "calendar.get_event", by("eventId"), "event", "title", "title version startsAt endsAt attendees calendarId"),
  email: reader("Email", "email_builder.get", by("emailId"), "email", "name", "name subject mode html plain blocks"),
  template: reader("Template", "mail.template.get", (id, all) => ({ key: id, ...(all["documentId"] ? { documentId: all["documentId"] } : {}) }), "template", "title", "title version subject text html"),
  changeset: {
    label: "Changes",
    cap: "changesets.get",
    input: by("changesetId"),
    read: (out) => {
      const c = obj(out["changeset"]);
      return Object.keys(c).length === 0 ? null : { name: `${String(c["fileCount"] ?? 0)} files`, facts: [pick(c, "folderId added removed fileCount baseVersion"), out["files"] ?? null] };
    },
  },
  repo: {
    label: "Branch",
    cap: "git.status",
    input: by("folderId"),
    read: (out) =>
      typeof out["head"] !== "string" ? null : { name: `${text(out["branch"])} to ${(Array.isArray(out["remotes"]) ? out["remotes"] : []).map((r) => text(obj(r)["url"])).join(", ")}`, facts: pick(out, "head branch remotes") },
  },
  secret: reader("Key", "vault.item.get", by("itemId"), "item", "name", "name kind updatedAt lastRotatedAt allowedHosts"),
  meeting: reader("Meeting", "meetings.get", by("meetingId"), "meeting", "title", "title startsAt endsAt attendees"),
};

/** The kinds that are read from a list and found by their id. */
const LISTS: Record<string, { label: string; cap: string; rows: string; name: string; keys: string }> = {
  sender: { label: "Sent as", cap: "comms.senders.list", rows: "senders", name: "address", keys: "name address channel via" },
  calendar: { label: "Calendar", cap: "calendar.list_calendars", rows: "calendars", name: "title", keys: "title provider connectionId ownerId" },
};

/** The ids a field holds: one, a list, or a list of objects that carry a fileId. Text that is the content itself stays in the input, which is already fixed. */
const idsIn = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === "string" && x !== "" ? [x] : text(obj(x)["fileId"]) ? [text(obj(x)["fileId"])] : []));

type Seen = { name: string; facts: unknown; files?: Pin[]; words?: Words[]; unseen?: boolean; lines?: string[] } | null;
const pinOf = (fileId: string, version: unknown, name: unknown): Pin => ({ fileId, version: Number(version), name: String(name ?? "") });

async function look(ctx: GateCtx, kind: string, id: string, all: Obj): Promise<Seen> {
  if (kind === "record") return recordOf(ctx, id);
  if (kind === "secrets") return vaultFolder(ctx, id);
  const list = LISTS[kind];
  if (list) {
    const rows = obj(await ctx.call?.(list.cap, {}))[list.rows];
    const row = (Array.isArray(rows) ? rows.map(obj) : []).find((x) => x["id"] === id);
    return row ? { name: text(row[list.name]), facts: pick(row, list.keys) } : null;
  }
  const r = READERS[kind]!;
  const out = obj(await ctx.call?.(r.cap, r.input(id, all)));
  const seen = r.read(out);
  if (!seen) return null;
  const inside = await insideOf(ctx, kind, id, out);
  if (inside === null) return null;
  const files = kind === "file" ? [pinOf(id, obj(out["file"])["version"], obj(out["file"])["name"])] : kind === "draft" ? (inside as [string, number, unknown][]).map((v) => pinOf(...v)) : [];
  const words = kind === "draft" ? [{ key: `draft:${id}`, mark: text(out["stamp"]) }] : [];
  // a site that lives in a folder on a computer: what is in that folder is not ours to read
  const unseen = kind === "site" && text(obj(out["site"])["computerId"]) !== "";
  return { name: seen.name, facts: [seen.facts, inside], files, words, unseen, ...(kind === "form" ? { lines: formLines(out) } : {}) };
}

const LABELS: Record<string, string> = { record: "Record", secrets: "Keys in" };

async function readOne(ctx: GateCtx, kind: string, id: string, all: Obj): Promise<Seen> {
  try {
    const seen = await look(ctx, kind, id, all);
    if (!seen) return null;
    const label = LABELS[kind] ?? LISTS[kind]?.label ?? READERS[kind]!.label;
    return { name: seen.name ? `${label}: ${visibleText(seen.name, 80)}` : "", facts: seen.facts, files: seen.files ?? [], words: seen.words ?? [], unseen: seen.unseen ?? false, lines: seen.lines ?? [] };
  } catch {
    return null; // gone, or not readable
  }
}

type Asker = Parameters<NonNullable<GateCtx["readAs"]>>[0];

export interface Stands {
  about: string[];
  mark: string;
  /** something the call points at could not be read, so whether it changed cannot be told */
  unread: boolean;
  /** the files read here, as they were: a send going out on this look may load these versions and no other */
  files: Pin[];
  /** the draft words read here: a send going out on this look sends these and no others */
  words: Words[];
  /** a file or folder it points at that the asker can not open: nobody is asked, and no name is read for them */
  shut: boolean;
  /** a change of kind in a table: how many values it empties, for the card */
  empties?: Emptied;
}

const UNSEEN = "Vyre can not see whether this changes while you decide";

/** What the call points at lives outside: an outside app, a repository somebody else pushes to, a folder on a computer. The card says so, since no later look can. */
function outOfSight(capName: string, all: Obj): boolean {
  if (capName === "connectors.run") return true;
  if (!capName.startsWith("sites.")) return false;
  const source = obj(all["source"]);
  return text(source["repo"]) !== "" || text(source["path"]) !== "" && !text(source["folderId"]) || text(all["computerId"]) !== "";
}

/** The same look every time, as whoever asked, never with more rights: at the question, at Allow and when it leaves. */
function asAsker(ctx: GateCtx, who: Asker | undefined): GateCtx {
  const readAs = ctx.readAs;
  if (!who || !readAs) return ctx;
  return { ...ctx, call: async (cap, input) => readAs(who, cap, input) };
}

export async function standsFor(by: GateCtx, capName: string, input: unknown, who?: Asker & Partial<Pick<Hold, "approver">>): Promise<Stands> {
  const ctx = asAsker(by, who);
  const all = obj(input);
  const about: string[] = [];
  const facts: unknown[] = [];
  const owner = await ownerLine(by, capName, input, who);
  if (owner) about.push(owner);
  let unread = false;
  let shut = false;
  let empties: Emptied | undefined;
  const files: Pin[] = [];
  const words: Words[] = [];
  let unseen = outOfSight(capName, all);
  if (capName === "sites.deploy" && /^[0-9a-f]{40}$/.test(text(all["commit"]))) about.push(`Commit: ${text(all["commit"]).slice(0, 7)}`);
  if (capName === "mail.send" || capName === "mail.send_as")
    for (const [label, list] of [["Cc", all["cc"]], ["Bcc", all["bcc"]]] as const) {
      const to = (Array.isArray(list) ? list : []).map((p) => text(obj(p)["address"])).filter(Boolean);
      // every address, with how many there are: a list cut short would hide the one that matters
      if (to.length) about.push(`${label}${to.length > 3 ? ` (${to.length})` : ""}: ${visibleText(to.join(", "), Number.MAX_SAFE_INTEGER)}`);
    }
  for (const pair of (LOCKED[capName] ?? "").split(" ").filter(Boolean)) {
    const [field = "", kind = ""] = pair.split("=");
    for (const id of idsIn(all[field])) {
      const r = await readOne(ctx, kind, id, all);
      if (!r) {
        unread = true;
        if (kind === "file") shut = true;
      } else if (r.name && !about.includes(r.name)) about.push(r.name);
      if (capName === "forms.publish") about.push(...(r?.lines ?? []));
      facts.push([field, id, r?.facts ?? null]);
      files.push(...(r?.files ?? []));
      words.push(...(r?.words ?? []));
      unseen ||= r?.unseen ?? false;
    }
  }
  const source = LOCKED[capName] === undefined ? undefined : await sourceSent(ctx, capName, all);
  // a source named in the call (a site made from a folder or a file): the card names it too
  for (const [kind, id] of [["folder", text(obj(all["source"])["folderId"])], ["file", text(obj(all["source"])["fileId"])]] as const) {
    if (!id || LOCKED[capName] === undefined) continue;
    const r = await readOne(ctx, kind, id, all);
    if (!r) shut = true;
    else if (r.name && !about.includes(r.name)) about.push(r.name);
  }
  if (source === null) unread = true;
  if (source !== undefined) facts.push(["source", source]);
  if (capName === "schema.apply") {
    const tables = await tablesAsTheyStand(ctx, input);
    // an agent may not preview a change of tables itself: the change runs as the person it works for, so the values are counted as that person
    const person = who?.principal.kind === "agent" && who.actingFor?.startsWith("usr_") ? who.actingFor : undefined;
    const counted = await emptiedBy(person ? asAsker(by, { principal: { kind: "person", id: person } }) : ctx, input);
    if (tables === null || counted === null) unread = true;
    facts.push(["tables", tables]);
    // only what goes: one more value that fits does not close the question
    if (counted && Object.keys(counted).length > 0) facts.push(["emptied", Object.entries(counted).map(([k, n]) => [k, n.lost])]);
    if (counted) empties = counted;
  }
  if (capName === "terminal.file.put" && !unread) {
    const says = await putWords(ctx, text(all["fileId"]));
    if (says === null) unread = true;
    else about.push(says);
  }
  const going = await wordsGoing(by, capName, input, who);
  if (going === null) unread = true;
  else if (going.line) {
    about.unshift(going.line);
    facts.push(["words", going.facts]);
  }
  const moved = await moving(ctx, capName, input, who);
  if (moved === null) unread = true;
  else if (moved) {
    about.push(...moved.lines);
    facts.push(["moves", moved.facts]);
  }
  // the draft words stand after the dot, so a later look can tell that it is the words that changed
  if (unseen) about.unshift(UNSEEN);
  const shown = about.length > 12 ? [...about.slice(0, 11), `and ${about.length - 11} more`] : about;
  return { about: shown, mark: [await sha(facts), ...words.map((w) => w.mark)].join("."), unread, files, words, shut: shut && ctx !== by, ...(empties ? { empties } : {}) };
}
