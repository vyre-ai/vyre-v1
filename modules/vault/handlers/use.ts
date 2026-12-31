// Vault use by name (spec 2.17; ARCH 6.11, 7.8): vault.use answers a handle and field names, vault.fill puts one value into a place at the last moment, vault.inject_env does that for a folder (vyre run --env),
// vault.export_env makes a .env pull link, and the output scrubber removes a value (and its base64, url, json and hex forms) from what returns to the model.
// DECISION: a value leaves the vault only through fill. The place it goes is a sink the host registers per kind (configureVault); a server with no sink for a kind refuses (internal.unavailable) instead of pretending.
// The one exception is returnValue: a person at View level (never an agent) may ask for the value back; the call is logged as a use like any other.
// DECISION: an export is sealed by the filler when the link is made; the database keeps only the hash of the pull token. exportPull is what the pull route calls; the route itself belongs to the gateway.
import { isCompanyKey } from "../../../lib/company-keys.ts";
import { isSystemCall } from "../../../lib/trust.ts";
import { codeToType, isSeedField } from "../totp.ts";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fail } from "../../../host/src/routes/errors.ts";
import type { Field } from "./crypto.ts";
import { inLine, signinNoOf } from "./signin-no.ts";
import {
  ENC_MINE,
  ENC_MINE_SEALED,
  currentFiller,
  currentKeyPort,
  openMine,
  openMineSealed,
  wrapKeyFromPersonKey,
} from "./crypto.ts";
import { addressMoved, MOVED } from "./key-address.ts";
import { filler, live, mayHaveValue, openFields, reachable, turnFor, visible } from "./items.ts";
import { aliasTarget } from "./signins.ts";
import {
  atLeast,
  bad,
  denied,
  ensure,
  first,
  isId,
  levelOn,
  liveFolder,
  newId,
  num,
  obj,
  parseJson,
  patchMeta,
  record,
  rowsOf,
  statements,
  str,
  ownRow,
  hostsOf,
  liveItem,
  shapeOf,
} from "../projections.ts";
import type { Row, VaultCtx, VaultDb } from "../projections.ts";
import type { ProviderProbe } from "./providers.ts";

const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const HANDLE = /^#([A-Za-z0-9_]+)(?:\.([A-Za-z][A-Za-z0-9_]*))?$/;
const EXPIRY_MS = { "1h": 3_600_000, "1d": 86_400_000, "7d": 604_800_000 } as const;
type Expiry = keyof typeof EXPIRY_MS;
const EXPIRIES: readonly Expiry[] = ["1h", "1d", "7d"];

// ---- the host's places (sinks)

/** What a sink receives: the value, where it goes (the caller's own reference: a process, a header, a field) and which handle it came from. A sink must not log or keep the value. */
export interface FillSink {
  (
    f: { value: string; ref: string; handle: string; field: string; itemId: string },
    execution?: {
      space: string;
      principal: { kind: string; id: string };
      actingFor?: string;
      traceId: string;
      parentSpanId?: string;
      depth: number;
    },
  ): Promise<void> | void;
}
/** What the host's seams (connectors, sources, import) read: a Shared item's value by handle, for one call, and RS256 signing with a key that never leaves the vault. */
export interface SecretPort {
  /** `asker`: the person a turn runs for; their own Mine item is read with their key on this node. Without it, Shared items only. */
  secret(handle: string, space: string, asker?: string): Promise<string>;
  signRs256(handle: string, space: string, data: string): Promise<string>;
  /** Which sign-in an item holds (signin-no.ts): the engine asks as it places the files of one. */
  signinNo(itemId: string): string;
  /** The files of a sign-in and its number, read as one: never while that item is being saved. */
  signinSecret(itemId: string, handle: string, asker?: string): Promise<{ value: string; signinNo: string; owner: string }>;
  /** The .env text of an export link, once (the route at /exports/<id>?token= calls this; the link is the credential). Throws for every refusal. */
  pullExport(exportId: string, token: string): string;
}
export interface VaultHost {
  sinks: Readonly<Record<string, FillSink>>;
  /** The Space's module database, so the port below can read the vault tables outside a call. */
  db?: VaultDb;
  /** The address people reach this server at, for the pull link of an export (read at call time). */
  origin?(): string;
  /** Reaches a provider with a key to see whether it is taken, and which models it lists (providers.test). */
  probe?: ProviderProbe;
  /** The network guard for an address a person typed (custom endpoint, local model): a reason it may not be used from this node, or null. */
  refuse?(p: { address: string; caller: string }): Promise<string | null>;
  /** Starts and finishes an AI subscription sign-in (Claude, Codex, Grok) on the server. The credential comes back only to the module, which saves it in the person's Mine folder. */
  signin?: SigninPort;
  /** The module hands the host its SecretPort. */
  provide?(port: SecretPort): void;
  /** Sign-in files a CLI rewrote during a turn (host/src/seams/signin-refresh.ts), held by the host under a single-use ticket for vault.signin_refreshed. The values come only this way, never as call input. */
  refreshed?: {
    take(
      ticket: string,
      itemId: string,
    ): { asker: string; filled: string; files: Readonly<Record<string, string | null>>; signinNo?: string } | null;
  };
}

export interface SigninPort {
  has(provider: string): boolean;
  /** True while the host holds this flow (it is lost when the server restarts). */
  active(id: string): boolean;
  /** `local`: the sign-in already on this computer (Personal Space only): the flow is done at once and has no link. */
  start(p: {
    id: string;
    provider: string;
    person: string;
    local?: boolean;
  }): Promise<{ url: string; userCode?: string; needsCode: boolean; expiresInSec: number }>;
  /** `identity` names the account the provider says this is (an id compared, a label shown); absent when the answer names nobody. */
  step(p: { id: string; person: string; code?: string }): Promise<
    | { state: "waiting" }
    | {
        state: "done";
        fields: { key: string; value: string; secret: boolean }[];
        identity?: { id: string; label?: string };
        ends?: number;
      }
    | { state: "failed"; message: string; again?: true }
  >;
  cancel(id: string): void;
  /** Sign the person out of the sign-in the server itself holds for them, and remove its folder. */
  signOut?(person: string): Promise<void>;
  /** Which sign-ins are on this computer: yes or no each, never a path or a name. */
  localPresent?(): { claudeCode: boolean; codex: boolean };
  grokMissing?(): boolean;
}
let host: VaultHost | null = null;
export const hostOf = (): VaultHost | null => host;
/** The host registers the places a value may be filled into (ruling 31/32); null takes them away. */
export function configureVault(h: VaultHost | null): void {
  host = h;
  if (h?.db && h.provide) h.provide(secretPort(h.db));
}

/** A Shared item's field for the host, by handle. Mine items never come out this way: they open only for their owner's session. */
/** The server's own reads are uses too (mail, backup, a connection), so a busy key is never called unused. At most once an hour: mail alone reads every few seconds. */
const SERVER_USE_GAP_MS = 3_600_000;
export function secretPort(db: VaultDb, now: () => number = Date.now): SecretPort {
  const read = async (handle: string, asker?: string): Promise<string> => {
    ensure({ db });
    // by item id (vit_<id> or vit_<id>.<field>): exactly that item, for a send a person approved for that item (a held key read). The same rule as a handle: a Mine item only for its owner.
    const byId = /^(vit_[a-z0-9]+)(?:\.([A-Za-z][A-Za-z0-9_]*))?$/.exec(handle);
    const m = byId ? (["", "", byId[2]] as const) : HANDLE.exec(handle.startsWith("#") ? handle : `#${handle}`);
    if (!m) throw new Error("A handle looks like #Name or #Name.field.");
    let meta: Row | undefined;
    if (byId) {
      meta = rowsOf(db.all(`SELECT * FROM vault_meta WHERE "id" = ?`, byId[1])).find((r) => r["deleted_at"] == null);
      if (meta && str(meta, "scope") === "mine" && str(meta, "owner") !== asker) meta = undefined;
      if (!meta) throw new Error("That Vault item is gone, or it is not one this read may open.");
    } else {
      const byHandle = (h: string): Row[] =>
        rowsOf(db.all(`SELECT * FROM vault_meta`)).filter(
          (r) => r["deleted_at"] == null && str(r, "handle").toLowerCase() === h.toLowerCase(),
        );
      let named = byHandle(`#${m[1]!}`);
      // a handle of a sign-in that was folded into another row of the same account leads to that row's item (signins.ts)
      if (named.length === 0) {
        const to = aliasTarget(db, m[1]!);
        if (to) named = byHandle(to);
      }
      // the asker's own Mine item wins: a Shared item that takes the same handle must never shadow it (that would send the person's turns to whoever made the Shared item). Shared only when they have no Mine item of that name.
      // The caller has already passed vault.use, and a Mine item opens only for its owner with the key they unlocked on this node.
      meta =
        (asker ? named.find((r) => str(r, "scope") === "mine" && str(r, "owner") === asker) : undefined) ??
        named.find((r) => str(r, "scope") === "shared");
      if (!meta) throw new Error(`The Vault has no shared item ${handle}.`);
    }
    const row = first(db.all(`SELECT * FROM vault_secret WHERE "itemId" = ?`, str(meta, "id")));
    if (!row) throw new Error("The vault service is not running.");
    const box = parseJson(row["box"], { iv: "", ct: "", tag: "" });
    let fields: Field[];
    try {
      if (str(meta, "scope") === "mine") {
        const key = await currentKeyPort()?.personKey(str(meta, "owner"));
        // the words the engine and the app read as a locked key (vault_locked): the owner's Mine items open while they are signed in
        if (!key)
          throw new Error(
            "Your Vault key is not on this server, so your sign-in cannot be opened. Your Mine items open while you are signed in: open Vyre on your device and sign in.",
          );
        const sealed = {
          keyId: str(row, "keyId"),
          box,
          rev: num(row, "rev"),
          wrapped: parseJson(row["wrapped"], { iv: "", ct: "", tag: "" }),
        };
        if (num(row, "enc") === ENC_MINE_SEALED) {
          const priv = await currentKeyPort()?.privateKey?.(str(meta, "owner"));
          if (!priv)
            throw new Error(
              "Your Vault key is not on this server, so your sign-in cannot be opened. Your Mine items open while you are signed in: open Vyre on your device and sign in.",
            );
          fields = openMineSealed(str(meta, "id"), { enc: ENC_MINE_SEALED, ...sealed }, priv);
        } else fields = openMine(str(meta, "id"), { enc: ENC_MINE, ...sealed }, wrapKeyFromPersonKey(key));
      } else {
        const f = currentFiller();
        if (!f) throw new Error("The vault service is not running.");
        fields = f.open(str(meta, "id"), { enc: 1, keyId: str(row, "keyId"), box, rev: num(row, "rev") });
      }
    } catch (e) {
      // a refusal above (the key is not on this node) keeps its own words; a value no key this Space has can open is said as itself, so the person is told to sign in again
      if (
        e instanceof Error &&
        /Vault key is not on this server|vault service is not running|Vault is not live/.test(e.message)
      )
        throw e;
      throw Object.assign(new Error("This sign-in can't be opened on this device. Sign in again."), {
        code: "vault.item_unopenable",
        name: "ItemUnopenable",
      });
    }
    const hit = m[2]
      ? fields.find((x) => x.key === m[2])
      : fields.length === 1
        ? fields[0]
        : fields.filter((x) => x.secret).length === 1
          ? fields.find((x) => x.secret)
          : undefined;
    if (!hit) throw new Error(`Name a field after ${handle}.`);
    const at = now();
    if (at - Number(meta["lastUsedAt"] ?? 0) >= SERVER_USE_GAP_MS)
      db.run(`UPDATE vault_meta SET "lastUsedAt" = ? WHERE "id" = ?`, at, str(meta, "id"));
    // the engine and the agent computers read a value through here: a one-time-code seed comes out as its current code, never as the seed
    return (await valueToUse(str(meta, "kind"), hit.key, hit.value, str(meta, "id"), `read:${asker ?? "host"}`)).value;
  };
  const edge = (): VaultCtx => ({
    space: "",
    principal: { kind: "service", id: "svc_host" },
    trace: { traceId: "0".repeat(32) },
    now: Date.now,
    db,
    emit: () => null,
    call: () => Promise.reject(new Error("the export route makes no calls")),
    authorize: () => ({ effect: "deny", reason: "edge", decisionId: "edge" }),
    log: { info: () => undefined, warn: () => undefined },
  });
  return {
    signinNo: (itemId) => {
      ensure({ db });
      return signinNoOf(db, itemId);
    },
    signinSecret: (itemId, handle, asker) =>
      inLine(itemId, async () => {
        const value = await read(handle, asker);
        const item = rowsOf(db.all(`SELECT * FROM vault_meta WHERE "id" = ?`, itemId))[0];
        return { value, signinNo: signinNoOf(db, itemId), owner: String(item?.["owner"] ?? "") };
      }),
    pullExport: (exportId, token) => exportPull(edge(), { exportId, token }),
    secret: async (handle, _space, asker) => read(handle, asker),
    signRs256: async (handle, _space, data) => {
      const raw = await read(handle);
      let key = raw;
      try {
        const j = JSON.parse(raw) as { private_key?: unknown };
        if (typeof j.private_key === "string") key = j.private_key;
      } catch {
        /* the field is the PEM itself */
      }
      return crypto.createSign("RSA-SHA256").update(data).sign(key).toString("base64url");
    },
  };
}

// ---- schema

const exportsSql = readFileSync(fileURLToPath(new URL("../migrations/0002_exports.sql", import.meta.url)), "utf8");
const ready = new WeakSet<object>();
function ensureExports(ctx: VaultCtx): void {
  ensure(ctx);
  if (ready.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT "id" FROM vault_export WHERE "id" = ?`, "probe");
  } catch {
    for (const s of statements(exportsSql)) ctx.db.run(s);
  }
  ready.add(ctx.db);
}

// ---- finding an item by name, handle or id

function itemBy(ctx: VaultCtx, ref: string, forTurn = false): Row {
  if (isId("vit", ref)) return reachable(ctx, ref, "use", { forTurn });
  const want = ref.replace(/^#/, "").toLowerCase();
  // a handle that can name two items resolves the same way everywhere: the asker's own Mine item first, then a Shared one (as secretPort.read and the host's resolver do), never table order
  const asker = ctx.actingFor ?? ctx.principal.id;
  const rank = (r: Row): number =>
    str(r, "scope") === "mine" && str(r, "owner") === asker ? 0 : str(r, "scope") === "shared" ? 1 : 2;
  // every item is ranked, but visibility (an access check or four) is asked only of the items whose handle or name matches, in the order the lookup tries them: the answer is the first visible match, as when every item was checked first
  const rows = rowsOf(ctx.db.all(`SELECT * FROM vault_meta`)).sort((a, b) => rank(a) - rank(b));
  const seen = new Map<string, boolean>();
  const mayReach = (r: Row): boolean => {
    const id = str(r, "id");
    let v = seen.get(id);
    if (v === undefined) {
      v = visible(ctx, r) || (forTurn && str(r, "scope") === "mine" && live(r) && turnFor(ctx, r));
      seen.set(id, v);
    }
    return v;
  };
  const handleKey = (r: Row): string => str(r, "handle").replace(/^#/, "").toLowerCase();
  const byHandle = (w: string): Row | undefined => rows.find((r) => handleKey(r) === w && mayReach(r));
  const folded = (): Row | undefined => {
    const to = aliasTarget(ctx.db, want);
    return to ? byHandle(to.replace(/^#/, "").toLowerCase()) : undefined;
  };
  const named = ref.trim().toLowerCase();
  const hit = byHandle(want) ?? rows.find((r) => str(r, "name").toLowerCase() === named && mayReach(r)) ?? folded();
  if (!hit)
    throw fail("validation.not_found", ctx.trace.traceId, {
      message: "That item is not in this Vault, or you cannot use it. Ask its owner to share it with you.",
    });
  return reachable(ctx, str(hit, "id"), "use", { forTurn });
}

const keysOf = (r: Row): string[] => parseJson<string[]>(r["fieldKeys"], []);
const viaOf = (r: Row): "device" | "host" => (str(r, "scope") === "mine" ? "device" : "host");

export function touch(ctx: VaultCtx, r: Row, o: { field?: string; purpose?: string }): void {
  const id = str(r, "id");
  record(ctx, id, "used", {
    ...(o.field ? { field: o.field } : {}),
    ...(o.purpose ? { detail: o.purpose.slice(0, 200) } : {}),
  });
  patchMeta(ctx, id, { lastUsedAt: ctx.now() });
  ctx.emit(
    "vault.used",
    `vault_item/${id}`,
    {
      itemId: id,
      ...(o.field ? { field: o.field } : {}),
      via: viaOf(r),
      ...(o.purpose ? { purpose: o.purpose.slice(0, 200) } : {}),
    },
    { vis: "participants" },
  );
}

// ---- vault.use

export async function use(ctx: VaultCtx, input: { item: string; fields?: string[]; purpose?: string }) {
  ensure(ctx);
  if (typeof input.item !== "string" || input.item.trim() === "") bad(ctx, "Name the item to use.");
  if (input.purpose !== undefined && typeof input.purpose !== "string") bad(ctx, "The purpose is text.");
  const r = itemBy(ctx, input.item, true);
  const have = keysOf(r);
  const wanted = input.fields ?? have;
  if (!Array.isArray(wanted) || wanted.some((f) => typeof f !== "string" || !FIELD_KEY.test(f)))
    bad(ctx, "Field keys are not valid.");
  const unknown = wanted.filter((k) => !have.includes(k));
  if (unknown.length) bad(ctx, `This item has no field ${unknown[0]}.`);
  touch(ctx, r, input.purpose ? { purpose: input.purpose } : {});
  const allowedHosts = hostsOf(ctx, str(r, "id"));
  const shape = shapeOf(ctx, str(r, "id"));
  return {
    handle: str(r, "handle"),
    itemId: str(r, "id"),
    fields: wanted,
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
    ...(shape.paths.length > 0 ? { allowedPaths: shape.paths } : {}),
    ...(shape.methods.length > 0 ? { allowedMethods: shape.methods } : {}),
    ...(shape.places.length > 0 ? { allowedPlaces: shape.places } : {}),
  };
}

/** Is this an item the caller may use, and has it hosts a sandbox may send its key to? No use is recorded: the caller is deciding whether a command that names it may run at all. */
export async function handleCheck(ctx: VaultCtx, input: { item: string }) {
  ensure(ctx);
  if (typeof input.item !== "string" || input.item.trim() === "") return { exists: false, allowsHosts: false };
  try {
    const r = itemBy(ctx, input.item, true);
    return { exists: true, allowsHosts: hostsOf(ctx, str(r, "id")).length > 0 };
  } catch {
    return { exists: false, allowsHosts: false };
  }
}

// ---- vault.fill

function parseHandle(ctx: VaultCtx, handle: unknown): { name: string; field?: string } {
  const m = typeof handle === "string" ? HANDLE.exec(handle) : null;
  if (!m) return bad(ctx, "A handle looks like #Dana_Lawmatics or #Dana_Lawmatics.api_key.");
  return { name: m[1]!, ...(m[2] ? { field: m[2] } : {}) };
}

/** The clock a code is made on, for both ways it leaves the Vault (a fill and the port): one source, so a code and its window never disagree. A test sets its own. */
let clock: () => number = () => Date.now();
export function setTotpClock(f: (() => number) | null): void {
  clock = f ?? (() => Date.now());
}
const realWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let wait = realWait;
/** For a test: how a code waits for the next window (null: really). */
export function setTotpSleep(f: ((ms: number) => Promise<void>) | null): void {
  wait = f ?? realWait;
}
/** At most this many codes of one item to one actor in a window: a code is a second factor, and a loop that asks for them is stopped. */
const CODES = { n: 6, windowMs: 10 * 60_000 } as const;
const codesGiven = new Map<string, number[]>();
function codeAllowed(itemId: string, actor: string): boolean {
  const t = clock();
  const key = `${itemId}|${actor}`;
  const recent = (codesGiven.get(key) ?? []).filter((x) => t - x < CODES.windowMs);
  if (recent.length >= CODES.n) {
    codesGiven.set(key, recent);
    return false;
  }
  recent.push(t);
  codesGiven.set(key, recent);
  if (codesGiven.size > 1000)
    for (const [k, v] of codesGiven) if (v.every((x) => t - x >= CODES.windowMs)) codesGiven.delete(k);
  return true;
}
/** For a test: forget the codes given. */
export function resetCodeLimit(): void {
  codesGiven.clear();
}

/** The text to type or send for one field: the value as stored, except a one-time-code seed, whose value is never handed out. Its current code is, with at least five seconds of its window left (with less, the next window's code after the wait), so the seed stays in the Vault and only the digits leave. `fromSeed` says a code was made, so the caller can record it. */
async function valueToUse(
  kind: string,
  key: string,
  stored: string,
  itemId: string,
  actor: string,
): Promise<{ value: string; fromSeed: boolean }> {
  if (!isSeedField(kind, key, stored)) return { value: stored, fromSeed: false };
  const made = codeToType(stored, clock());
  if (!made) throw new Error("That item's secret is not a one-time-code seed, so no code can be made from it.");
  if (!codeAllowed(itemId, actor))
    throw new Error("Too many one-time codes for this item in a short time. Wait a few minutes and try again.");
  if (made.waitMs > 0) await wait(made.waitMs);
  return { value: made.code, fromSeed: true };
}

function pick(ctx: VaultCtx, r: Row, fields: Field[], name?: string): Field {
  if (name) {
    const f = fields.find((x) => x.key === name);
    return f ?? bad(ctx, `This item has no field ${name}.`);
  }
  if (fields.length === 1) return fields[0]!;
  const secrets = fields.filter((f) => f.secret);
  if (secrets.length === 1) return secrets[0]!;
  return bad(ctx, `Name a field after the handle, like ${str(r, "handle")}.${fields[0]?.key ?? "key"}.`);
}

export async function fill(
  ctx: VaultCtx,
  input: { handle: string; target: { kind: string; ref: string }; returnValue?: boolean },
) {
  ensure(ctx);
  const h = parseHandle(ctx, input.handle);
  const t = obj(input.target);
  if (typeof t["kind"] !== "string" || t["kind"] === "" || typeof t["ref"] !== "string" || t["ref"] === "")
    bad(ctx, "Say where the value goes: a kind and a reference.");
  const kind = t["kind"] as string,
    ref = t["ref"] as string;
  const r = itemBy(ctx, h.name);
  if (isCompanyKey(str(r, "handle")) && ctx.principal.kind !== "person")
    return denied(ctx, "This key is for the server alone. Agents and automations never get it, not even by handle.");
  // a filled value stays where it was put, and a sign-in holds the key that renews it: its owner can see it here, nothing is given it
  if (host?.sinks[kind] && str(r, "kind") === "ai_subscription")
    return denied(ctx, "A subscription sign-in is never put into a website or another service.");
  const fields = await openFields(ctx, r);
  const f = pick(ctx, r, fields, h.field);
  if (f.secret && addressMoved(ctx, str(r, "id"), fields)) return denied(ctx, MOVED);
  const level = levelOn(ctx, "vault_item", str(r, "id"));
  const owner = ownRow(ctx, r);
  if (input.returnValue === true && !((owner || atLeast(level, "view")) && mayHaveValue(ctx, r)))
    return denied(ctx, "Only a person at View level can have the value back. Agents use values by handle.");
  const sink = host?.sinks[kind];
  if (!sink && input.returnValue !== true)
    throw fail("internal.unavailable", ctx.trace.traceId, { message: `This server has no place to fill ${kind} yet.` });
  reachable(ctx, str(r, "id"), "use"); // recheck after asynchronous Mine-key decryption
  // a one-time-code seed is never filled: its code is
  let value: string;
  let fromSeed = false;
  try {
    ({ value, fromSeed } = await valueToUse(
      str(r, "kind"),
      f.key,
      f.value,
      str(r, "id"),
      `${ctx.principal.kind}:${ctx.principal.id}`,
    ));
  } catch (e) {
    return bad(ctx, e instanceof Error ? e.message : "No code can be made from that item.");
  }
  if (sink)
    await sink(
      { value, ref, handle: str(r, "handle"), field: f.key, itemId: str(r, "id") },
      {
        space: ctx.space,
        principal: ctx.principal,
        ...(ctx.actingFor ? { actingFor: ctx.actingFor } : {}),
        traceId: ctx.trace.traceId,
        ...(ctx.trace.parent ? { parentSpanId: ctx.trace.parent } : {}),
        depth: ctx.depth ?? 0,
      },
    );
  // every code made is its own use in the item's history and its own vault.used event (item, field, who: the event's actor, and where it went: the kind of place), and never the code
  touch(ctx, r, { field: f.key, ...(fromSeed ? { purpose: `one-time code, ${kind}` } : {}) });
  return {
    filled: sink !== undefined,
    field: f.key,
    where: viaOf(r),
    ...(input.returnValue === true ? { value } : {}),
  };
}

// ---- vault.inject_env

function folderItems(ctx: VaultCtx, folderId: string): Row[] {
  return rowsOf(ctx.db.all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, folderId))
    .filter(
      (r) => visible(ctx, r) && atLeast(ownRow(ctx, r) ? "manage" : levelOn(ctx, "vault_item", str(r, "id")), "use"),
    )
    .sort(
      (a, b) =>
        str(a, "name").toLowerCase().localeCompare(str(b, "name").toLowerCase(), "en") ||
        str(a, "id").localeCompare(str(b, "id")),
    );
}

function folderAt(ctx: VaultCtx, folderId: unknown, need: "use" | "view"): Row {
  if (!isId("vfd", folderId)) bad(ctx, "Folder id is not valid.");
  const f = liveFolder(ctx, folderId);
  if (str(f, "scope") === "mine" && str(f, "owner") !== ctx.principal.id)
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That folder is not in this Vault." });
  if (str(f, "owner") !== ctx.principal.id && !atLeast(levelOn(ctx, "vault_folder", str(f, "id")), need))
    return denied(ctx, `That needs ${need} access to the folder.`);
  return f;
}

export async function injectEnv(ctx: VaultCtx, input: { folderId: string; purpose?: string }) {
  ensure(ctx);
  if (input.purpose !== undefined && typeof input.purpose !== "string") bad(ctx, "The purpose is text.");
  const f = folderAt(ctx, input.folderId, "use");
  const items = folderItems(ctx, str(f, "id")).filter(
    (r) => ctx.principal.kind === "person" || !isCompanyKey(str(r, "handle")),
  );
  const handles: string[] = [],
    keys: string[] = [],
    owner = new Map<string, string>();
  // Two items in the folder with the same field name: the first keeps the plain name, a later one gets its own item's name in front (API_KEY, then Dana_Lawmatics__API_KEY),
  // the same rule an exported .env uses. If that name is taken too, nothing is injected and the answer names both items.
  for (const r of items) {
    for (const k of keysOf(r)) {
      const item = str(r, "handle");
      let name = k;
      if (owner.has(name)) name = `${item.replace(/^#/, "")}__${k}`;
      if (owner.has(name))
        throw fail("validation.precondition_failed", ctx.trace.traceId, {
          message: `${item} and ${owner.get(name)} both end up as ${name} in the environment. Rename one of the two fields.`,
        });
      owner.set(name, item);
      handles.push(`${item}.${k}`);
      keys.push(name);
    }
    touch(ctx, r, input.purpose ? { purpose: input.purpose } : {});
  }
  return { handles, keys };
}

// ---- vault.export_env

async function expiryCap(ctx: VaultCtx): Promise<Expiry> {
  // the Space vault policy (vault.policy.set) is the one source; the settings key below is only the fallback while no policy has been saved
  try {
    const row = first(ctx.db.all(`SELECT * FROM vault_policy WHERE "id" = ?`, "space"));
    const max = parseJson<{ pullExpiryMax?: unknown }>(row?.["value"], {}).pullExpiryMax;
    if (typeof max === "string" && (EXPIRIES as readonly string[]).includes(max)) return max as Expiry;
  } catch {
    /* no policy table yet: nothing was ever saved */
  }
  try {
    const v = obj(obj(await ctx.call("settings.get", { key: "vault.export_expiry_max" }))["row"])["value"];
    if (typeof v === "string" && (EXPIRIES as readonly string[]).includes(v)) return v as Expiry;
  } catch {
    /* the setting is not readable: the default life */
  }
  return "1d";
}

/** The folder's own rule, set in folders.update and until now never read: an empty list leaves it to the permission; a list means those people, and the groups and roles it names. */
async function mayExport(ctx: VaultCtx, folder: Row): Promise<boolean> {
  const who = parseJson<Array<{ kind?: string; id?: string }>>(folder["whoCanExport"], []);
  if (who.length === 0 || ownRow(ctx, folder)) return true;
  if (who.some((s) => s.kind === ctx.principal.kind && s.id === ctx.principal.id)) return true;
  if (!who.some((s) => s.kind === "group" || s.kind === "role")) return false;
  try {
    const me = obj(
      obj(await ctx.call("access.principals.get", { principal: { kind: ctx.principal.kind, id: ctx.principal.id } }))[
        "principal"
      ],
    );
    const mine = new Set(
      [...(Array.isArray(me["roles"]) ? me["roles"] : []), ...(Array.isArray(me["groups"]) ? me["groups"] : [])].map(
        String,
      ),
    );
    return who.some((s) => s.id !== undefined && mine.has(s.id));
  } catch {
    return false;
  }
}

const sha = (s: string): string => crypto.createHash("sha256").update(s).digest("hex");
const pullUrl = (id: string, token: string): string => `${(host?.origin?.() ?? "https://vault.invalid").replace(/\/$/, "")}/exports/${id}?token=${token}`;

export async function exportEnv(
  ctx: VaultCtx,
  input: { folderId: string; expiresIn: string; itemIds?: string[]; idempotencyKey?: string },
) {
  ensureExports(ctx);
  if (!(EXPIRIES as readonly string[]).includes(input.expiresIn))
    bad(ctx, "A pull link lasts 1 hour, 1 day or 7 days.");
  if (input.itemIds !== undefined && (!Array.isArray(input.itemIds) || input.itemIds.some((i) => !isId("vit", i))))
    bad(ctx, "Item ids are not valid.");
  const cap = await expiryCap(ctx);
  if (EXPIRIES.indexOf(input.expiresIn as Expiry) > EXPIRIES.indexOf(cap))
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: `This Space limits pull links to ${cap}.`,
    });
  // a pull link hands over the values themselves: an agent never holds one, and neither does anyone below View, who may use a value but may not see it
  if (ctx.principal.kind === "agent") return denied(ctx, "Agents use values by handle; they never see them.");
  const f = folderAt(ctx, input.folderId, "use");
  if (!(await mayExport(ctx, f))) return denied(ctx, "This folder names who may export it.");
  const seeable = folderItems(ctx, str(f, "id")).filter((r) =>
    atLeast(ownRow(ctx, r) ? "manage" : levelOn(ctx, "vault_item", str(r, "id")), "view"),
  );
  // an item set to fill on the Space only stays on the Space: a .env file is exactly what that rules out
  let items = seeable.filter((r) => num(r, "spaceOnly") !== 1 && !isCompanyKey(str(r, "handle")));
  if (input.itemIds) items = items.filter((r) => input.itemIds!.includes(str(r, "id")));
  if (items.length === 0)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "Nothing here can be exported by you.",
    });
  const lines: string[] = [],
    used = new Set<string>();
  for (const r of items) {
    for (const fld of await openFields(ctx, r)) {
      const name = used.has(fld.key) ? `${str(r, "handle").replace(/^#/, "")}__${fld.key}` : fld.key;
      used.add(fld.key);
      lines.push(`${name}=${JSON.stringify(fld.value)}`);
    }
  }
  const id = newId("vex", ctx.now()),
    token = crypto.randomBytes(24).toString("base64url");
  const sealed = filler(ctx).seal(id, [
    { key: "env", value: lines.join("\n") + (lines.length ? "\n" : ""), secret: true },
  ]);
  const expiresAt = ctx.now() + EXPIRY_MS[input.expiresIn as Expiry];
  ctx.db.run(
    `INSERT INTO vault_export ("id", "folderId", "by", "createdAt", "expiresAt", "tokenHash", "box", "keyId", "itemCount", "pulledAt", "revokedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    str(f, "id"),
    ctx.principal.id,
    ctx.now(),
    expiresAt,
    sha(token),
    JSON.stringify(sealed.box),
    sealed.keyId,
    items.length,
    null,
    null,
  );
  for (const r of items) record(ctx, str(r, "id"), "exported", { detail: `pull link ${input.expiresIn}` });
  ctx.emit(
    "vault.exported",
    `vault_folder/${str(f, "id")}`,
    { exportId: id, folderId: str(f, "id"), itemCount: items.length, expiresAt },
    { vis: "participants" },
  );
  return {
    exportId: id,
    pullUrl: pullUrl(id, token),
    expiresAt,
  };
}

/** The pull route calls this with the id and token from the link: the .env text once, then never again (lead decision: a link is single use, durably). pulledAt is written in the same step as the read. */
export function exportPull(ctx: VaultCtx, input: { exportId: string; token: string }): string {
  ensureExports(ctx);
  const gone = (): never => {
    throw fail("validation.not_found", ctx.trace.traceId, { message: "This link is closed or has expired." });
  };
  const r = first(ctx.db.all(`SELECT * FROM vault_export WHERE "id" = ?`, String(input.exportId)));
  if (!r || r["revokedAt"] !== null || r["pulledAt"] !== null || num(r, "expiresAt") <= ctx.now()) return gone();
  const a = Buffer.from(sha(String(input.token))),
    b = Buffer.from(str(r, "tokenHash"));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return gone();
  const fields = filler(ctx).open(str(r, "id"), {
    enc: 1,
    keyId: str(r, "keyId"),
    box: parseJson(r["box"], { iv: "", ct: "", tag: "" }),
    rev: 1,
  });
  // claim the link first: the UPDATE only matches an unpulled row, so two pulls at once cannot both read it
  if (
    ctx.db.run(`UPDATE vault_export SET "pulledAt" = ? WHERE "id" = ? AND "pulledAt" IS NULL`, ctx.now(), str(r, "id"))
      .changes !== 1
  )
    return gone();
  return fields[0]?.value ?? "";
}

export async function exportsList(ctx: VaultCtx, input: { folderId?: string }) {
  ensureExports(ctx);
  if (input.folderId !== undefined && !isId("vfd", input.folderId)) bad(ctx, "Folder id is not valid.");
  const rows = rowsOf(ctx.db.all(`SELECT * FROM vault_export`)).filter(
    (r) =>
      r["revokedAt"] === null &&
      num(r, "expiresAt") > ctx.now() &&
      (input.folderId === undefined || str(r, "folderId") === input.folderId),
  );
  rows.sort((a, b) => num(b, "createdAt") - num(a, "createdAt") || str(a, "id").localeCompare(str(b, "id")));
  return {
    exports: rows.map((r) => ({
      id: str(r, "id"),
      folderId: str(r, "folderId"),
      by: str(r, "by"),
      expiresAt: num(r, "expiresAt"),
      pulled: r["pulledAt"] !== null,
    })),
  };
}

/**
 * The download link of the caller's own open export, made now. The server keeps only the hash of a link, so this makes a new one and the one before stops working.
 * Only the person whose export it is, never an agent: the link hands over the values. With no id it is their newest open export.
 */
export async function exportsLink(ctx: VaultCtx, input: { exportId?: string }) {
  ensureExports(ctx);
  if (ctx.principal.kind !== "person") return denied(ctx, "Only the person who made an export can get its link.");
  if (input.exportId !== undefined && !isId("vex", input.exportId)) bad(ctx, "Export id is not valid.");
  const open = rowsOf(ctx.db.all(`SELECT * FROM vault_export WHERE "by" = ?`, ctx.principal.id))
    .filter((r) => r["revokedAt"] === null && r["pulledAt"] === null && num(r, "expiresAt") > ctx.now())
    .filter((r) => input.exportId === undefined || str(r, "id") === input.exportId)
    .sort((a, b) => num(b, "createdAt") - num(a, "createdAt") || str(b, "id").localeCompare(str(a, "id")));
  const r = open[0];
  if (!r) throw fail("validation.not_found", ctx.trace.traceId, { message: "You have no open export. Make a new one." });
  const token = crypto.randomBytes(24).toString("base64url");
  ctx.db.run(`UPDATE vault_export SET "tokenHash" = ? WHERE "id" = ?`, sha(token), str(r, "id"));
  return { exportId: str(r, "id"), pullUrl: pullUrl(str(r, "id"), token), expiresAt: num(r, "expiresAt") };
}

export async function exportsRevoke(ctx: VaultCtx, input: { exportId: string }) {
  ensureExports(ctx);
  if (!isId("vex", input.exportId)) bad(ctx, "Export id is not valid.");
  const r = first(ctx.db.all(`SELECT * FROM vault_export WHERE "id" = ?`, input.exportId));
  if (!r) throw fail("validation.not_found", ctx.trace.traceId, { message: "That export does not exist." });
  if (r["revokedAt"] === null) {
    ctx.db.run(`UPDATE vault_export SET "revokedAt" = ? WHERE "id" = ?`, ctx.now(), input.exportId);
    ctx.emit(
      "vault.export_revoked",
      `vault_folder/${str(r, "folderId")}`,
      { exportId: input.exportId, folderId: str(r, "folderId") },
      { vis: "participants" },
    );
  }
  return { ok: true };
}

// ---- vault.key_used

/** The sandbox's proxy used, or refused to use, an item's key for one request: a use like any other (history, last use, vault.used), with what it was for in words. System calls only; a gone item is an error, so the proxy fills nothing. */
export async function keyUsed(ctx: VaultCtx, input: { itemId: string; host: string; method: string; action: string }) {
  ensure(ctx);
  if (!isSystemCall(ctx)) denied(ctx, "Only the sandbox's proxy reports the use of a key.");
  if (!isId("vit", input.itemId)) bad(ctx, "Item id is not valid.");
  if (!/^[a-z0-9.-]{1,253}$/.test(input.host)) bad(ctx, "That is not a host name.");
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(input.method))
    bad(ctx, "That is not a method.");
  if (!["filled", "withheld", "answer_withheld"].includes(input.action))
    bad(ctx, "That is not something the proxy does.");
  const r = liveItem(ctx, input.itemId);
  const what = input.action === "filled" ? "sent" : input.action === "withheld" ? "held back" : "answer held back";
  touch(ctx, r, { purpose: `at a sandbox's edge: ${what}, ${input.method} ${input.host}` });
  return { ok: true };
}

// ---- vault.report_scrub_miss

export async function reportScrubMiss(ctx: VaultCtx, input: { itemId: string; place: string; traceId: string }) {
  ensure(ctx);
  if (!isSystemCall(ctx)) denied(ctx, "Only the filler reports a value it could not scrub."); // a member could otherwise raise false scrub-miss alarms on any item
  if (!isId("vit", input.itemId)) bad(ctx, "Item id is not valid.");
  if (!["terminal", "http", "browser", "file", "chat"].includes(input.place)) bad(ctx, "That place is not known.");
  if (typeof input.traceId !== "string" || !/^[0-9a-f]{32}$/.test(input.traceId))
    bad(ctx, "The trace id is not valid.");
  ctx.log.warn("vault.scrub_miss", { itemId: input.itemId, place: input.place, traceId: input.traceId });
  ctx.emit(
    "vault.scrub_miss",
    `vault_item/${input.itemId}`,
    { itemId: input.itemId, place: input.place, traceId: input.traceId },
    { vis: "participants" },
  );
  return { ok: true };
}

// ---- the output scrubber

/** Every form a value takes in an output stream: as is, base64 at the three alignments (standard and url-safe, with and without padding), url-encoded, JSON-escaped and hex. */
export function forms(value: string): string[] {
  const out = new Set<string>([value]);
  const buf = Buffer.from(value, "utf8");
  for (let pad = 0; pad < 3; pad++) {
    const core = Buffer.concat([Buffer.alloc(pad), buf])
      .toString("base64")
      .replace(/=+$/, "");
    // the characters that mix the padding bytes, or the next byte of the stream, with ours depend on the neighbours: the middle is what an embedded copy always contains
    const head = pad === 0 ? 0 : Math.ceil((pad * 8) / 6),
      tail = (buf.length + pad) % 3 === 0 ? 0 : 1;
    const mid = core.slice(head, core.length - tail);
    if (mid.length >= 6) {
      out.add(mid);
      out.add(mid.replace(/\+/g, "-").replace(/\//g, "_"));
    }
  }
  out.add(buf.toString("base64"));
  out.add(buf.toString("base64url"));
  out.add(encodeURIComponent(value));
  out.add(encodeURIComponent(value).toLowerCase());
  out.add(JSON.stringify(value).slice(1, -1));
  out.add(buf.toString("hex"));
  out.add(buf.toString("hex").toUpperCase());
  return [...out].filter((s) => s.length >= 4).sort((a, b) => b.length - a.length);
}

export interface Scrubbed {
  text: string;
  replaced: number;
}
/** Replace every form of every secret in `text`. Values shorter than 4 characters are not scrubbed (they would eat ordinary words). */
export function scrub(text: string, secrets: readonly { handle: string; value: string }[]): Scrubbed {
  let out = text,
    replaced = 0;
  for (const s of secrets) {
    if (s.value.length < 4) continue;
    for (const form of forms(s.value)) {
      if (!out.includes(form)) continue;
      const parts = out.split(form);
      replaced += parts.length - 1;
      out = parts.join(`[${s.handle}]`);
    }
  }
  return { text: out, replaced };
}

/** The handles whose value (in a form the scrubber knows) is still in `text`: a non-empty answer is a vault.scrub_miss to report. */
export function leaks(text: string, secrets: readonly { handle: string; value: string }[]): string[] {
  return secrets
    .filter((s) => s.value.length >= 4 && forms(s.value).some((f) => text.includes(f)))
    .map((s) => s.handle);
}
