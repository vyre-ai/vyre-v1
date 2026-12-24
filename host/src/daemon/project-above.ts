// Which project a thing belongs to, through whatever lies between: a chat, task, run, file, folder, record or Forum post, and what hangs on one of those (a comment, a mark, a goal, a site). Two checks at the door ask it: an archived project can only be read
// (archived-guard.ts), and what sits in a closed project reads as not there to somebody outside (invoke.ts, inClosedProject).
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";

/** The kinds of things that can be in a project, by how their ids start. */
export const KIND_OF = {
  prj: "project",
  thr: "thread",
  chn: "channel",
  tsk: "task",
  run: "run",
  fil: "file",
  fld: "folder",
  rec: "record",
  pst: "post",
  trn: "turn",
  msg: "message",
  hud: "huddle",
  pln: "plan",
  dif: "diff",
  fcm: "file_comment",
  mrk: "mark",
  rrq: "redact_request",
  chg: "changeset",
  rcm: "record_comment",
  gol: "goal",
  csc: "proposal",
  mnt: "mount",
  mdb: "database",
  sit: "site",
  dpl: "deployment",
  bkp: "site_backup",
  job: "site_job",
  wkr: "site_service",
  trm: "terminal",
  eml: "email",
  cfl: "conflict",
  res: "resolution",
} as const;
export type Kind = (typeof KIND_OF)[keyof typeof KIND_OF];
const ID = /^([a-z]{2,5})_[A-Za-z0-9-]+$/;
/** What an id names, or null when no such thing can be in a project. */
export function refOf(id: unknown): Ref | null {
  const prefix = typeof id === "string" ? ID.exec(id)?.[1] : undefined;
  return prefix !== undefined && Object.hasOwn(KIND_OF, prefix)
    ? { kind: KIND_OF[prefix as keyof typeof KIND_OF], id: id as string }
    : null;
}
/** What hangs on something else: its table, the column with its own id, and the columns that say where it is. */
export const HANGS_ON: Partial<Record<Kind, readonly (readonly [table: string, id: string, on: readonly string[]])[]>> =
  {
    post: [["forum_post", "id", ["project_id"]]],
    turn: [["engine_turns", "turn_id", ["thread_id"]]],
    message: [["chat_message", "id", ["thread"]]],
    huddle: [["huddles_huddle", "id", ["thread"]]],
    plan: [["chat_plan", "id", ["thread"]]],
    diff: [["console_assistant_diff", "diff_id", ["thread_id"]]],
    file_comment: [["files_comment", "id", ["file_id"]]],
    mark: [["files_mark", "id", ["target_id"]]],
    redact_request: [["files_redact_request", "id", ["file_id"]]],
    record_comment: [["records_comment", "id", ["record_id"]]],
    changeset: [["files_changeset", "id", ["folder_id"]]],
    goal: [["goals_goal", "id", ["project_id", "folder_id", "thread_id"]]],
    proposal: [["projects_proposal", "proposalId", ["projectId"]]],
    mount: [["mounts_mount", "id", ["folder_id"]]],
    database: [["mounts_database", "id", ["folder_id"]]],
    site: [["sites_site", "id", ["repo_folder_id", "target_folder"]]],
    deployment: [["sites_deployment", "id", ["site_id"]]],
    site_backup: [["sites_backup", "id", ["site_id"]]],
    site_job: [["sites_job", "id", ["site_id"]]],
    site_service: [["sites_service", "id", ["site_id"]]],
    terminal: [
      ["terminal_sessions", "terminal_id", ["folder_id", "run_id"]],
      ["terminal_tabs", "terminal_id", ["thread_id"]],
    ],
    email: [["email_builder_api_email", "id", ["folder_id"]]],
    conflict: [["conflicts_conflict", "id", ["recordId"]]],
    resolution: [["conflicts_resolution", "resolution_id", ["conflict_id"]]],
  };
export interface Ref {
  kind: Kind;
  id: string;
}
type Row = Record<string, unknown>;
const MAX = 256;

export interface ProjectAbove {
  rows(table: string, sql: string, ...args: unknown[]): Row[];
  /** what one thing hangs under, one step up */
  above(r: Ref): Ref[];
  /** every project over these things, the nearest first */
  projectsOver(start: readonly Ref[]): string[];
}

interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
}

export function createProjectAbove(d: {
  /** where the tables are: the modules' own, and the Space's, which holds the records and the comments on them */
  dbs: readonly Db[];
  /** a resource and everything above it, as access knows it: a task and a run live under their project */
  chain(id: string): readonly Pick<ResourceRow, "id" | "type">[] | null;
}): ProjectAbove {
  const there = new Map<string, Db>();
  /** A table that is not there yet (a module that never ran here) holds nothing. Any other failure is thrown: a check that can not look must not say yes. */
  const rows = (table: string, sql: string, ...args: unknown[]): Row[] => {
    const db =
      there.get(table) ??
      d.dbs.find((x) => x.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0);
    if (db === undefined) return [];
    there.set(table, db);
    return db.all(sql, ...args) as Row[];
  };

  /** What one thing hangs under. */
  const above = (r: Ref): Ref[] => {
    const out: Ref[] = [];
    const add = (kind: Kind, id: unknown): void => {
      if (typeof id === "string" && id !== "") out.push({ kind, id });
    };
    const projectBy = (column: "channelId" | "folderId" | "recordId"): void => {
      for (const p of rows("projects_project", `SELECT projectId FROM projects_project WHERE ${column} = ?`, r.id))
        add("project", p["projectId"]);
    };
    if (r.kind === "thread")
      for (const t of rows(
        "chat_thread",
        "SELECT kind, scopeType, scopeId, channelId, parentThreadId, projectId FROM chat_thread WHERE id = ?",
        r.id,
      )) {
        add("project", t["projectId"]);
        add("channel", t["channelId"]);
        add("thread", t["parentThreadId"]);
        if (t["kind"] === "run") add("run", t["scopeId"]);
        else if (t["kind"] === "thread" && t["scopeType"] === "task") add("task", t["scopeId"]);
      }
    if (r.kind === "channel") projectBy("channelId");
    if (r.kind === "record") projectBy("recordId");
    if (r.kind === "file")
      for (const f of rows("files_file", "SELECT folder_id FROM files_file WHERE id = ?", r.id))
        add("folder", f["folder_id"]);
    if (r.kind === "folder") {
      projectBy("folderId");
      for (const f of rows("files_folder", "SELECT parent_id FROM files_folder WHERE id = ?", r.id))
        add("folder", f["parent_id"]);
    }
    // where a site's own files come from is kept as one piece of JSON, and so is the file a page was made from
    if (r.kind === "site")
      for (const s of rows(
        "sites_site",
        `SELECT json_extract(CASE WHEN json_valid(source) THEN source END, '$.folderId') AS folder,
                json_extract(CASE WHEN json_valid(source) THEN source END, '$.fileId') AS file,
                json_extract(CASE WHEN json_valid(settings) THEN settings END, '$.fromFile') AS made
           FROM sites_site WHERE id = ?`,
        r.id,
      )) {
        add("folder", s["folder"]);
        add("file", s["file"]);
        add("file", s["made"]);
      }
    for (const [table, id, on] of HANGS_ON[r.kind] ?? [])
      for (const row of rows(table, `SELECT ${on.join(", ")} FROM ${table} WHERE ${id} = ?`, r.id))
        for (const column of on) {
          const up = refOf(row[column]);
          if (up !== null) out.push(up);
        }
    if (r.kind === "task" || r.kind === "run")
      for (const up of d.chain(r.id) ?? []) if (up.type === "project") add("project", up.id);
    return out;
  };

  const projectsOver = (start: readonly Ref[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const todo = [...start];
    for (let r = todo.shift(); r !== undefined && seen.size < MAX; r = todo.shift()) {
      const key = `${r.kind}:${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (r.kind === "project") out.push(r.id);
      todo.push(...above(r));
    }
    return out;
  };

  return { rows, above, projectsOver };
}
