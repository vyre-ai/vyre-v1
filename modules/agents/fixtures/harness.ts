// Test harness for the agents module: a real in-memory SQLite behind the host's ctx.db guard (agents_* tables only), a recording ctx, a clock the tests move, an in-memory Files (folders, files,
// versions, a lint that refuses an agent.toml that does not pass) standing in for the capabilities the module calls, and checks against the frozen contract.
import { ProjectionHost } from "../../../kernel/src/store/projection.ts";
import { registry } from "../../../generated/registry.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import type { RawDb } from "../../../host/src/ctx/db.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import { checkToml } from "../projections.ts";
import type { AgentsCtx, Principal } from "../projections.ts";

export const NOW = 1_760_000_000_000;
export const TRACE = "0123456789abcdef0123456789abcdef";
export const SPACE = "spc_agentstest";
export const DANA = "usr_dana";
export const MAYA = "usr_maya";
export const LEO = "usr_leo";

export interface Emitted {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
}

type Handler = (input: any, opts?: { idempotencyKey?: string }) => unknown;
const fail = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { error: { code, message } });
};

interface FileVersion {
  versionId: string;
  n: number;
  text: string;
  by: string;
  at: number;
  reason?: string;
}
interface FakeFile {
  fileId: string;
  folderId: string;
  name: string;
  versions: FileVersion[];
  deletedAt?: number;
}
interface FakeFolder {
  folderId: string;
  parentId?: string;
  name: string;
  deleted: boolean;
}

/** Files in memory: the capabilities agents calls, with the rules that matter to it (names unique in a folder, a version per save, a lint on agent.toml). */
export function fakeFiles(clock: { t: number }) {
  const folders = new Map<string, FakeFolder>();
  const files = new Map<string, FakeFile>();
  const keys = new Map<string, unknown>();
  /** Agent principals access knows, whether or not the agents module has a record for them (the seed writes some straight to the log). */
  const homeGrants: Array<{
    resource: { type: string; id: string };
    subject: { kind: string; id: string };
    level: string;
    source?: string;
  }> = [];
  const principals: Array<{
    id: string;
    kind: "agent" | "actor";
    name: string;
    owner?: string;
    status: "active" | "removed";
  }> = [];
  const calls: Array<{ cap: string; input: unknown; opts?: { idempotencyKey?: string } }> = [];
  const wakes = new Map<
    string,
    {
      id: string;
      owner: { id: string };
      when: { cron: string; tz: string };
      active: boolean;
      cancelled: boolean;
      nextAt?: number | undefined;
      input: Record<string, unknown>;
    }
  >();
  const settings: Record<string, unknown> = {};
  let n = 0;
  const next = (prefix: string): string => `${prefix}_${(++n).toString(36).padStart(6, "0")}`;
  const path = (id: string): string => {
    const f = folders.get(id)!;
    return f.parentId ? `${path(f.parentId)}/${f.name}` : f.name;
  };
  const folderOut = (f: FakeFolder) => ({
    folderId: f.folderId,
    ...(f.parentId ? { parentId: f.parentId } : {}),
    name: f.name,
    path: path(f.folderId),
  });
  const fileOut = (f: FakeFile) => ({
    fileId: f.fileId,
    folderId: f.folderId,
    name: f.name,
    version: f.versions.length,
    ...(f.deletedAt !== undefined ? { deletedAt: f.deletedAt } : {}),
  });
  const addVersion = (f: FakeFile, text: string, by: string, reason?: string): FileVersion => {
    const v: FileVersion = {
      versionId: next("ver"),
      n: f.versions.length + 1,
      text,
      by,
      at: clock.t,
      ...(reason !== undefined ? { reason } : {}),
    };
    f.versions.push(v);
    return v;
  };
  const file = (id: string): FakeFile => files.get(id) ?? fail("validation.not_found", "no such file");
  const root = (name: string): string => {
    const id = next("fld");
    folders.set(id, { folderId: id, name, deleted: false });
    return id;
  };
  const agentsRoot = root("Agents");

  const handlers: Record<string, Handler> = {
    // nothing is on legal hold unless a test says so
    "host.hook.call.governance.on_hold": () => ({ held: [], overridden: false }),
    // what chat and files say an agent has, asked before it is deleted for good: nothing on hold
    "host.hook.call.chat.erase_agent": () => ({}),
    "host.hook.call.files.erase_agent": () => ({}),
    "host.hook.call.memory.erase_agent": () => ({}),
    // what a fresh start would take: an empty Space unless a test says otherwise
    "host.hook.call.files.fresh_start": () => ({ files: [], go: 0 }),
    "host.hook.call.files.fresh_start_plan": () => ({ moves: [] }),
    "host.hook.call.files.fresh_start_close": () => ({ left: 0 }),
    "host.hook.call.terminal.fresh_start": () => ({ folders: 0, people: 0 }),
    "host.hook.call.memory.fresh_start": () => ({ stay: 0, go: 0, moveOut: 0 }),
    "host.hook.call.backup.fresh_start": () => ({ backupId: "bkp_test" }),
    "host.hook.call.backup.fresh_start_look": () => ({ ready: true }),
    "host.hook.call.chat.fresh_start_left": () => ({ left: 0 }),
    "host.hook.call.chat.fresh_start_clear": () => ({ held: false, ids: [], left: 0 }),
    "host.hook.call.memory.fresh_start_clear": () => ({ held: false, moved: 0, erased: 0 }),
    "host.hook.call.projects.new_chats": () => ({ done: true }),
    "host.hook.call.tasks.chats_gone": () => ({ done: true }),
    "host.hook.call.search.fresh_start_clear": () => ({ done: true }),
    "host.hook.call.chat.fresh_start": () => ({ chats: 0, channels: 0, messages: 0 }),
    // the Vault's list of what the caller may use, asked before a key is named in an address: no items unless a test says otherwise
    "vault.items.list": () => ({ items: [] }),
    // agents.create shares the new folder to an owner who is not the asker (ruling 88): the share is recorded in `calls`
    // agents.set_owner asks who the new owner is and moves ownership of the agent and its folder (ruling 88)
    "access.principals.get": (i) => {
      const id = String((i["principal"] as { id: string }).id);
      return {
        principal: {
          id,
          kind: "person",
          name: id,
          status: id === "usr_gone" ? "removed" : "active",
          roles: [],
          groups: [],
          createdAt: 0,
        },
      };
    },
    // scheduler.can_hold: everyone may hold work unless a test answers otherwise (world.answer)
    "scheduler.can_hold": () => ({ ok: true, reasons: [] }),
    // the scheduler's wake table, as far as agents uses it: one wake per routine, in the order the calls came
    "scheduler.schedule": (i) => {
      const owner = i["owner"] as { id: string };
      if ([...wakes.values()].some((w) => w.owner.id === owner.id && !w.cancelled))
        throw Object.assign(new Error("exists"), { error: { code: "validation.precondition_failed" } });
      const id = `sch_${(wakes.size + 1).toString(36).padStart(8, "0")}`;
      wakes.set(id, {
        id,
        owner,
        when: i["when"] as { cron: string; tz: string },
        active: true,
        cancelled: false,
        nextAt: i["nextAt"] as number | undefined,
        input: i,
      });
      return { scheduleId: id, nextAt: i["nextAt"] };
    },
    "scheduler.get": (i) => {
      const w = wakes.get(String(i["scheduleId"]));
      if (!w || w.cancelled) throw Object.assign(new Error("none"), { error: { code: "validation.not_found" } });
      return {
        schedule: { id: w.id, when: w.when, active: w.active, ...(w.nextAt !== undefined ? { nextAt: w.nextAt } : {}) },
      };
    },
    "scheduler.list": (i) => {
      const own = i["owner"] as { kind: string; id: string } | undefined;
      return {
        schedules: [...wakes.values()]
          .filter((w) => !w.cancelled && (!own || w.owner.id === own.id))
          .map((w) => ({ id: w.id, owner: { kind: "agent_routine", id: w.owner.id }, active: w.active })),
      };
    },
    "scheduler.reschedule": (i) => {
      const w = wakes.get(String(i["scheduleId"]))!;
      w.when = i["when"] as { cron: string; tz: string };
      return { schedule: { id: w.id } };
    },
    "scheduler.pause": (i) => {
      wakes.get(String(i["scheduleId"]))!.active = false;
      return { schedule: { id: String(i["scheduleId"]) } };
    },
    "scheduler.resume": (i) => {
      wakes.get(String(i["scheduleId"]))!.active = true;
      return { schedule: { id: String(i["scheduleId"]) } };
    },
    "scheduler.cancel": (i) => {
      wakes.get(String(i["scheduleId"]))!.cancelled = true;
      return { canceled: true };
    },
    "access.transfer_ownership": () => true,
    "projects.get": (i) => ({ project: { projectId: (i as { projectId: string }).projectId } }),
    "access.share": (i) => ({
      grant: { id: "gnt_fake", subject: i["subject"], resource: i["resource"], level: i["level"] },
    }),
    "files.folder.search": (i) => ({
      folders: [...folders.values()]
        .filter((f) => !f.deleted && f.name.toLowerCase().includes(String(i.q).toLowerCase()))
        .map(folderOut),
    }),
    "files.folder.create": (i, o) => {
      const k = o?.idempotencyKey ? `fc:${o.idempotencyKey}` : undefined;
      if (k && keys.has(k)) return keys.get(k);
      if (![...folders.values()].some((f) => f.folderId === i.parentId)) fail("validation.bad_input", "no such parent");
      if ([...folders.values()].some((f) => !f.deleted && f.parentId === i.parentId && f.name === i.name))
        fail("validation.duplicate", "a folder with that name exists");
      const id = next("fld");
      folders.set(id, { folderId: id, parentId: i.parentId, name: i.name, deleted: false });
      const out = { folder: folderOut(folders.get(id)!) };
      if (k) keys.set(k, out);
      return out;
    },
    "files.folder.rename": (i) => {
      const f = folders.get(i.folderId) ?? fail("validation.not_found", "no such folder");
      if (
        [...folders.values()].some(
          (x) => x.folderId !== f.folderId && !x.deleted && x.parentId === f.parentId && x.name === i.name,
        )
      )
        fail("validation.duplicate", "a folder with that name exists");
      f.name = i.name;
      return { folder: folderOut(f) };
    },
    "files.folder.delete": (i) => {
      (folders.get(i.folderId) ?? fail("validation.not_found", "no such folder")).deleted = true;
      return { deleted: true };
    },
    "files.folder.restore": (i) => {
      const f = folders.get(i.folderId) ?? fail("validation.not_found", "no such folder");
      f.deleted = false;
      return { folder: folderOut(f) };
    },
    "files.create": (i, o) => {
      const k = o?.idempotencyKey ? `fi:${o.idempotencyKey}` : undefined;
      if (k && keys.has(k)) return keys.get(k);
      if ([...files.values()].some((f) => f.deletedAt === undefined && f.folderId === i.folderId && f.name === i.name))
        fail("validation.duplicate", "a file with that name exists");
      const f: FakeFile = { fileId: next("fil"), folderId: i.folderId, name: i.name, versions: [] };
      files.set(f.fileId, f);
      addVersion(f, i.content?.text ?? "", "usr_system", "Created");
      const out = { file: fileOut(f) };
      if (k) keys.set(k, out);
      return out;
    },
    "access.share": (i) => {
      const g = homeGrants.find(
        (x) =>
          x.resource.id === i.resource.id &&
          x.subject.kind === i.subject.kind &&
          x.subject.id === i.subject.id &&
          x.source === i.source,
      );
      if (g) g.level = i.level;
      else homeGrants.push({ resource: i.resource, subject: i.subject, level: i.level, source: i.source });
      return { grant: { id: next("gnt") } };
    },
    "access.shares_of": (i) => ({
      shares: homeGrants
        .filter((x) => x.resource.id === i.resource.id)
        .map((g) => ({
          grant: { ...g, id: "gnt_x", conditions: {}, by: "usr_x", createdAt: clock.t },
          through: "direct",
        })),
    }),
    "access.principals.list": (i) => ({
      principals: principals
        .filter((p) => i.kind === undefined || p.kind === i.kind)
        .map((p) => ({ ...p, roles: [], groups: [], createdAt: clock.t })),
    }),
    "files.get": (i) => ({ file: fileOut(file(i.fileId)) }),
    "files.delete": (i) => {
      file(i.fileId).deletedAt = clock.t;
      return { deleted: true };
    },
    "files.restore": (i) => {
      const f = file(i.fileId);
      delete f.deletedAt;
      if (i.toFolderId) f.folderId = i.toFolderId;
      return { file: fileOut(f) };
    },
    "files.move": (i) => {
      const f = file(i.fileId);
      const name = i.name ?? f.name;
      if (
        [...files.values()].some(
          (x) => x.fileId !== f.fileId && x.deletedAt === undefined && x.folderId === i.toFolderId && x.name === name,
        )
      )
        fail("validation.duplicate", "a file with that name exists");
      f.folderId = i.toFolderId;
      f.name = name;
      return { file: fileOut(f) };
    },
    "files.list": (i) => {
      const parent = i.folder as string | undefined;
      return {
        files:
          parent === undefined
            ? []
            : [...files.values()].filter((f) => f.folderId === parent && f.deletedAt === undefined).map(fileOut),
        folders: [...folders.values()]
          .filter((f) => !f.deleted && (parent === undefined ? f.parentId === undefined : f.parentId === parent))
          .map(folderOut),
      };
    },
    "files.read": (i) => {
      const f = file(i.fileId);
      const v = i.versionId
        ? (f.versions.find((x) => x.versionId === i.versionId) ?? fail("validation.not_found", "no such version"))
        : f.versions[f.versions.length - 1]!;
      return { text: v.text, mime: "text/plain", size: v.text.length, version: v.n, truncated: false };
    },
    "files.save": (i) => {
      const f = file(i.fileId);
      if (f.name === "agent.toml") {
        const c = checkToml(i.text, { before: f.versions[f.versions.length - 1]?.text ?? "" });
        if (!c.ok)
          fail("validation.precondition_failed", `Not saved: ${c.errors[0]?.message ?? "the lint found an error."}`);
      }
      if (!["AGENT.md", "agent.toml", "VYRE.md"].includes(f.name))
        fail("validation.precondition_failed", "files.save is for guidance files");
      const v = addVersion(f, i.text, "usr_saver", i.reason);
      return {
        versionId: v.versionId,
        n: v.n,
        lint: { file: "other", lines: 0, state: "ok", overrides: [], secrets: [], problems: [] },
        added: 0,
        removed: 0,
      };
    },
    "files.write": (i) => {
      const f = file(i.fileId);
      const v = addVersion(f, i.content?.text ?? "", "usr_writer", i.reason);
      return { file: fileOut(f), versionId: v.versionId };
    },
    "files.versions": (i) => ({
      versions: [...file(i.fileId).versions].reverse().map((v) => ({
        versionId: v.versionId,
        n: v.n,
        by: v.by,
        at: v.at,
        ...(v.reason !== undefined ? { reason: v.reason } : {}),
      })),
    }),
    "files.restore_version": (i) => {
      const f = file(i.fileId);
      const old =
        f.versions.find((x) => x.versionId === i.versionId) ?? fail("validation.not_found", "no such version");
      const v = addVersion(f, old.text, "usr_restorer", `Restored version ${old.n}`);
      return { file: fileOut(f), versionId: v.versionId };
    },
    "settings.get": (i) => ({ row: { key: i.key, value: settings[i.key] ?? "suggest" } }),
    "tasks.create": (i) => ({ task: { id: next("tsk"), title: i.title } }),
    "tasks.withdraw": (i) => ({ task: { id: i.taskId } }),
  };

  return {
    root: agentsRoot,
    folders,
    files,
    calls,
    handlers,
    wakes,
    principals,
    homeGrants,
    answer(cap: string, f: Handler) {
      handlers[cap] = f;
    },
    setting(key: string, value: unknown) {
      settings[key] = value;
    },
    folderNamed(name: string, parent?: string): FakeFolder | undefined {
      return [...folders.values()].find((f) => !f.deleted && f.name === name && f.parentId === parent);
    },
    /** Everything under a folder as relative paths (files and folders). */
    tree(folderId: string): string[] {
      const out: string[] = [];
      const walk = (id: string, prefix: string): void => {
        for (const f of folders.values())
          if (!f.deleted && f.parentId === id) {
            out.push(`${prefix}${f.name}/`);
            walk(f.folderId, `${prefix}${f.name}/`);
          }
        for (const f of files.values()) if (f.folderId === id) out.push(`${prefix}${f.name}`);
      };
      walk(folderId, "");
      return out.sort();
    },
    fileIn(folderId: string, name: string): FakeFile | undefined {
      return [...files.values()].find((f) => f.folderId === folderId && f.name === name);
    },
    text(fileId: string): string {
      const f = file(fileId);
      return f.versions[f.versions.length - 1]!.text;
    },
    /** A person saves a file in Files, outside the module. Returns the event the host would then raise. */
    edit(
      fileId: string,
      text: string,
      by = DANA,
    ): { payload: { fileId: string; versionId: string; n: number; by: string } } {
      const f = file(fileId);
      const v = addVersion(f, text, by, "Edited by hand");
      return { payload: { fileId, versionId: v.versionId, n: v.n, by } };
    },
    /** A template file in the Space's Agent template folder. */
    templateFile(path: string, text: string): void {
      let home = [...folders.values()].find(
        (f) => !f.deleted && f.name === "Agent template" && f.parentId === undefined,
      )?.folderId;
      if (!home) home = root("Agent template");
      const parts = path.split("/");
      let parent = home;
      for (const part of parts.slice(0, -1)) {
        const found = [...folders.values()].find((f) => f.parentId === parent && f.name === part);
        parent = found
          ? found.folderId
          : (() => {
              const id = next("fld");
              folders.set(id, { folderId: id, parentId: parent, name: part, deleted: false });
              return id;
            })();
      }
      const name = parts[parts.length - 1] as string;
      const old = [...files.values()].find((f) => f.folderId === parent && f.name === name);
      if (old) {
        addVersion(old, text, "usr_admin", "Changed");
        return;
      }
      const f: FakeFile = { fileId: next("fil"), folderId: parent, name, versions: [] };
      files.set(f.fileId, f);
      addVersion(f, text, "usr_admin", "Created");
    },
  };
}
export type FakeFiles = ReturnType<typeof fakeFiles>;

/** A real in-memory SQLite, opened through the kernel's projection host (modules never import node:sqlite, boundary B2). */
export function openRaw(): RawDb & { tx<T>(fn: () => T): T } {
  const host = ProjectionHost.open({ path: ":memory:", space: SPACE, projections: [] });
  return {
    all: (sql, ...args) => host.tx.all(sql, ...args),
    run: (sql, ...args) => ({ changes: host.tx.run(sql, ...args).changes }),
    tx: (fn) => {
      host.tx.run("SAVEPOINT harness_batch");
      try {
        const out = fn();
        host.tx.run("RELEASE harness_batch");
        return out;
      } catch (e) {
        host.tx.run("ROLLBACK TO harness_batch");
        host.tx.run("RELEASE harness_batch");
        throw e;
      }
    },
  };
}

export interface HarnessOptions {
  raw?: RawDb;
  principal?: Principal;
  actingFor?: string;
  clock?: { t: number };
  files?: FakeFiles;
  /** Permissions the caller holds, by action and resource. Default: everything. */
  allow?: (action: { perm: string | null; level: string }, resource: { type: string; id: string | null }) => boolean;
}

export function harness(o: HarnessOptions = {}) {
  const raw = o.raw ?? openRaw();
  const clock = o.clock ?? { t: NOW };
  const emitted: Emitted[] = [];
  const warned: string[] = [],
    errored: { msg: string; attrs?: Record<string, unknown> }[] = [];
  const world = o.files ?? fakeFiles(clock);
  let allow = o.allow ?? (() => true);
  const db = scopedDb("agents", raw, TRACE);
  // the chat's own answer to "may this person see it" (chat.visible_to_me, asked through the host): yes, unless a test answers otherwise
  let sees = (_person: string, _r: { type: string; id: string }): boolean => true;
  // each person on their own rights, as the server answers it (ctx.mayAll): yes, unless a test answers otherwise
  let may = (_person: string, _level: string, _id: string): boolean => true;
  const ctx: AgentsCtx = {
    mayAll: (people, action, resource) => people.every((p) => may(p, action.level, String(resource.id))),
    chatSees: async (person, r) => sees(person, r),
    space: SPACE,
    principal: o.principal ?? { kind: "person", id: DANA },
    ...(o.actingFor === undefined ? {} : { actingFor: o.actingFor }),
    trace: { traceId: TRACE },
    now: () => clock.t,
    db,
    emit(name, subject, payload) {
      emitted.push({ name, subject, payload: payload as Record<string, unknown> });
      return null;
    },
    async call(cap, input, opts) {
      world.calls.push({ cap, input, opts });
      // nothing here came from outside unless a test answers otherwise
      const f = world.handlers[cap] ?? (cap === "gate.text.outside" ? () => ({ outside: [] }) : undefined);
      if (!f)
        throw Object.assign(new Error(`${cap} is not available`), {
          error: { code: "internal.unavailable", message: `${cap} is not available` },
        });
      return f(input, opts);
    },
    authorize: (action, resource) => ({ effect: allow(action, resource) ? "allow" : "deny" }),
    log: {
      warn(msg) {
        warned.push(msg);
      },
      error(msg, attrs) {
        errored.push({ msg, ...(attrs ? { attrs } : {}) });
      },
    },
  };
  const h = {
    ctx,
    raw,
    db,
    emitted,
    clock,
    world,
    warned,
    errored,
    advance(ms: number) {
      clock.t += ms;
    },
    chatAnswers(f: (person: string, r: { type: string; id: string }) => boolean) {
      sees = f;
    },
    mayAnswers(f: (person: string, level: string, id: string) => boolean) {
      may = f;
    },
    allowOnly(f: NonNullable<HarnessOptions["allow"]>) {
      allow = f;
    },
    rows(sql: string, ...args: unknown[]): Record<string, unknown>[] {
      return db.all(sql, ...args) as Record<string, unknown>[];
    },
    named(name: string): Emitted[] {
      return emitted.filter((e) => e.name === name);
    },
    names(): string[] {
      return emitted.map((e) => e.name);
    },
    clear() {
      emitted.length = 0;
      world.calls.length = 0;
    },
    /** The same database as another principal. */
    as(principal: Principal, actingFor?: string): AgentsCtx {
      return { ...ctx, principal, ...(actingFor === undefined ? {} : { actingFor }) };
    },
    person(id: string): AgentsCtx {
      return h.as({ kind: "person", id });
    },
  };
  return h;
}
export type Harness = ReturnType<typeof harness>;

export function eventErrors(name: string, payload: unknown): string[] {
  const def = registry.events.find((e) => e.name === name);
  if (!def) return [`${name} is not in the registry`];
  return validate(def.payload, payload, "", registry.$defs);
}
/** Errors of a value against the frozen input or output of a capability. */
export function contractErrors(cap: string, side: "in" | "out", value: unknown): string[] {
  const def = registry.capabilities.filter((c) => c.name === cap).sort((a, b) => b.v - a.v)[0];
  if (!def) return [`${cap} is not in the registry`];
  return validate(side === "in" ? def.input : def.output, value, "", registry.$defs);
}
export function assertEventsConform(h: Harness): string[] {
  return h.emitted.flatMap((e) => eventErrors(e.name, e.payload).map((m) => `${e.name}: ${m}`));
}
export function codeOf(err: unknown): string {
  const e = err as { error?: { code?: string }; code?: string };
  return e?.error?.code ?? e?.code ?? "unknown";
}
export async function failure(f: () => unknown): Promise<string> {
  try {
    await f();
  } catch (e) {
    return codeOf(e);
  }
  return "none";
}
