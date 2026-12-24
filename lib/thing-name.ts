// What a thing is called, read through the module that has it. The caller brings the reader, so the name is only ever what that reader may see.
type Row = Record<string, unknown>;
export type Reader = (cap: string, input: Row) => Promise<unknown>;

const row = (v: unknown): Row | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : null);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);

/** Where the name of each kind of thing is read. */
const NAMED_BY: Partial<Record<string, readonly [cap: string, idField: string, row: string]>> = {
  agent: ["agents.get", "agentId", "agent"],
  automation: ["automations.get", "automationId", "automation"],
  channel: ["channels.get", "channelId", "channel"],
  file: ["files.get", "fileId", "file"],
  folder: ["files.folder.get", "folderId", "folder"],
  form: ["forms.get", "formId", "form"],
  kit: ["kits.get", "kitId", "kit"],
  mailbox: ["mail.mailbox.get", "mailboxId", "mailbox"],
  note: ["notes.get", "noteId", "note"],
  project: ["projects.get", "projectId", "project"],
  site: ["sites.get", "siteId", "site"],
  task: ["tasks.get", "taskId", "task"],
  terminal: ["terminal.get", "terminalId", "terminal"],
  thread: ["threads.get", "threadId", "thread"],
};

/** A record is kept under its type, and the type says which field is the name. Only the id is known here, so the types are asked in turn. */
async function recordName(read: Reader, id: string): Promise<string | undefined> {
  const types = row(await read("schema.types.list", {}))?.["types"];
  for (const type of Array.isArray(types) ? types.map(row) : []) {
    const found = row(await read("records.get_many", { type: type?.["key"], ids: [id] }))?.["rows"];
    const hit = Array.isArray(found) ? row(found[0]) : null;
    if (!hit) continue;
    const kind = row(row(await read("schema.types.get", { type: type?.["key"] }))?.["type"]);
    return text(row(hit["fields"])?.[text(kind?.["titleField"]) ?? ""]);
  }
  return undefined;
}

/** There is no read of one calendar: it is looked up among those the reader can see. */
async function calendarName(read: Reader, id: string): Promise<string | undefined> {
  const all = row(await read("calendar.list_calendars", { scope: "all" }))?.["calendars"];
  return text((Array.isArray(all) ? all.map(row) : []).find((c) => c?.["id"] === id)?.["title"]);
}

/** The name, or undefined when this kind has none here or it is empty. A reader that throws throws. */
export async function thingName(read: Reader, thing: { type: string; id: string }): Promise<string | undefined> {
  if (thing.type === "record") return recordName(read, thing.id);
  if (thing.type === "calendar") return calendarName(read, thing.id);
  const from = NAMED_BY[thing.type];
  if (!from) return undefined;
  const [cap, idField, field] = from;
  const found = row(row(await read(cap, { [idField]: thing.id }))?.[field]);
  return text(found?.["name"]) ?? text(found?.["title"]);
}
