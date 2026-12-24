// Compares two censuses (before and after an upgrade) and says what was lost, what changed and what was added.
//   node test/upgrade-1-to-2/compare.ts <before.json> <after.json>
// A row of the before is "kept" when the same primary key is in the after with the same value in every column the before had. A row that changed is allowed only for a table and column listed in EXPECTED below,
// each with the reason; any other change, and any lost row, fails the run (exit 1). Added rows and new columns and tables are only counted. Events are append only: every event of the before must be in the after, same hash.
import fs from "node:fs";

const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) {
  console.error("usage: node test/upgrade-1-to-2/compare.ts <before.json> <after.json>");
  process.exit(2);
}
type Row = Record<string, unknown>;
type Table = { count: number; pk: string[]; rows: Record<string, Row> };
type Census = { dbs: Record<string, Record<string, Table>>; events: Record<string, { count: number; hashes: Record<string, string> }>; files: Record<string, { bytes: number; sha256: string }> };
const before = JSON.parse(fs.readFileSync(beforeFile, "utf8")) as Census;
const after = JSON.parse(fs.readFileSync(afterFile, "utf8")) as Census;

/** table -> column -> why a change is right. A change anywhere else is a failure. */
const EXPECTED: Record<string, Record<string, string>> = JSON.parse(fs.existsSync(new URL("./expected-changes.json", import.meta.url)) ? fs.readFileSync(new URL("./expected-changes.json", import.meta.url), "utf8") : "{}");
/** A change that is right only for a row the upgrade itself marked: a folded message says where it came from, a folded chain says what it folded into, a promoted chain is listed now. */
// a thread that was written to by the upgrade: a folded reply arrived, or a quiet line "Replies continue in ..." was left where a long chain was listed on its own
const receivers = new Set(
  Object.entries(after.dbs["modules.db"]?.["chat_message"]?.rows ?? {})
    .filter(([key, m]) => m["movedFrom"] != null || !before.dbs["modules.db"]?.["chat_message"]?.rows[key])
    .map(([, m]) => String(m["thread"])),
);
const afterRows = (t: string): Row[] => Object.values(after.dbs["modules.db"]?.[t]?.rows ?? {});
const movedIds = new Set(afterRows("chat_message").filter((m) => m["movedFrom"] != null).map((m) => String(m["id"])));
const foldedThreads = new Set(afterRows("chat_thread").filter((t) => t["foldedInto"] != null).map((t) => String(t["id"])));
/** Search is an index made from the Space's data, not data: SQLite's own full-text tables are not compared row by row, and the one document a folded thread had is let go (its messages are in the parent now). */
const DERIVED = new Set(["search_vectors", "search_fts","search_fts_content", "search_fts_docsize", "search_fts_idx", "search_fts_data", "search_fts_config"]);
/** The full-text tables record search keeps for each kind of record, rebuilt the same way. */
const RECORD_SEARCH = /^qx_.+_fts(_content|_docsize|_idx|_data|_config)?$/;
const KEY_BY: Record<string, (r: Row) => string> = { search_docs: (r) => `${String(r["entity"])}|${String(r["id"])}` };
/** The daily clean-up jobs: one that was overdue runs when the server starts, its scheduled call is used up and the next one is booked. */
const TICK = "governance.jobs.tick";
const tickKey = (r: Row): string => [r["space"], r["input"]].map(String).join("|");
const nextTicks = new Set(afterRows("host_schedule").filter((r) => r["cap"] === TICK && r["state"] === "pending").map(tickKey));
/** A server-load reading older than a day is merged into its ten minutes, not dropped. */
const TEN_MINUTES = 600_000;
const bucket = (machine: unknown, t: number): string => [machine, Math.floor(t / TEN_MINUTES) * TEN_MINUTES].map(String).join("|");
const merged = new Set(afterRows("machines_point").filter((r) => r["res"] === 10).map((r) => bucket(r["machine_id"], Number(r["t"]))));
/** A private Assistant's folders are its person's alone (2.0). 1.0 had them under the shared Agents folder, held by the server, so everybody above could open them. A folder or file counts as one of them
 *  only when its top folder is the one that person's own Assistant uses, the upgrade cut it off from there, and the whole tree went to that person. */
const assistantFolders = new Map(afterRows("agents_agent").filter((r) => r["kind"] === "assistant" && r["folderId"] != null).map((r) => [String(r["folderId"]), String(r["ownerId"])]));
const resourcesBefore = before.dbs["modules.db"]?.["access_resources"]?.rows ?? {};
const resourcesById = new Map(afterRows("access_resources").map((r) => [String(r["id"]), r]));
const wasResource = new Map(Object.values(resourcesBefore).map((r) => [String(r["id"]), r]));
/** 1.0 held a folder itself, or in the company owner's name with its own mark on it. A folder a person made has neither. */
const heldByServer = (r: Row | undefined): boolean => r?.["owner_id"] === "svc_host" || (r?.["row_json"] != null && (JSON.parse(String(r["row_json"])) as Row)["spaceOwned"] === true);
function assistantPerson(id: string): string | null {
  const person = String(resourcesById.get(id)?.["owner_id"]);
  if (!heldByServer(wasResource.get(id))) return null;
  for (let at = resourcesById.get(id); at && String(at["owner_id"]) === person; at = resourcesById.get(String(at["parent_id"]))) {
    if (at["parent_id"] == null) return assistantFolders.get(String(at["id"])) === person && wasResource.get(String(at["id"]))?.["parent_id"] != null ? person : null;
  }
  return null;
}
/** Who a private Assistant belongs to, by the agent's id, and the chats there are. */
const assistantOwner = new Map(afterRows("agents_agent").filter((r) => r["kind"] === "assistant").map((r) => [String(r["id"]), String(r["ownerId"])]));
const chatIds = new Set(afterRows("chat_thread").map((r) => String(r["id"])));
const LOST_OK: Record<string, (r: Row) => boolean> = {
  // somebody else's way into a private Assistant's folder. The person's own access must still be there
  // the same for the private Assistant itself: nobody but its person may open it
  access_my_access: (r) =>
    r["via"] === "folder" && ![null, String(r["person"])].includes(r["resourceType"] === "agent" ? (assistantOwner.get(String(r["resourceId"])) ?? null) : assistantPerson(String(r["resourceId"]))),
  search_docs: (r) => r["entity"] === "thread" && foldedThreads.has(String(r["id"])),
  host_schedule: (r) => r["cap"] === TICK && r["state"] === "pending" && nextTicks.has(tickKey(r)),
  // not data: a note that a machine is busy right now, taken away when it is not
  machines_busy: () => true,
  machines_point: (r) => r["res"] === 1 && merged.has(bucket(r["machine_id"], Number(r["t"]))),
};
/** The audit clean-up has nowhere to archive to, in 1.0 as in 2.0, so its run at start says so and is tried again. */
const NO_ARCHIVE = "no archive store is wired";
const CONDITIONAL: Record<string, Array<{ when: (b: Row, a: Row) => boolean; columns: string[]; why: string }>> = {
  // a clean-up that ran at start books its next run. It must have removed nothing: a removal during an upgrade is a failure
  governance_job: [
    { when: (b, a) => Number(a["lastRunAt"]) > Number(b["lastRunAt"] ?? 0) && !a["lastRemoved"], columns: ["lastRunAt", "nextRunAt", "lastRemoved", "lastSkippedOnHold"], why: "an overdue clean-up ran" },
    { when: (_b, a) => String(a["kind"] ?? a["id"]) === "audit" && a["state"] === "failed", columns: ["lastRunAt", "nextRunAt", "state"], why: "the audit clean-up has nowhere to archive to" },
  ],
  // 1.0.1 has used up some of the tries already, so the last one may fall in the upgrade and the call is given up, as it would have been in 1.0.1
  host_schedule: [
    { when: (b, a) => a["cap"] === TICK && a["last_error"] === NO_ARCHIVE && (a["state"] === b["state"] || a["state"] === "dead"), columns: ["run_at", "tries", "last_error", "state"], why: "the audit clean-up is tried again, or given up" },
  ],
  network_endpoint: [{ when: (b, a) => a["state"] === "healthy" && Number(a["heartbeat_at"]) > Number(b["heartbeat_at"]), columns: ["heartbeat_at"], why: "the server says at its start that it is there" }],
  // the engine keeps one copy of each message by id, in the thread it last read it from: a reply that folded follows it to the parent, and the message a chain hung under (its copy pointed at the reply thread
  // in 1.0) points at its own thread again. Either way the copy now says what the chat module says.
  engine_messages: [
    {
      when: (_b, a) => {
        const m = after.dbs["modules.db"]?.["chat_message"]?.rows[String(a["id"])];
        return m !== undefined && m["thread"] === a["thread_id"] && m["threadSeq"] === a["thread_seq"];
      },
      columns: ["thread_id", "thread_seq", "depth"],
      why: "the engine's copy of a message agrees with the chat module after the upgrade",
    },
  ],
  // a row hangs under what it belongs to now: a project under its record, a task and its thread under the project and the task, a private automation under nothing but its owner
  access_resources: [
    { when: (_b, a) => assistantPerson(String(a["id"])) !== null, columns: ["owner_id", "parent_id", "row_json"], why: "a private Assistant's folders are its person's alone" },
    {
      when: (b, a) => {
        const [from, to] = [String(b["parent_id"]), a["parent_id"] == null ? "" : String(a["parent_id"])];
        if (a["type"] === "project") return from === "project" && to.startsWith("rec_");
        // a task made from a chat lives in that chat, so only the people in the chat see it
        if (a["type"] === "task") return from.startsWith("spc_") && (to.startsWith("rec_") || chatIds.has(to));
        if (a["type"] === "thread") return from.startsWith("spc_") && to.startsWith("tsk_");
        return a["type"] === "automation" && from.startsWith("spc_") && to === "";
      },
      columns: ["parent_id"],
      why: "a row moved under the thing it belongs to",
    },
  ],
  // only the reason a person has access is named differently; their level is a column of its own and must not change
  access_my_access: [
    { when: (b, a) => b["via"] === "folder" && (a["via"] === "grant" || a["via"] === "owner"), columns: ["via", "updated_at"], why: "access that came through a folder is now named by its grant or ownership" },
    { when: (b, a) => b["via"] === "owner" && a["via"] === "grant" && resourcesById.get(String(a["resourceId"]))?.["owner_id"] === a["person"], columns: ["via", "updated_at"], why: "a person has both a grant and the ownership, and still owns it: the other of the two is named" },
  ],
  // the same text is kept once and counted: a new file with it counts up. Fewer than before would be a lost file
  files_blob: [{ when: (b, a) => Number(a["refs"]) > Number(b["refs"]), columns: ["refs"], why: "a new file has the same content" }],
  chat_message: [{ when: (_b, a) => a["movedFrom"] != null, columns: ["thread", "threadSeq", "replyTo", "updated_at", "version"], why: "a reply folded into its parent moves to the end of it, quoting what it answered" }],
  chat_thread: [
    { when: (_b, a) => a["foldedInto"] != null, columns: ["closedAt", "closedBy", "closedHow", "updated_at", "version"], why: "a folded chain stays as a closed tombstone that points at its parent" },
    { when: (b, a) => a["projectId"] != null && a["scopeType"] === "project" && a["scopeId"] === a["projectId"] && b["scopeType"] == null && a["kind"] === "chat", columns: ["scopeType", "scopeId"], why: "a plain chat a person moved or filed under a project in 1.0 has the project as its scope (assign_project, pointers 2 and 5)" },
    { when: (_b, a) => a["projectId"] != null, columns: ["updated_at", "version"], why: "a chat put under its project was written to (the new projectId column)" },
    { when: (_b, a) => receivers.has(String(a["id"])), columns: ["updated_at", "version"], why: "a thread that received folded replies was written to" },
    { when: (b, a) => !b["listed"] && !!a["listed"], columns: ["listed", "title", "updated_at", "version"], why: "a chain too long to fold is listed as a thread of its own, with a title" },
  ],
};
/** tables whose primary key is rebuilt by a migration: compared by what the rebuild promises, not row by row */
const REBUILT: Record<string, (b: Table, a: Table) => string[]> = {
  engine_cli_sessions: (b, a) => {
    const problems: string[] = [];
    const newest = new Map<string, Row>();
    for (const r of Object.values(b.rows)) {
      const k = `${r["thread_id"]}|${r["agent_id"]}|${r["driver"]}`;
      const cur = newest.get(k);
      if (!cur || Number(r["at"]) >= Number(cur["at"])) newest.set(k, r);
    }
    for (const [k, r] of newest) {
      const got = Object.values(a.rows).find((x) => `${x["thread_id"]}|${x["agent_id"]}|${x["driver"]}` === k);
      if (!got) problems.push(`session for ${k} is gone`);
      else if (got["session_id"] !== r["session_id"]) problems.push(`session for ${k}: the newest (${String(r["session_id"])}) did not survive, ${String(got["session_id"])} did`);
    }
    if (a.count !== newest.size) problems.push(`expected ${newest.size} sessions after the re-key, found ${a.count}`);
    return problems;
  },
};

let lost = 0;
let unexpected = 0;
let kept = 0;
let added = 0;
let expectedChanges = 0;
let derived = 0;
let letGo = 0;
const lines: string[] = [];
const seenCols = new Map<string, number>();
for (const [db, tables] of Object.entries(before.dbs)) {
  for (const [name, bt] of Object.entries(tables)) {
    const at = after.dbs[db]?.[name];
    if (!at) {
      lines.push(`LOST TABLE ${db}.${name} (${bt.count} rows)`);
      lost += bt.count;
      continue;
    }
    const rebuilt = REBUILT[name];
    // a table is judged by the rebuild's promise only when it is in the rebuilt shape (no person in the key); after a rollback it is the 1.0 table again and every row must be there
    if (rebuilt && !at.pk.includes("person")) {
      const problems = rebuilt(bt, at);
      for (const p of problems) lines.push(`FAIL ${name}: ${p}`);
      unexpected += problems.length;
      kept += problems.length ? 0 : bt.count;
      continue;
    }
    if (DERIVED.has(name) || RECORD_SEARCH.test(name)) {
      derived += bt.count;
      continue;
    }
    // a search document is found by what it is about, not by its running number (a document that was indexed again has a new one)
    const byWhat = KEY_BY[name];
    const lookup = byWhat ? new Map(Object.values(at.rows).map((r) => [byWhat(r), r])) : null;
    for (const [key, brow] of Object.entries(bt.rows)) {
      const arow = lookup ? lookup.get(byWhat!(brow)) : at.rows[key];
      if (!arow) {
        if (LOST_OK[name]?.(brow)) {
          letGo++;
          continue;
        }
        lost++;
        if (lost <= 25) lines.push(`LOST ${name} ${key}`);
        continue;
      }
      const diffs = Object.keys(brow).filter((c) => JSON.stringify(brow[c]) !== JSON.stringify(arow[c] ?? null));
      if (!diffs.length) {
        kept++;
        continue;
      }
      const cond = (CONDITIONAL[name] ?? []).filter((x) => x.when(brow, arow));
      const bad = diffs.filter((c) => !EXPECTED[name]?.[c] && !EXPECTED[name]?.["*"] && !cond.some((x) => x.columns.includes(c)));
      if (bad.length) {
        unexpected++;
        for (const c of bad) seenCols.set(`${name}.${c}`, (seenCols.get(`${name}.${c}`) ?? 0) + 1);
      } else {
        expectedChanges++;
        kept++;
      }
    }
    added += Math.max(0, at.count - bt.count);
  }
}
for (const [col, n] of [...seenCols].sort()) lines.push(`CHANGED (not listed as expected) ${col}: ${n} rows`);
for (const [db, tables] of Object.entries(after.dbs)) for (const name of Object.keys(tables)) if (!before.dbs[db]?.[name]) lines.push(`new table ${db}.${name} (${tables[name]!.count} rows)`);

let eventsLost = 0;
let eventsKept = 0;
// log_meta holds the log's head, which moves on whenever the server writes an event; the events themselves (the other tables) must be there, same hash
for (const [t, bt] of Object.entries(before.events)) {
  if (t === "log_meta") continue;
  const at = after.events[t];
  for (const [k, h] of Object.entries(bt.hashes)) {
    if (at?.hashes[k] === h) eventsKept++;
    else {
      eventsLost++;
      if (eventsLost <= 5) lines.push(`EVENT lost or changed: ${t} ${k}`);
    }
  }
}
let filesLost = 0;
// two small markers the server rewrites at every start (which records it has announced); everything else in the folder must be byte for byte the same
const BOOKKEEPING_FILES = ["records-announce-repair.v1", "records-announced.seq"];
for (const [f, b] of Object.entries(before.files))
  if (!BOOKKEEPING_FILES.includes(f) && after.files[f]?.sha256 !== b.sha256) {
    filesLost++;
    lines.push(`FILE lost or changed: ${f}${after.files[f] ? " (changed)" : " (gone)"}`);
  }

const rowsBefore = Object.values(before.dbs).reduce((n, d) => n + Object.values(d).reduce((m, t) => m + t.count, 0), 0);
const rowsAfter = Object.values(after.dbs).reduce((n, d) => n + Object.values(d).reduce((m, t) => m + t.count, 0), 0);
for (const l of lines.slice(0, 60)) console.log(l);
console.log(`rows: ${rowsBefore} before, ${rowsAfter} after; ${kept} kept (${expectedChanges} with an expected change), ${added} added, ${lost} lost, ${unexpected} changed in a way not listed`);
console.log(`not compared row by row: ${derived} rows of the search index's own tables (rebuilt); ${letGo} search documents of folded threads let go on purpose`);
console.log(`events: ${eventsKept} kept with the same hash, ${eventsLost} lost or changed`);
console.log(`other files: ${filesLost} lost or changed of ${Object.keys(before.files).length}`);
const bad = lost + unexpected + eventsLost + filesLost;
console.log(bad ? `COMPARE FAILED (${bad})` : "COMPARE PASSED: nothing lost, nothing changed that was not expected");
process.exit(bad ? 1 : 0);
