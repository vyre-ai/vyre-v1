// Test harness for the vault handlers: an in-memory database, a recording ctx, a scripted authorize (levels per principal and resource, role permissions per principal), the scripted access module and a
// key port that gives a person key only to that person. Every call to another capability is checked against its frozen input schema, every event against its payload schema.
import { registry } from "../../../generated/registry.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import { Filler, setFiller, setKeyPort } from "../handlers/crypto.ts";
import { foldersCreate, itemPut } from "../handlers/items.ts";
import { LADDER } from "../projections.ts";
import type { Level, VaultCtx } from "../projections.ts";
import { memoryDb } from "./memory-db.ts";

export const NOW = 1_760_000_000_000;
export const TRACE = "0123456789abcdef0123456789abcdef";
export const MAYA = "usr_maya0001";
export const ROB = "usr_rob00002";
export const ADMIN = "usr_admin003";
export const AGENT = "agt_intake01";
export const SECRET = "sk-live-9f3a-NEVER-IN-A-LOG";
export const FILLER_KEY = new Uint8Array(32).fill(7);
export const keyOfPerson = (id: string): Uint8Array =>
  new Uint8Array(32).fill(id.length * 3 + id.charCodeAt(id.length - 1));

export interface Emitted {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
  vis?: string | undefined;
}
export interface Called {
  cap: string;
  input: Record<string, unknown>;
}
export interface Logged {
  level: string;
  msg: string;
  attrs: unknown;
}

export function harness() {
  const emitted: Emitted[] = [];
  const called: Called[] = [];
  const cardSaved = new Set<string>();
  const logs: Logged[] = [];
  let clock = NOW;
  const levels = new Map<string, Level>(); // `${principal}|${resourceId}`
  const perms = new Set<string>(); // `${principal}|${perm}`
  /** what the engine answers for engine.usage.query: by agent or by person, as `by:itemId` -> rows */
  const usageRows = new Map<string, Array<{ key: string; turns: number; tokensIn: number; tokensOut: number }>>();
  const usage = (body: Record<string, unknown>) => {
    const rows = (usageRows.get(`${String(body["by"])}:${String(body["itemId"])}`) ?? []).map((r) => ({
      key: r.key,
      title: r.key,
      totals: { turns: r.turns, tokensIn: r.tokensIn, tokensOut: r.tokensOut, costMicros: 0 },
    }));
    const totals = rows.reduce(
      (a, r) => ({
        turns: a.turns + r.totals.turns,
        tokensIn: a.tokensIn + r.totals.tokensIn,
        tokensOut: a.tokensOut + r.totals.tokensOut,
        costMicros: 0,
      }),
      { turns: 0, tokensIn: 0, tokensOut: 0, costMicros: 0 },
    );
    return { rows, totals };
  };
  const admins = new Set<string>();
  const locked = new Set<string>(); // people whose person key the session did not unlock
  const labels = new Map<string, string>(); // `${type}/${id}` -> the label access.labels.set was asked for
  const filler = new Filler(FILLER_KEY);
  setFiller(filler);

  const ctx: VaultCtx = {
    space: "spc_vault",
    principal: { kind: "person", id: MAYA },
    trace: { traceId: TRACE },
    depth: 1, // a call another capability made: the system halves refuse a direct call (P-SEC_10)
    now: () => clock,
    db: memoryDb(),
    emit(name, subject, payload, opts) {
      const e = registry.events.find((x) => x.name === name);
      if (e) {
        const misfit = validate(e.payload, payload, "", registry.$defs);
        if (misfit.length)
          throw new Error(`${name} was emitted with a payload its contract refuses: ${misfit.join("; ")}`);
      }
      emitted.push({ name, subject, payload: payload as Record<string, unknown>, vis: opts?.vis });
      return null;
    },
    async call(cap, input) {
      const body = (input ?? {}) as Record<string, unknown>;
      called.push({ cap, input: body });
      const d = registry.capabilities.filter((c) => c.name === cap).sort((a, b) => b.v - a.v)[0];
      if (!d) throw new Error(`${cap} is not in the registry`);
      const misfit = validate(d.input, body, "", registry.$defs);
      if (misfit.length) throw new Error(`${cap} was called with input its contract refuses: ${misfit.join("; ")}`);
      if (cap === "access.share")
        return {
          grant: {
            id: "gnt_vault0001",
            subject: body["subject"],
            resource: body["resource"],
            level: body["level"],
            conditions: {},
            by: ctx.principal.id,
            createdAt: clock,
          },
        };
      if (cap === "access.unshare") return { revoked: 1 };
      // a folder shared with the whole Space (lib/space-folder.ts): recorded so a test can see who it went to
      if (cap === "vault.share") return { granted: true };
      if (cap === "spaces.get") return { space: { kind: "team" } };
      if (cap === "engine.usage.query") return usage(body);
      // the connect request module's answer: yes only for an (item, request) pair a test has said the card saved
      if (cap === "vault.connect_card.may_discard") {
        if (!cardSaved.has(`${body["itemId"]}|${body["requestId"]}`)) throw new Error("not this card's key");
        return { ok: true };
      }
      if (cap === "access.labels.set") {
        const r = body["resource"] as { type: string; id: string };
        labels.set(`${r.type}/${r.id}`, String(body["label"]));
        return { ok: true };
      }
      // the vault's own capabilities a handler calls through the host (so the new folder and item are resources before they are labelled) run the vault's handlers as the same caller
      if (cap === "vault.folders.create") return foldersCreate(ctx, body as never);
      if (cap === "vault.item.put") return itemPut(ctx, body as never);
      throw new Error(`unscripted capability ${cap}`);
    },
    authorize(action, resource) {
      const id = resource.id ?? "";
      const have = levels.get(`${ctx.principal.id}|${id}`);
      const levelOk = have !== undefined && LADDER.indexOf(have) >= LADDER.indexOf(action.level);
      const permOk = action.perm === null || perms.has(`${ctx.principal.id}|${action.perm}`);
      return levelOk && permOk
        ? { effect: "allow", reason: "granted", decisionId: "dec_test" }
        : { effect: "deny", reason: "no_grant", decisionId: "dec_test" };
    },
    inSeat: (seat, id) => seat.id === "rol_admin" && admins.has(id),
    log: {
      info: (msg, attrs) => {
        logs.push({ level: "info", msg, attrs });
      },
      warn: (msg, attrs) => {
        logs.push({ level: "warn", msg, attrs });
      },
    },
  };

  // the signed-in person's key, only for them
  setKeyPort({
    async personKey(personId) {
      // the key is held on the node the person unlocked it on: their own call, or a turn an agent runs for them
      return (personId === ctx.principal.id || personId === ctx.actingFor) && !locked.has(personId)
        ? keyOfPerson(personId)
        : null;
    },
  });

  return {
    ctx,
    emitted,
    called,
    /** Say that a connect card (request) saved this item in its open try: the request module's answer to the Vault's question before a key is taken back. */
    cardSaved(itemId: string, requestId: string): void {
      cardSaved.add(`${itemId}|${requestId}`);
    },
    logs,
    filler,
    labels,
    grant(principal: string, resourceId: string, level: Level) {
      levels.set(`${principal}|${resourceId}`, level);
    },
    /** Give this person the admin seat. */
    seat(principal: string) {
      admins.add(principal);
    },
    allow(principal: string, perm: string) {
      perms.add(`${principal}|${perm}`);
    },
    lock(personId: string) {
      locked.add(personId);
    },
    unlock(personId: string) {
      locked.delete(personId);
    },
    setUsage(
      by: "agent" | "person",
      itemId: string,
      rows: Array<{ key: string; turns: number; tokensIn: number; tokensOut: number }>,
    ) {
      usageRows.set(`${by}:${itemId}`, rows);
    },
    actAs(kind: "person" | "agent" | "service", id: string) {
      ctx.principal = { kind, id };
    },
    advance(ms: number) {
      clock += ms;
    },
    rows(sql: string, ...args: unknown[]) {
      return ctx.db.all(sql, ...args) as Record<string, string | number | null>[];
    },
    named(name: string): Emitted[] {
      return emitted.filter((e) => e.name === name);
    },
    calls(cap: string): Called[] {
      return called.filter((c) => c.cap === cap);
    },
    /** Everything the module could have written down or sent anywhere: the database, events, calls and logs. */
    everything(): string {
      return JSON.stringify([(ctx.db as unknown as { dump(): string }).dump(), emitted, called, logs]);
    },
    err: (code: string, message: string) => fail(code as never, TRACE, { message }),
    cleanup() {
      setFiller(null);
      setKeyPort(null);
    },
  };
}

export type Harness = ReturnType<typeof harness>;

/** Errors of a value against the frozen contract of a capability (its input or output schema); empty means it conforms. */
export function contractErrors(cap: string, side: "in" | "out", value: unknown): string[] {
  const d = registry.capabilities.filter((c) => c.name === cap).sort((a, b) => b.v - a.v)[0];
  if (!d) return [`${cap} is not in the registry`];
  return validate(side === "in" ? d.input : d.output, value, "", registry.$defs);
}

export function codeOf(err: unknown): string {
  return (err as { error?: { code?: string } } | null)?.error?.code ?? "";
}

export async function refusedWith(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return codeOf(e);
  }
  throw new Error("expected a refusal");
}
