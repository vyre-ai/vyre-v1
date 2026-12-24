// A small in-memory SQL engine for the members tests (same engine as the identity fixture, copied because modules never import each other, B1). Modules may not import node:sqlite (B2), so the tests run the real handlers
// against this: it reads the module's own migration for table, column, NOT NULL and primary key rules, and runs the statement
// shapes the module uses (INSERT [OR REPLACE], SELECT with WHERE / ORDER BY / LIMIT / OFFSET / COUNT(*), UPDATE, DELETE).
// A statement outside that shape throws, so a handler cannot drift into SQL the tests never ran. The host's own table guard
// (host/src/ctx/db.ts) wraps it, so a table outside members_* is refused exactly as it is in production.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import type { RawDb } from "../../../host/src/ctx/db.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { invitesSeam } from "../handlers/invite.ts";
import { lockOut } from "../handlers/remove.ts";
import type { MembersCtx, OwnedItem, RemovalAction, RemovalKind } from "../projections.ts";

export const NOW = 1_760_000_000_000;
export const SPACE = "spc_test";
const TRACE = "0123456789abcdef0123456789abcdef";
export const MIGRATION = fileURLToPath(new URL("../migrations/0001_members.sql", import.meta.url));
/** The reusable join link and its requests (lane l-consolidate). */
export const JOIN_LINK_MIGRATION = fileURLToPath(new URL("../migrations/0004_join_link.sql", import.meta.url));
/** The table a guest invited from a chat is scoped by (lane l-addsheet). */
export const GUEST_MIGRATION = fileURLToPath(new URL("../migrations/0003_guest_scope.sql", import.meta.url));
/** The earlier codes of an invite, kept when a replayed create hands out a fresh one. */
export const INVITE_CODES_MIGRATION = fileURLToPath(new URL("../migrations/0005_invite_codes.sql", import.meta.url));

type Cell = string | number | null;
export type Row = Record<string, Cell>;

interface Col {
  name: string;
  notNull: boolean;
}
interface Table {
  name: string;
  cols: Col[];
  pk: string[];
  auto: string | null;
  rows: Row[];
  nextId: number;
}

function stripComments(sql: string): string {
  return sql
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}

/** Split on commas that are not inside parentheses. */
function topLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0,
    cur = "";
  for (const c of body) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parseMigration(sql: string): Map<string, Table> {
  const tables = new Map<string, Table>();
  const text = stripComments(sql).replace(/"/g, "");
  const re = /CREATE TABLE IF NOT EXISTS (\w+)\s*\(/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let depth = 1,
      i = re.lastIndex;
    while (i < text.length && depth > 0) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
      i++;
    }
    const body = text.slice(re.lastIndex, i - 1);
    const t: Table = { name: m[1]!, cols: [], pk: [], auto: null, rows: [], nextId: 1 };
    for (const part of topLevel(body)) {
      const tablePk = /^PRIMARY KEY\s*\(([^)]*)\)$/i.exec(part);
      if (tablePk) {
        t.pk = tablePk[1]!.split(",").map((c) => c.trim());
        continue;
      }
      const name = /^(\w+)/.exec(part)![1]!;
      const isPk = /PRIMARY KEY/i.test(part);
      t.cols.push({ name, notNull: /NOT NULL/i.test(part) || isPk });
      if (isPk) {
        t.pk = [name];
        if (/INTEGER\s+PRIMARY KEY/i.test(part)) t.auto = name;
      }
    }
    tables.set(t.name, t);
  }
  return tables;
}

/** Order two non-null cells: numbers numerically, anything else as text. */
function cmp(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a),
    y = String(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

// ---- tokens and a recursive-descent parser over one statement

type Tok = { k: "id" | "num" | "str" | "q" | "p"; v: string };

function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s*(?:(<=|>=|<>|!=)|([(),=<>*])|(\?)|('(?:[^']|'')*')|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*))/y;
  let pos = 0;
  while (pos < sql.length) {
    if (/^\s*$/.test(sql.slice(pos))) break;
    re.lastIndex = pos;
    const m = re.exec(sql);
    if (!m) throw new Error(`cannot read SQL near: ${sql.slice(pos, pos + 20)}`);
    pos = re.lastIndex;
    if (m[1] !== undefined) out.push({ k: "p", v: m[1] });
    else if (m[2] !== undefined) out.push({ k: "p", v: m[2] });
    else if (m[3] !== undefined) out.push({ k: "q", v: "?" });
    else if (m[4] !== undefined) out.push({ k: "str", v: m[4].slice(1, -1).replace(/''/g, "'") });
    else if (m[5] !== undefined) out.push({ k: "num", v: m[5] });
    else out.push({ k: "id", v: m[6]! });
  }
  return out;
}

class Parser {
  private i = 0;
  private bound = 0;
  private toks: Tok[];
  private args: unknown[];
  constructor(toks: Tok[], args: unknown[]) {
    this.toks = toks;
    this.args = args;
  }

  done(): boolean {
    return this.i >= this.toks.length;
  }
  peekWord(): string {
    const t = this.toks[this.i];
    return t && t.k === "id" ? t.v.toUpperCase() : "";
  }
  peekP(): string {
    const t = this.toks[this.i];
    return t && t.k === "p" ? t.v : "";
  }
  word(w: string): boolean {
    if (this.peekWord() === w) {
      this.i++;
      return true;
    }
    return false;
  }
  need(w: string): void {
    if (!this.word(w)) throw new Error(`expected ${w}`);
  }
  p(v: string): boolean {
    if (this.peekP() === v) {
      this.i++;
      return true;
    }
    return false;
  }
  needP(v: string): void {
    if (!this.p(v)) throw new Error(`expected ${v}`);
  }
  ident(): string {
    const t = this.toks[this.i++];
    if (!t || t.k !== "id") throw new Error("expected a name");
    return t.v;
  }
  unused(): number {
    return this.args.length - this.bound;
  }

  /** A value: a bound parameter, a number or a quoted string. */
  value(): Cell {
    const t = this.toks[this.i++];
    if (!t) throw new Error("expected a value");
    if (t.k === "q") {
      if (this.bound >= this.args.length) throw new Error("statement has more ? than arguments");
      const v = this.args[this.bound++];
      if (v === undefined || v === null) return null;
      if (typeof v === "string" || typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      throw new Error("unsupported argument type");
    }
    if (t.k === "num") return Number(t.v);
    if (t.k === "str") return t.v;
    if (t.k === "id" && t.v.toUpperCase() === "NULL") return null;
    throw new Error(`expected a value, got ${t.v}`);
  }

  where(): (row: Row) => boolean {
    return this.orExpr();
  }

  private orExpr(): (row: Row) => boolean {
    const parts = [this.andExpr()];
    while (this.word("OR")) parts.push(this.andExpr());
    return (row) => parts.some((f) => f(row));
  }
  private andExpr(): (row: Row) => boolean {
    const parts = [this.atom()];
    while (this.word("AND")) parts.push(this.atom());
    return (row) => parts.every((f) => f(row));
  }
  private atom(): (row: Row) => boolean {
    if (this.p("(")) {
      const f = this.orExpr();
      this.needP(")");
      return f;
    }
    const col = this.ident();
    if (this.word("IS")) {
      const not = this.word("NOT");
      this.need("NULL");
      return (row) => (row[col] === null || row[col] === undefined) !== not;
    }
    const op = this.toks[this.i++];
    if (!op || op.k !== "p") throw new Error(`expected an operator after ${col}`);
    const v = this.value();
    return (row) => {
      const a = row[col];
      if (a === null || a === undefined || v === null) return false;
      switch (op.v) {
        case "=":
          return a === v;
        case "!=":
        case "<>":
          return a !== v;
        case "<":
          return cmp(a, v) < 0;
        case "<=":
          return cmp(a, v) <= 0;
        case ">":
          return cmp(a, v) > 0;
        case ">=":
          return cmp(a, v) >= 0;
        default:
          throw new Error(`unsupported operator ${op.v}`);
      }
    };
  }
}

export class FakeMembersDb implements RawDb {
  readonly tables: Map<string, Table>;
  /** every statement that ran, for tests that look at what the module sent */
  readonly log: string[] = [];

  constructor(migrationPath: string = MIGRATION) {
    this.tables = parseMigration(
      readFileSync(migrationPath, "utf8") +
        (migrationPath === MIGRATION
          ? "\n" +
            readFileSync(GUEST_MIGRATION, "utf8") +
            "\n" +
            readFileSync(JOIN_LINK_MIGRATION, "utf8") +
            "\n" +
            readFileSync(INVITE_CODES_MIGRATION, "utf8")
          : ""),
    );
  }

  rows(table: string): Row[] {
    return this.table(table).rows.map((r) => ({ ...r }));
  }

  private table(name: string): Table {
    const t = this.tables.get(name);
    if (!t) throw new Error(`no such table: ${name}`);
    return t;
  }

  all(sql: string, ...args: unknown[]): unknown[] {
    this.log.push(sql);
    const p = new Parser(tokenize(sql), args);
    p.need("SELECT");
    let count = false;
    let countAs = "n";
    let cols: string[] | null = null;
    if (p.p("*")) cols = null;
    else if (p.word("COUNT")) {
      p.needP("(");
      p.needP("*");
      p.needP(")");
      p.need("AS");
      countAs = p.ident();
      count = true;
    } else {
      cols = [p.ident()];
      while (p.p(",")) cols.push(p.ident());
    }
    p.need("FROM");
    const t = this.table(p.ident());
    const pred = p.word("WHERE") ? p.where() : () => true;
    const order: { col: string; desc: boolean }[] = [];
    if (p.word("ORDER")) {
      p.need("BY");
      do {
        const col = p.ident();
        const desc = p.word("DESC");
        if (!desc) p.word("ASC");
        order.push({ col, desc });
      } while (p.p(","));
    }
    let limit: number | null = null,
      offset = 0;
    if (p.word("LIMIT")) limit = Number(p.value());
    if (p.word("OFFSET")) offset = Number(p.value());
    if (!p.done()) throw new Error("unsupported SELECT shape");
    if (p.unused() !== 0) throw new Error("more arguments than ? in statement");
    for (const c of cols ?? []) if (!t.cols.some((x) => x.name === c)) throw new Error(`no such column: ${c}`);
    let rows = t.rows.filter(pred);
    if (count) return [{ [countAs]: rows.length }];
    rows = rows.slice();
    for (let k = order.length - 1; k >= 0; k--) {
      const { col, desc } = order[k]!;
      rows.sort((a, b) => {
        const x = a[col] ?? null,
          y = b[col] ?? null;
        if (x === y) return 0;
        if (x === null) return desc ? 1 : -1;
        if (y === null) return desc ? -1 : 1;
        return cmp(x, y) * (desc ? -1 : 1);
      });
    }
    rows = rows.slice(offset, limit === null ? undefined : offset + limit);
    return rows.map((r) => {
      if (!cols) return { ...r };
      const o: Row = {};
      for (const c of cols) o[c] = r[c] ?? null;
      return o;
    });
  }

  run(sql: string, ...args: unknown[]): { changes: number } {
    this.log.push(sql);
    const p = new Parser(tokenize(sql), args);
    if (p.word("INSERT")) return this.insert(p);
    if (p.word("DELETE")) {
      p.need("FROM");
      const t = this.table(p.ident());
      const pred = p.word("WHERE") ? p.where() : () => true;
      if (!p.done() || p.unused() !== 0) throw new Error("unsupported DELETE shape");
      const keep = t.rows.filter((r) => !pred(r));
      const changes = t.rows.length - keep.length;
      t.rows = keep;
      return { changes };
    }
    if (p.word("UPDATE")) {
      const t = this.table(p.ident());
      p.need("SET");
      const sets: { col: string; v: Cell }[] = [];
      do {
        const col = p.ident();
        p.needP("=");
        sets.push({ col, v: p.value() });
      } while (p.p(","));
      const pred = p.word("WHERE") ? p.where() : () => true;
      if (!p.done() || p.unused() !== 0) throw new Error("unsupported UPDATE shape");
      let changes = 0;
      for (const r of t.rows) {
        if (!pred(r)) continue;
        for (const s of sets) {
          const c = t.cols.find((x) => x.name === s.col);
          if (!c) throw new Error(`no such column: ${s.col}`);
          if (c.notNull && s.v === null) throw new Error(`NOT NULL constraint failed: ${t.name}.${s.col}`);
          r[s.col] = s.v;
        }
        changes++;
      }
      return { changes };
    }
    throw new Error("unsupported statement");
  }

  private insert(p: Parser): { changes: number } {
    let replace = false;
    if (p.word("OR")) {
      p.need("REPLACE");
      replace = true;
    }
    p.need("INTO");
    const t = this.table(p.ident());
    p.needP("(");
    const names = [p.ident()];
    while (p.p(",")) names.push(p.ident());
    p.needP(")");
    p.need("VALUES");
    p.needP("(");
    const vals = [p.value()];
    while (p.p(",")) vals.push(p.value());
    p.needP(")");
    if (!p.done() || p.unused() !== 0) throw new Error("unsupported INSERT shape");
    if (names.length !== vals.length) throw new Error("column and value counts differ");
    const row: Row = {};
    for (const c of t.cols) row[c.name] = null;
    names.forEach((n, i) => {
      if (!t.cols.some((c) => c.name === n)) throw new Error(`no such column: ${n}`);
      row[n] = vals[i]!;
    });
    let fresh = false;
    if (t.auto) {
      fresh = row[t.auto] === null;
      if (fresh) row[t.auto] = t.nextId;
      t.nextId = Math.max(t.nextId, Number(row[t.auto]) + 1);
    }
    for (const c of t.cols)
      if (c.notNull && row[c.name] === null) throw new Error(`NOT NULL constraint failed: ${t.name}.${c.name}`);
    const same = (r: Row): boolean => t.pk.length > 0 && t.pk.every((k) => r[k] === row[k]);
    const at = fresh ? -1 : t.rows.findIndex(same);
    if (at >= 0) {
      if (!replace) throw new Error(`UNIQUE constraint failed: ${t.name}`);
      t.rows[at] = row;
    } else t.rows.push(row);
    return { changes: 1 };
  }
}

// ---- the harness: real handlers, the in-memory database above and a small fake of the capabilities members calls ------------------------------------

export interface FakePrincipal {
  id: string;
  kind: "person" | "agent";
  name: string;
  status: "active" | "suspended" | "removed";
  roles: string[];
  groups: string[];
}
export interface Call {
  cap: string;
  input: unknown;
}

export const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};

export function codeOf(e: unknown): string | undefined {
  if (!e || typeof e !== "object" || !("error" in e)) return undefined;
  return (e as { error?: { code?: string } }).error?.code;
}

export function harness(now = NOW) {
  const raw = new FakeMembersDb();
  const db = scopedDb("members", raw, TRACE);
  const events: { name: string; subject: string; payload: unknown }[] = [];
  const calls: Call[] = [];
  let clock = now;
  const world = {
    host: "maya.vyre.run" as string | undefined,
    roles: new Map<string, string>([
      ["rol_owner", "Owner"],
      ["rol_admin", "Admin"],
      ["rol_member", "Member"],
      ["rol_guest", "Guest"],
    ]),
    groups: new Set<string>(["grp_everyone", "grp_sales", "grp_ops"]),
    principals: new Map<string, FakePrincipal>(),
    /** who is in each channel and holds a role on each project, as channels and projects keep them */
    channelMembers: new Map<string, Set<string>>(),
    /** audit rows, as audit.list answers them: a test puts an admin's change here */
    audit: [] as Array<{
      at: number;
      actor: { kind: string; id: string };
      action: string;
      class: string;
      after: { targets: Array<{ kind: string; id: string }> };
    }>,
    projectRoles: new Map<string, Map<string, string>>(),
    /** who gave each project of an invite: the host's seam runs it as the inviter */
    projectsGivenBy: [] as string[],
    /** `<channel>:<person>` who may not add people to that channel: not in it, or not managing it */
    channelsNotTheirs: new Map<string, "no" | "unseen">(),
    devices: new Map<string, { id: string; revokedAt?: number }[]>(),
    holds: [] as { id: string; taskId: string; principal: { id: string }; actingFor?: string }[],
    owned: new Map<string, Partial<Record<RemovalKind, OwnedItem>>>(),
    heldItems: 0,
    applied: [] as { person: string; kind: string; action: string; to?: string }[],
    /** capabilities (or "cap:arg") that fail, to see a join step retried */
    failing: new Set<string>(),
    /** the error code a failing capability answers with */
    failCode: "internal.unexpected",
    factors: new Map<string, "totp"[]>(),
    http: new Map<string, { status: number; body: unknown }>(),
    /** Vault items by handle: ones the caller may not use, and ones that are not in the Vault */
    vaultDenied: new Set<string>(),
    vaultMissing: new Set<string>(),
  };
  const person = (id: string, name: string, roles: string[] = ["rol_member"]): FakePrincipal => {
    const p: FakePrincipal = {
      id,
      kind: "person",
      name,
      status: "active",
      roles: [...roles],
      groups: ["grp_everyone"],
    };
    world.principals.set(id, p);
    return p;
  };
  const gone = (traceId: string, code: "validation.not_found"): never => {
    throw fail(code, traceId, {});
  };

  // eslint-free fake of the host's ctx.call: only the capabilities members uses, with the answers their manifests promise
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const i = (input ?? {}) as Record<string, any>;
    const arg = i.roleId ?? i.groupId ?? i.channelId ?? i.projectId ?? i.resource?.id ?? "";
    if (world.failing.has(cap) || world.failing.has(`${cap}:${arg}`))
      throw fail(world.failCode as Parameters<typeof fail>[0], TRACE, { message: `${cap} is down` });
    switch (cap) {
      case "spaces.get":
        return {
          space: {
            id: SPACE,
            name: "Maya Studio",
            fingerprint: "ab12 cd34 ef56 7890",
            address: world.host ? { mode: "relay", host: world.host } : { mode: "device" },
          },
        };
      case "access.roles.get": {
        const n = world.roles.get(i.roleId);
        const permissions = i.roleId === "rol_guest" ? ["chat.read"] : ["chat.read", "chat.write"];
        const clearance = i.roleId === "rol_guest" ? "public" : "internal";
        return n
          ? { role: { id: i.roleId, name: n, permissions, clearance }, holders: [] }
          : gone(TRACE, "validation.not_found");
      }
      case "access.groups.get":
        return world.groups.has(i.groupId) ? { group: { id: i.groupId } } : gone(TRACE, "validation.not_found");
      case "access.principals.get": {
        const p = world.principals.get(i.principal.id);
        return p ? { principal: { ...p } } : gone(TRACE, "validation.not_found");
      }
      case "access.principals.list":
        return {
          principals: [...world.principals.values()]
            .filter((p) => p.kind === (i.kind ?? "person") && p.status === (i.status ?? "active"))
            .filter((p) => !i.q || p.name.toLowerCase().includes(String(i.q).toLowerCase()))
            .map((p) => ({ id: p.id, name: p.name, status: p.status, roles: p.roles })),
        };
      case "access.roles.assign": {
        const p = world.principals.get(i.subject.id) ?? gone(TRACE, "validation.not_found");
        if (!p.roles.includes(i.roleId)) p.roles.push(i.roleId);
        return { roles: p.roles };
      }
      case "access.roles.unassign": {
        const p = world.principals.get(i.subject.id) ?? gone(TRACE, "validation.not_found");
        p.roles = p.roles.filter((r) => r !== i.roleId);
        return { roles: p.roles };
      }
      case "access.groups.add_member": {
        const p = world.principals.get(i.member.id) ?? gone(TRACE, "validation.not_found");
        if (!p.groups.includes(i.groupId)) p.groups.push(i.groupId);
        return { group: {} };
      }
      case "access.groups.remove_member": {
        const p = world.principals.get(i.member.id) ?? gone(TRACE, "validation.not_found");
        p.groups = p.groups.filter((g) => g !== i.groupId);
        return { group: {} };
      }
      case "vault.use": {
        const item = String(i.item).toLowerCase();
        if (world.vaultMissing.has(item)) throw fail("validation.not_found", TRACE, {});
        if (world.vaultDenied.has(item)) throw fail("permission.no_grant", TRACE, {});
        return { handle: i.item, itemId: "vit_members1", fields: ["value"] };
      }
      case "projects.members.set": {
        const m = world.projectRoles.get(i.projectId) ?? new Map<string, string>();
        m.set(i.principal, i.role);
        world.projectRoles.set(i.projectId, m);
        return { member: { principal: i.principal, role: i.role } };
      }
      case "projects.members.remove": {
        const had = world.projectRoles.get(i.projectId)?.delete(i.principal) ?? false;
        return { removed: had };
      }
      case "projects.members.list":
        return {
          members: [...(world.projectRoles.get(i.projectId) ?? new Map<string, string>())].map(([principal, role]) => ({
            principal,
            role,
          })),
        };
      case "channels.members.add": {
        const m = world.channelMembers.get(i.channelId) ?? new Set<string>();
        for (const id of i.personIds as string[]) m.add(id);
        world.channelMembers.set(i.channelId, m);
        return { ok: true };
      }
      case "channels.members.remove": {
        world.channelMembers.get(i.channelId)?.delete(i.personId);
        return { ok: true };
      }
      case "channels.get":
        return {
          channel: {
            channelId: i.channelId,
            members: [...(world.channelMembers.get(i.channelId) ?? new Set<string>())].map((id) => ({
              kind: "person",
              id,
            })),
          },
        };
      case "access.shares_of":
        return { shares: [] };
      case "audit.list":
        return {
          rows: world.audit.filter(
            (r) =>
              r.at >= Number(i.from ?? 0) &&
              (!i.target || r.after.targets.some((t) => t.kind === i.target.kind && t.id === i.target.id)),
          ),
        };
      case "access.share":
        return { ok: true };
      case "channels.home_join":
        return { channelId: "chn_vyre", added: true };
      case "access.join_share":
        return { grant: { id: "gnt_join" } };
      case "devices.list":
        return { devices: (world.devices.get(i.person) ?? []).map((d) => ({ ...d })) };
      case "devices.revoke": {
        for (const list of world.devices.values()) for (const d of list) if (d.id === i.deviceId) d.revokedAt = clock;
        return { ok: true };
      }
      case "gate.holds.list":
        return {
          holds: world.holds.slice(Number(i.cursor ?? 0), Number(i.cursor ?? 0) + (i.limit ?? 50)).map((h) => ({ ...h })),
          ...(world.holds.length > Number(i.cursor ?? 0) + (i.limit ?? 50) ? { next: String(Number(i.cursor ?? 0) + (i.limit ?? 50)) } : {}),
        };
      case "gate.deny": {
        world.holds = world.holds.filter((h) => h.id !== i.holdId);
        return { ok: true };
      }
      case "invites.accept_create_account": {
        // what identity does with the seam members hands it: peek, make the account, accept
        const seam = invitesSeam(ctx);
        const inv = seam.peek(i.code);
        if (inv === "invalid") throw fail("auth.invalid_code", TRACE, {});
        if (inv === "expired") throw fail("auth.expired", TRACE, {});
        const id = `usr_${String(i.username)}`;
        person(id, i.displayName ?? i.username, []).groups = []; // a new person is in no group until the join's group steps put them in (Everyone is one of those steps)
        seam.accept(inv.inviteId, id);
        events.push({ name: "principal.created", subject: id, payload: { principalId: id, kind: "person" } });
        events.push({
          name: "member.joined",
          subject: id,
          payload: { personId: id, inviteId: inv.inviteId, role: inv.role, invitedBy: inv.invitedBy },
        });
        return {
          status: "ok",
          session: { sessionId: "ses_1", deviceId: "dev_1", token: "vst_token", expiresAt: clock + 1000, epoch: 1 },
        };
      }
      default:
        throw new Error(`the fake host does not answer ${cap}`);
    }
  };

  const base = {
    space: SPACE,
    trace: { traceId: TRACE },
    now: () => clock,
    db,
    emit(name: string, subject: string, payload: unknown) {
      events.push({ name, subject, payload });
      // what access makes of it
      const p = world.principals.get(subject);
      if (p && name === "principal.suspended") p.status = "suspended";
      if (p && name === "principal.reactivated") p.status = "active";
    },
    call,
    invitedProject: {
      give: async (a: { inviter: string; projectId: string; person: string; role: string }) => {
        world.projectsGivenBy.push(a.inviter);
        await call("projects.members.set", {
          projectId: a.projectId,
          principal: a.person,
          role: a.role,
          idempotencyKey: `join:${a.person}:project:${a.projectId}`,
        });
      },
      roleOf: (projectId: string, id: string) => world.projectRoles.get(projectId)?.get(id) ?? "none",
    },
    mayAddToChannel: async (id: string, channelId: string) => world.channelsNotTheirs.get(`${channelId}:${id}`) ?? "yes",
    mayGiveRoles: async (_space: string, id: string) =>
      (world.principals.get(id)?.roles ?? []).some((r) => r === "rol_owner" || r === "rol_admin"),
    http: async (url: string) => {
      const r = world.http.get(url);
      if (!r) throw new Error(`no route for ${url}`);
      return { status: r.status, text: async () => JSON.stringify(r.body) };
    },
    owned: {
      of: (id: string) => world.owned.get(id) ?? {},
      holds: () => world.heldItems,
      apply: async (id: string, kind: RemovalKind, action: RemovalAction, to?: string) => {
        world.applied.push({ person: id, kind, action, ...(to ? { to } : {}) });
        return world.owned.get(id)?.[kind]?.count ?? 0;
      },
    },
    signInMethods: { github: true, sso: ["google", "microsoft", "okta"], newMemberMfaEnrollment: true },
    spaceOwner: () => "usr_owner",
    breakGlass: { ssoLinked: () => true, hasRecovery: () => true },
    factors: { of: (id: string) => world.factors.get(id) ?? [] },
  };
  const ctx: MembersCtx = base;
  /** A signed-in call as person `id`. */
  const as = (id: string): MembersCtx => by({ kind: "person", id });
  /** The host call that locks a person out runs as the same caller, as it does on the server. */
  const by = (principal: { kind: string; id: string }): MembersCtx => {
    const mine: MembersCtx = {
      ...base,
      principal,
      call: async (cap: string, i: unknown) => {
        if (cap !== "host.hook.call.members.lock_out") return call(cap, i);
        calls.push({ cap, input: i });
        return lockOut(mine, (i as { input: { personId: string; reason?: string } }).input);
      },
    };
    return mine;
  };
  const anon: MembersCtx = { ...base };
  person("usr_owner", "Olive", ["rol_owner"]);
  person("usr_admin", "Ada", ["rol_admin"]);
  return {
    db,
    raw,
    events,
    calls,
    world,
    person,
    as,
    by,
    anon,
    ctx,
    advance(ms: number) {
      clock += ms;
    },
    now: () => clock,
  };
}
