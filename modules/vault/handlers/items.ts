// Vault items (spec 2.17, 3.8; ARCH 7.8): list, get, reveal, history, put, update, move, mark rotated, delete, restore, share and unshare, and the vault folders items live in.
// An item is a name plus KEY=value fields. Mine items (a Mine folder) are sealed under the owner's item key (enc=2); Shared items (a Shared folder) are sealed by the filler (enc=1). Lists and get
// answer names, kinds and field keys, never a value; a value leaves only through vault.item.reveal, which needs View, is logged per actor and named in vault.revealed (field keys only).
// DECISION: a Mine item is invisible to everyone but its owner: an admin with every vault permission still does not see it in a list, cannot get it and cannot reveal it, and the key port gives its key only to the owner.
// DECISION: Shared reveal also needs the role permission vault.reveal (Owner and Admin); an agent never reveals (agents get Use only, spec 2.17), and reveal is rate limited by the host.
// DECISION: lists use the same decision as authorize (every row is probed along the vault ladder), so a list can never show what get would refuse. Sections: personal is my own Mine and Shared items, shared is
// Shared items other people own, space is every Shared item I can see; starred and following belong to spaces and come back empty here.
// DECISION: a Mine item cannot be shared; to share it, move it into a Shared folder (that re-encrypts it under the filler). A subscription sign-in (kind ai_subscription) stays Mine for ever.
// DECISION: Trash keeps the sealed row; restore brings it back whole. Deleting a folder, Space policy, export and import are other packets.
import { ensureTable } from "./watch.ts";
import { randomInt } from "node:crypto";
import { agentStanding } from "../../../lib/agent-asker.ts";
import { COMPANY_FOLDER, SEALED_FOLDER, isCompanyKey, isFiledLocked } from "../../../lib/company-keys.ts";
import { isHostService } from "../../../lib/trust.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { followAddress, keyWouldTravel } from "./key-address.ts";
import { addressProblem } from "./provider-defs.ts";
import { hostOf } from "./use.ts";
import { keyHint } from "./item-details.ts";
import { itemUses } from "./item-uses.ts";
import {
  ENC_MINE,
  ENC_MINE_SEALED,
  ENC_SHARED,
  currentFiller,
  currentKeyPort,
  openMine,
  openMineSealed,
  sealMine,
  sealMineTo,
  wrapKeyFromPersonKey,
} from "./crypto.ts";
import type { Field, SealedFields } from "./crypto.ts";
import { NEVER_SHARED, isKind, secretByDefault } from "../kinds/index.ts";
import {
  atLeast,
  anyItem,
  bad,
  denied,
  ensure,
  first,
  handleOf,
  isBackingFolder,
  isId,
  isInt,
  keyOf,
  levelOn,
  liveFolder,
  liveItem,
  list,
  metaOut,
  newId,
  num,
  obj,
  pageOf,
  paging,
  parseJson,
  patchMeta,
  record,
  refuse,
  rowsOf,
  str,
  strOrNull,
  cleanHosts,
  hostsOf,
  cleanShape,
  setShape,
  shapeOf,
} from "../projections.ts";
import { seesUse } from "../last-used.ts";
import type { Json, Row, VaultCtx } from "../projections.ts";

const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const MAX_VALUE = 64 * 1024;
const MAX_FIELDS = 500;
export const live = (r: Row): boolean => r["deleted_at"] === null || r["deleted_at"] === undefined;

// ---- sealed values

export function filler(ctx: VaultCtx) {
  const f = currentFiller();
  if (!f)
    throw fail("internal.unavailable", ctx.trace.traceId, {
      message: "The vault service is not running, so values cannot be read or saved. Restart it from Console.",
    });
  return f;
}

/** The words of a Mine item that cannot open because its owner's key is not on this node: they open when the owner is signed in, and nothing else needs doing. */
export const MINE_CLOSED =
  "Your Vault key is not on this server, so your sign-in cannot be opened. Your Mine items open while you are signed in: open Vyre on your device and sign in.";

/** The reason an item whose stored value no key this Space has can open carries (saved under an older key: a reset, a restore). A new sign-in replaces such an item. */
export const UNOPENABLE = "item_unopenable";
export const UNOPENABLE_WORDS = "This sign-in can't be opened on this device. Sign in again.";
export function isUnopenable(e: unknown): boolean {
  const x = e as { details?: { reason?: unknown }; error?: { details?: { reason?: unknown } } } | null;
  return (x?.error?.details?.reason ?? x?.details?.reason) === UNOPENABLE;
}

/** The wrap key of the signed-in owner, or a refusal. */
async function ownerWrap(ctx: VaultCtx, owner: string): Promise<Buffer> {
  // the owner themselves, or a turn run for them: the key exists only on a node where they unlocked it (ruling 62), so another person's turn never reaches it
  const theirs = (ctx.principal.id === owner && ctx.principal.kind === "person") || ctx.actingFor === owner;
  if (!theirs) return denied(ctx, "A Mine item belongs to one person. Only they can read or change it.");
  const key = await currentKeyPort()?.personKey(owner);
  if (!key)
    throw fail("auth.unauthenticated", ctx.trace.traceId, {
      message: MINE_CLOSED,
      details: { reason: "vault_locked" },
    });
  return wrapKeyFromPersonKey(key);
}

/** The owner's own key when this node holds it, else their public key to seal to: saving a Mine item never waits for an unlock. Null: neither (a person with no key bundle here). */
async function ownerSeal(ctx: VaultCtx, owner: string): Promise<{ wrap: Buffer } | { publicKey: string } | null> {
  const theirs = (ctx.principal.id === owner && ctx.principal.kind === "person") || ctx.actingFor === owner;
  if (!theirs) return denied(ctx, "A Mine item belongs to one person. Only they can read or change it.");
  const port = currentKeyPort();
  const key = await port?.personKey(owner);
  if (key) return { wrap: wrapKeyFromPersonKey(key) };
  const pub = await port?.publicKey?.(owner).catch(() => null);
  return pub ? { publicKey: pub } : null;
}

/** Whether a Mine item can be saved for this person now: their key is here, or their public key is known. */
export async function maySealMine(owner: string): Promise<boolean> {
  const port = currentKeyPort();
  if (await port?.personKey(owner)) return true;
  return Boolean(await port?.publicKey?.(owner).catch(() => null));
}

export function sealedOf(ctx: VaultCtx, itemId: string): SealedFields {
  const r = first(ctx.db.all(`SELECT * FROM vault_secret WHERE "itemId" = ?`, itemId));
  if (!r) throw fail("internal.unexpected", ctx.trace.traceId, { message: "This item has no stored value." });
  return {
    enc: num(r, "enc") === ENC_MINE ? ENC_MINE : num(r, "enc") === ENC_MINE_SEALED ? ENC_MINE_SEALED : ENC_SHARED,
    keyId: str(r, "keyId"),
    box: parseJson(r["box"], { iv: "", ct: "", tag: "" }),
    rev: num(r, "rev"),
    ...(strOrNull(r, "wrapped") ? { wrapped: parseJson(r["wrapped"], { iv: "", ct: "", tag: "" }) } : {}),
  };
}

export function storeSealed(ctx: VaultCtx, itemId: string, s: SealedFields): void {
  const have = first(ctx.db.all(`SELECT * FROM vault_secret WHERE "itemId" = ?`, itemId));
  if (have)
    ctx.db.run(
      `UPDATE vault_secret SET "enc" = ?, "keyId" = ?, "wrapped" = ?, "box" = ?, "rev" = ? WHERE "itemId" = ?`,
      s.enc,
      s.keyId,
      s.wrapped ? JSON.stringify(s.wrapped) : null,
      JSON.stringify(s.box),
      s.rev,
      itemId,
    );
  else
    ctx.db.run(
      `INSERT INTO vault_secret ("itemId", "enc", "keyId", "wrapped", "box", "rev") VALUES (?, ?, ?, ?, ?, ?)`,
      itemId,
      s.enc,
      s.keyId,
      s.wrapped ? JSON.stringify(s.wrapped) : null,
      JSON.stringify(s.box),
      s.rev,
    );
}

/** The wrap key of a Mine item's owner as this node holds it, with no principal check: for the host's save of a refreshed sign-in only, whose caller has checked the item and its owner. */
async function heldWrap(ctx: VaultCtx, owner: string): Promise<Buffer> {
  const key = await currentKeyPort()?.personKey(owner);
  if (!key)
    throw fail("auth.unauthenticated", ctx.trace.traceId, {
      message: "The owner's Mine items open while they are signed in to Vyre.",
      details: { reason: "vault_locked" },
    });
  return wrapKeyFromPersonKey(key);
}

/**
 * A sign-in a CLI refreshed during its owner's turn (providers.ts signinRefreshed, run only by the host's own call): open the owner's Mine item and seal its fields again under their key, the one the
 * turn's fill opened it with. `next` sees the fields as they are and answers the new ones, or null to leave the item alone. Answers whether it saved. No access check of its own.
 */
export async function resealOwn(ctx: VaultCtx, r: Row, next: (fields: Field[]) => Field[] | null): Promise<boolean> {
  if (str(r, "scope") !== "mine") return false;
  const id = str(r, "id"),
    owner = str(r, "owner");
  const sealed = sealedOf(ctx, id);
  if (sealed.enc !== ENC_MINE && sealed.enc !== ENC_MINE_SEALED) return false;
  const wrap = await heldWrap(ctx, owner);
  const fields = next(
    sealed.enc === ENC_MINE ? openMine(id, sealed, wrap) : await openSealedAs(ctx, id, sealed, owner),
  );
  if (fields === null) return false;
  storeSealed(ctx, id, sealMine(id, fields, wrap, sealed.rev + 1));
  ctx.db.run(`UPDATE vault_item_x SET "lastRotatedAt" = ? WHERE "itemId" = ?`, ctx.now(), id);
  return true;
}

/** An enc=3 row opened with the owner's private key (their person key must be on this node), then moved to enc=2 under their wrap key, so it opens the usual way from then on. */
async function openSealedAs(ctx: VaultCtx, id: string, sealed: SealedFields, owner: string): Promise<Field[]> {
  const wrap = await heldWrap(ctx, owner);
  const priv = await currentKeyPort()?.privateKey?.(owner);
  if (!priv)
    throw fail("auth.unauthenticated", ctx.trace.traceId, {
      message: MINE_CLOSED,
      details: { reason: "vault_locked" },
    });
  const fields = openMineSealed(id, sealed, priv);
  try {
    storeSealed(ctx, id, sealMine(id, fields, wrap, sealed.rev + 1));
  } catch {
    /* it opens as it is next time too */
  }
  return fields;
}

export async function openFields(ctx: VaultCtx, item: Row): Promise<Field[]> {
  const sealed = sealedOf(ctx, str(item, "id"));
  try {
    if (sealed.enc === ENC_MINE) return openMine(str(item, "id"), sealed, await ownerWrap(ctx, str(item, "owner")));
    if (sealed.enc === ENC_MINE_SEALED) {
      await ownerWrap(ctx, str(item, "owner"));
      return await openSealedAs(ctx, str(item, "id"), sealed, str(item, "owner"));
    }
    return filler(ctx).open(str(item, "id"), sealed);
  } catch (e) {
    if (e instanceof Error && "error" in e) throw e; // a refusal above
    throw fail("internal.unexpected", ctx.trace.traceId, {
      message:
        "This item could not be opened with the keys this Space has. If it was saved before a password reset, add it again.",
      details: { reason: UNOPENABLE },
    });
  }
}

async function sealFor(
  ctx: VaultCtx,
  itemId: string,
  scope: string,
  owner: string,
  fields: Field[],
  rev: number,
): Promise<SealedFields> {
  if (scope !== "mine") return filler(ctx).seal(itemId, fields, rev);
  const to = await ownerSeal(ctx, owner);
  if (to === null)
    throw fail("auth.unauthenticated", ctx.trace.traceId, {
      message: MINE_CLOSED,
      details: { reason: "vault_locked" },
    });
  return "wrap" in to ? sealMine(itemId, fields, to.wrap, rev) : sealMineTo(itemId, fields, to.publicKey, rev);
}

// ---- visibility

/** Mine items are the owner's alone; anything else is visible when authorize allows Use. */
/** A turn an agent runs for a person: ctx.actingFor comes from the server-side seed, never from input. */
export const turnFor = (ctx: VaultCtx, r: Row): boolean =>
  ctx.principal.kind === "agent" && ctx.actingFor !== undefined && str(r, "owner") === ctx.actingFor;

/**
 * Who a new folder or item belongs to: the caller, except an agent working for a person (ctx.actingFor comes from the server-side seed, never from input), which makes it for that person. Anything an
 * agent adds for someone is theirs (owner ruling, 14 Nov 2026); the agent is recorded as the maker by the registrar (made_by, host/src/gateway/resources.ts) and works with it through the access check.
 */
const makerOwner = (ctx: VaultCtx): string =>
  ctx.principal.kind === "agent" && typeof ctx.actingFor === "string" && ctx.actingFor !== ""
    ? ctx.actingFor
    : ctx.principal.id;

/** Is this the caller's own item? An agent's own standing on an item it owns counts for nobody and for no one it is acting for: asked by a person who holds nothing on it, the agent does not hand it over (lib/agent-asker.ts). */
const ownItem = (ctx: VaultCtx, r: Row): boolean =>
  str(r, "owner") === ctx.principal.id && agentStanding(ctx, () => false);

export function visible(ctx: VaultCtx, r: Row): boolean {
  if (!live(r)) return false;
  // the item behind a sealed record value is the Space's plumbing: it is not in any list or search, and opens only through the field (vault.item.reveal still checks the person's right on it)
  if (isBackingFolder(ctx, r["folderId"])) return false;
  if (str(r, "scope") === "mine") return str(r, "owner") === ctx.principal.id;
  return ownItem(ctx, r) || levelOn(ctx, "vault_item", str(r, "id")) !== null;
}

export function levelOf(ctx: VaultCtx, r: Row) {
  return ownItem(ctx, r) ? ("manage" as const) : levelOn(ctx, "vault_item", str(r, "id"));
}

/** An item the caller can see, at least at `need`; a Mine item of someone else does not exist for them. */
export function reachable(
  ctx: VaultCtx,
  id: string,
  need: "use" | "view" | "edit" | "manage",
  opts: { trashed?: boolean; forTurn?: boolean } = {},
): Row {
  if (!isId("vit", id)) bad(ctx, "Item id is not valid.");
  const r = opts.trashed ? anyItem(ctx, id) : liveItem(ctx, id);
  // rulings 62 and 96: only the engine's account lookup (vault.use, forTurn) lets an agent acting for the owner reach the owner's own Mine item, at "use" and nothing more (never listed, viewed, edited, revealed, filled or injected)
  const turn =
    opts.forTurn === true &&
    str(r, "scope") === "mine" &&
    str(r, "owner") !== ctx.principal.id &&
    need === "use" &&
    turnFor(ctx, r);
  if (str(r, "scope") === "mine" && str(r, "owner") !== ctx.principal.id && !turn)
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That item is not in this Vault." });
  if (!turn && !atLeast(levelOf(ctx, r), need))
    throw fail("permission.no_grant", ctx.trace.traceId, { message: `That needs ${need} access to the item.` });
  return r;
}

// ---- reads

/** Search finds an item by its name, handle, kind, field names or folder name (never a value), across every section: Mine, Shared with me and the Space's. */
function matchesText(ctx: VaultCtx, r: Row, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (needle === "") return true;
  const folder = first(ctx.db.all(`SELECT * FROM vault_folder WHERE id = ?`, str(r, "folderId")));
  const hay = [
    str(r, "name"),
    str(r, "handle"),
    str(r, "kind"),
    ...parseJson<string[]>(r["fieldKeys"], []),
    folder ? str(folder, "name") : "",
  ];
  return (
    hay.some((h) => h.toLowerCase().includes(needle)) ||
    needle
      .replace(/^#/, "")
      .split(/\s+/)
      .every((w) =>
        hay.some((h) =>
          h
            .toLowerCase()
            .replace(/[_\s]+/g, " ")
            .includes(w),
        ),
      )
  );
}

export async function itemsList(
  ctx: VaultCtx,
  input: { section?: string; folder?: string; kind?: string; q?: string; cursor?: string; limit?: number },
) {
  ensure(ctx);
  const { cursor, limit } = paging(ctx, obj(input));
  if (input.section !== undefined && !["personal", "shared", "space", "starred", "following"].includes(input.section))
    bad(ctx, "That section is not known.");
  if (input.folder !== undefined && !isId("vfd", input.folder)) bad(ctx, "Folder id is not valid.");
  if (input.kind !== undefined && !isKind(input.kind)) bad(ctx, "That kind is not known.");
  if (input.q !== undefined && typeof input.q !== "string") bad(ctx, "The search text is text.");
  const me = ctx.principal.id;
  const seen = rowsOf(ctx.db.all(`SELECT * FROM vault_meta`)).filter((r) => visible(ctx, r));
  const counts = {
    personal: seen.filter((r) => str(r, "owner") === me).length,
    shared: seen.filter((r) => str(r, "scope") === "shared" && str(r, "owner") !== me).length,
    space: seen.filter((r) => str(r, "scope") === "shared").length,
    starred: 0,
    following: 0,
  };
  const wanted = seen.filter((r) => {
    const s = input.section;
    if (s === "personal" && str(r, "owner") !== me) return false;
    if (s === "shared" && !(str(r, "scope") === "shared" && str(r, "owner") !== me)) return false;
    if (s === "space" && str(r, "scope") !== "shared") return false;
    if (s === "starred" || s === "following") return false;
    if (input.folder !== undefined && str(r, "folderId") !== input.folder) return false;
    if (input.kind !== undefined && str(r, "kind") !== input.kind) return false;
    if (input.q && !matchesText(ctx, r, input.q)) return false;
    return true;
  });
  wanted.sort(
    (a, b) =>
      str(a, "name").toLowerCase().localeCompare(str(b, "name").toLowerCase(), "en") ||
      str(a, "id").localeCompare(str(b, "id")),
  );
  const p = pageOf(wanted, cursor, limit);
  return { items: p.page.map((r) => metaOut(ctx, r)), counts, ...(p.next ? { next: p.next } : {}), total: p.total };
}

export async function itemGet(ctx: VaultCtx, input: { itemId: string; details?: boolean }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "use");
  const x = first(ctx.db.all(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, str(r, "id")));
  const secrets = parseJson<Record<string, boolean>>(x?.["secrets"], {});
  const level = levelOf(ctx, r),
    person = ctx.principal.kind !== "agent";
  const reveal = atLeast(level, "view") && mayHaveValue(ctx, r);
  let hint: string | undefined;
  if (input.details === true && reveal && str(r, "kind") === "api_key") {
    try {
      hint = keyHint(await openFields(ctx, r));
    } catch (e) {
      // the ending is a convenience: an item whose values cannot be opened right now still opens
      ctx.log.warn("vault.item_hint not read", { itemId: str(r, "id"), cls: e instanceof Error ? e.name : "unknown" });
    }
  }
  const uses = input.details === true && person ? await itemUses(ctx, r) : undefined;
  return {
    item: metaOut(ctx, r),
    ...(hint ? { hint } : {}),
    ...(uses ? { uses } : {}),
    fields: parseJson<string[]>(r["fieldKeys"], []).map((key) => ({
      key,
      secret: secrets[key] !== false,
      hasValue: true,
    })),
    may: {
      reveal,
      change: person && atLeast(level, "edit"),
      delete: person && atLeast(level, "manage"),
    },
  };
}

/** The one rule for who gets a value back, once they may view the item: a person, and for someone else's shared item only with the Reveal vault values permission. Show and fill both ask here. */
export function mayHaveValue(ctx: VaultCtx, r: Row): boolean {
  if (ctx.principal.kind === "agent") return false;
  if (str(r, "scope") !== "shared" || str(r, "owner") === ctx.principal.id) return true;
  return ctx.authorize({ perm: "vault.reveal", level: "view" }, { type: "vault_item", id: str(r, "id") }).effect === "allow";
}

export async function itemReveal(ctx: VaultCtx, input: { itemId: string; fields?: string[]; reason?: string }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "view");
  if (ctx.principal.kind === "agent") return denied(ctx, "Agents use values by handle; they never see them.");
  if (input.reason !== undefined && typeof input.reason !== "string") bad(ctx, "The reason is text.");
  if (
    input.fields !== undefined &&
    (!Array.isArray(input.fields) || input.fields.some((f) => typeof f !== "string" || !FIELD_KEY.test(f)))
  )
    bad(ctx, "Field keys are not valid.");
  if (!mayHaveValue(ctx, r)) return denied(ctx, "Revealing a shared value needs the Reveal vault values permission.");
  const all = await openFields(ctx, r);
  const asked = input.fields ?? all.map((f) => f.key);
  const unknown = asked.filter((k) => !all.some((f) => f.key === k));
  if (unknown.length) bad(ctx, `This item has no field ${unknown[0]}.`);
  const picked = all.filter((f) => asked.includes(f.key));
  for (const f of picked)
    record(ctx, str(r, "id"), "revealed", {
      field: f.key,
      ...(input.reason ? { detail: input.reason.slice(0, 200) } : {}),
    });
  ctx.emit(
    "vault.revealed",
    `vault_item/${str(r, "id")}`,
    { itemId: str(r, "id"), fields: picked.map((f) => f.key) },
    { vis: "participants" },
  );
  return { fields: picked.map((f) => ({ key: f.key, value: f.value })) };
}

export async function itemHistory(ctx: VaultCtx, input: { itemId: string; cursor?: string; limit?: number }) {
  ensure(ctx);
  const { cursor, limit } = paging(ctx, obj(input));
  const r = reachable(ctx, input.itemId, "edit");
  const uses = seesUse(ctx, r);
  const rows = rowsOf(ctx.db.all(`SELECT * FROM vault_history WHERE "itemId" = ?`, str(r, "id")))
    .filter((h) => uses || str(h, "action") !== "used")
    .sort((a, b) => num(b, "at") - num(a, "at") || str(b, "id").localeCompare(str(a, "id")));
  const p = pageOf(rows, cursor, limit);
  const entries = p.page.map((h) => ({
    at: num(h, "at"),
    actor: parseJson<Json>(h["actor"], {}),
    action: str(h, "action"),
    ...(strOrNull(h, "onBehalfOf") ? { onBehalfOf: parseJson<Json>(h["onBehalfOf"], {}) } : {}),
    ...(strOrNull(h, "field") ? { field: str(h, "field") } : {}),
    ...(strOrNull(h, "via") ? { via: str(h, "via") } : {}),
    ...(strOrNull(h, "detail") ? { detail: str(h, "detail") } : {}),
  }));
  return { entries, ...(p.next ? { next: p.next } : {}), total: p.total };
}

/**
 * Who used this key or sign-in, and how much (the provider page's Used by): turns and tokens per agent and per person, from the turns the engine metered against this item.
 * Level View on the item. The rows are the engine's own, so a person sees their own turns and a manager of AI spend sees everyone's; an actor the caller may not see is not listed.
 * The total counts each turn once (by agent), so people and agents are not added together.
 */
export async function itemUsage(ctx: VaultCtx, input: { itemId: string; since?: number }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "view");
  const itemId = str(r, "id");
  const ask = async (
    by: "agent" | "person",
  ): Promise<{
    rows: Array<{ key: string; totals: { turns: number; tokensIn: number; tokensOut: number } }>;
    totals: { turns: number; tokensIn: number; tokensOut: number };
  }> =>
    (await ctx.call("engine.usage.query", {
      by,
      itemId,
      ...(input.since !== undefined ? { from: input.since } : {}),
    })) as never;
  const [agents, people] = await Promise.all([ask("agent"), ask("person")]);
  const row =
    (kind: "agent" | "person") =>
    (x: { key: string; totals: { turns: number; tokensIn: number; tokensOut: number } }) => ({
      actor: { kind, id: x.key },
      turns: x.totals.turns,
      tokens: x.totals.tokensIn + x.totals.tokensOut,
    });
  const actors = [...agents.rows.map(row("agent")), ...people.rows.map(row("person"))].sort(
    (a, b) => b.tokens - a.tokens || a.actor.id.localeCompare(b.actor.id),
  );
  return { actors, total: { turns: agents.totals.turns, tokens: agents.totals.tokensIn + agents.totals.tokensOut } };
}

// ---- writes

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%^&*-_=+?";

/**
 * A password made here, from the system's random source: `length` characters, at least one of each kind asked for (lower case, upper case, digit, and a symbol when `symbols` is set), no look-alike characters
 * (0 O 1 l I). The value is put in the item's sealed field and goes nowhere else: not in the answer, an event, a log or the history.
 */
function generated(ctx: VaultCtx, g: unknown): string {
  const o = g !== null && typeof g === "object" && !Array.isArray(g) ? (g as Record<string, unknown>) : null;
  const length = o?.["length"];
  if (o === null || typeof length !== "number" || !Number.isInteger(length) || length < 12 || length > 128)
    return bad(ctx, "generate takes a length from 12 to 128.");
  if (o["symbols"] !== undefined && typeof o["symbols"] !== "boolean") bad(ctx, "symbols is true or false.");
  const kinds = [LOWER, UPPER, DIGITS, ...(o["symbols"] === true ? [SYMBOLS] : [])];
  const all = kinds.join("");
  const out: string[] = kinds.map((k) => k[randomInt(k.length)] as string);
  while (out.length < length) out.push(all[randomInt(all.length)] as string);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j] as string, out[i] as string];
  }
  return out.join("");
}

function cleanFields(ctx: VaultCtx, raw: unknown, what: string): Field[] {
  if (!Array.isArray(raw)) return bad(ctx, `${what} is a list of fields.`);
  if (raw.length > MAX_FIELDS) bad(ctx, `An item holds up to ${MAX_FIELDS} fields.`);
  const seen = new Set<string>();
  return raw.map((f) => {
    const o = obj(f);
    if (typeof o["key"] !== "string" || !FIELD_KEY.test(o["key"]))
      bad(ctx, "A field key starts with a letter and has letters, digits and underscores.");
    if (typeof o["value"] !== "string") bad(ctx, "A field value is text.");
    if ((o["value"] as string).length > MAX_VALUE)
      throw fail("validation.too_large", ctx.trace.traceId, { message: "A field value is up to 64 KB." });
    if (o["secret"] !== undefined && typeof o["secret"] !== "boolean") bad(ctx, "secret is true or false.");
    if (seen.has(o["key"] as string)) bad(ctx, `The field ${String(o["key"])} is listed twice.`);
    seen.add(o["key"] as string);
    return {
      key: o["key"] as string,
      value: o["value"] as string,
      secret: o["secret"] === undefined ? secretByDefault(o["key"] as string) : (o["secret"] as boolean),
    };
  });
}

function nameOf(ctx: VaultCtx, v: unknown): string {
  if (typeof v !== "string" || v.trim() === "" || v.length > 200)
    return bad(ctx, "An item name is 1 to 200 characters.");
  return v.trim();
}

function nameTaken(ctx: VaultCtx, folderId: string, name: string, except?: string): boolean {
  return rowsOf(ctx.db.all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, folderId)).some(
    (r) => live(r) && str(r, "id") !== except && str(r, "name").toLowerCase() === name.toLowerCase(),
  );
}

export function uniqueHandle(ctx: Pick<VaultCtx, "db">, name: string, except?: string): string {
  const base = handleOf(name);
  const taken = new Set(
    rowsOf(ctx.db.all(`SELECT * FROM vault_meta`))
      .filter((r) => str(r, "id") !== except)
      .map((r) => str(r, "handle").toLowerCase()),
  );
  let h = base;
  for (let n = 2; taken.has(h.toLowerCase()); n++) h = `${base}_${n}`;
  return h;
}

/** The folder company keys live in (lib/company-keys.ts holds the list of the server's folder names). */
export { COMPANY_FOLDER };

/** Only a Space that says it is Personal is one: when it cannot be asked, the key is locked away as in a team. */
async function personalSpace(ctx: VaultCtx): Promise<boolean> {
  const got = (await ctx.call("spaces.get", {}).catch(() => null)) as { space?: { kind?: unknown } } | null;
  return got?.space?.kind === "personal";
}

/** The Restricted shared folder for company keys: the one there is, else made now (through the host, so it is a resource at once), labelled Restricted before anything goes in. Labelling needs an owner or admin. */
async function companyFolder(ctx: VaultCtx, idem: string): Promise<string> {
  const have = rowsOf(ctx.db.all(`SELECT * FROM vault_folder WHERE "name" = ?`, COMPANY_FOLDER)).find(
    (f) => (f["deleted_at"] === null || f["deleted_at"] === undefined) && str(f, "scope") === "shared",
  );
  const id = have
    ? str(have, "id")
    : String(
        (
          (await ctx.call("vault.folders.create", {
            name: COMPANY_FOLDER,
            scope: "shared",
            idempotencyKey: `${idem}:company-folder`,
          })) as { folder: { id: string } }
        ).folder.id,
      );
  try {
    await ctx.call("access.labels.set", { resource: { type: "vault_folder", id }, label: "restricted" });
  } catch {
    return refuse(
      ctx,
      "A company key is kept in the Restricted Company connections folder, which only an owner or admin can set up. Ask one of them to add it.",
    );
  }
  return id;
}

/**
 * Where a key may go is a person's decision: an agent, even one acting for the owner, never sets it (a key that an injected instruction could point at its own host would be sent there). The names are checked
 * and cleaned; a bad one is refused in plain words.
 */
function shapeInput(ctx: VaultCtx, paths: unknown, methods: unknown, places: unknown) {
  if (ctx.principal.kind === "agent") return denied(ctx, "Only a person sets where a key may be used.");
  const c = cleanShape(paths, methods, places);
  if (!c.ok) return bad(ctx, c.why);
  return c.shape;
}

function hostsInput(ctx: VaultCtx, given: unknown): string[] {
  if (ctx.principal.kind === "agent") return denied(ctx, "Only a person sets where a key may be sent.");
  const c = cleanHosts(given);
  if (!c.ok) return bad(ctx, c.why);
  return c.hosts;
}

export async function itemPut(
  ctx: VaultCtx,
  input: {
    folderId: string;
    name: string;
    kind: string;
    fields: unknown[];
    template?: string;
    spaceOnly?: boolean;
    injectIntoDeployments?: boolean;
    rotateEveryDays?: number;
    allowedHosts?: string[];
    allowedPaths?: string[];
    allowedMethods?: string[];
    allowedPlaces?: string[];
    /** Make the password here: a field `password` is set to a new value of this length and is never returned. */
    generate?: { length: number; symbols?: boolean };
    idempotencyKey: string;
  },
) {
  ensure(ctx);
  keyOf(ctx, input);
  const hosts = input.allowedHosts === undefined ? [] : hostsInput(ctx, input.allowedHosts);
  const shape =
    input.allowedPaths === undefined && input.allowedMethods === undefined && input.allowedPlaces === undefined
      ? { paths: [], methods: [], places: [] }
      : shapeInput(ctx, input.allowedPaths, input.allowedMethods, input.allowedPlaces);
  if (!isId("vfd", input.folderId)) bad(ctx, "Folder id is not valid.");
  const name = nameOf(ctx, input.name);
  if (!isKind(input.kind)) bad(ctx, "That kind is not known.");
  // a password made here replaces any field of that name the caller listed, and is a secret field
  const listed = cleanFields(ctx, input.fields, "fields");
  const fields =
    input.generate === undefined
      ? listed
      : [
          ...listed.filter((f) => f.key !== "password"),
          { key: "password", value: generated(ctx, input.generate), secret: true },
        ];
  if (fields.length === 0) bad(ctx, "An item needs at least one field.");
  for (const [k, v] of [
    ["spaceOnly", input.spaceOnly],
    ["injectIntoDeployments", input.injectIntoDeployments],
  ] as const)
    if (v !== undefined && typeof v !== "boolean") bad(ctx, `${k} is true or false.`);
  if (input.rotateEveryDays !== undefined && (!isInt(input.rotateEveryDays) || input.rotateEveryDays < 1))
    bad(ctx, "The rotation reminder is a whole number of days.");
  // a company key (Google delegation, the Microsoft app, a sign-in app's secret) and the sign-in apps are filed in the Restricted "Company connections" folder whoever puts it and whichever shared folder they named, so a
  // member with Edit on that folder can never reveal a key that reads every mailbox (vault audit, Broken 8)
  // A Personal Space has one person and no way to lock a folder (labels are a Team feature), so a sign-in app stays in the folder that was named: nobody else is there to change it.
  const asked = liveFolder(ctx, input.folderId);
  const handle = handleOf(name);
  const lock = str(asked, "scope") === "shared" && isFiledLocked(handle) && ((isCompanyKey(handle) && !/^#internet_address/i.test(handle)) || !(await personalSpace(ctx)));
  const folder = lock ? liveFolder(ctx, await companyFolder(ctx, input.idempotencyKey)) : asked;
  const scope = str(folder, "scope") === "mine" ? "mine" : "shared";
  // Mine is "you and the agents working for you": an agent acting for the folder's owner may put a key in it (and use it in that person's turns), never in anyone else's Mine
  const forOwner =
    ctx.principal.kind === "agent" && ctx.actingFor !== undefined && str(folder, "owner") === ctx.actingFor;
  if (scope === "mine" && str(folder, "owner") !== ctx.principal.id && !forOwner)
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That folder is not in this Vault." });
  if (
    scope === "shared" &&
    !atLeast(levelOn(ctx, "vault_folder", str(folder, "id")), "edit") &&
    str(folder, "owner") !== ctx.principal.id
  )
    return denied(ctx, "Adding to this folder needs edit access.");
  if (scope === "shared" && NEVER_SHARED.has(input.kind))
    refuse(ctx, "A subscription sign-in is yours alone. Put it in a Mine folder.");
  if (ctx.principal.kind === "agent" && scope === "mine" && !forOwner)
    return denied(
      ctx,
      "An agent cannot put items in someone's Mine folder. Ask for the key with vault_request; the person pastes it in their own app.",
    );
  if (nameTaken(ctx, str(folder, "id"), name))
    throw fail("validation.duplicate", ctx.trace.traceId, {
      message: "This folder already has an item with that name.",
    });

  const now = ctx.now();
  const id = newId("vit", now);
  const itemOwner = scope === "shared" || forOwner ? makerOwner(ctx) : ctx.principal.id;
  const sealed = await sealFor(ctx, id, scope, scope === "mine" ? itemOwner : ctx.principal.id, fields, 1);
  storeSealed(ctx, id, sealed);
  ctx.db.run(
    `INSERT INTO vault_meta ("id", "name", "kind", "folderId", "owner", "scope", "fieldKeys", "handle", "spaceOnly", "injectIntoDeployments", "rotateEveryDays", "version", "updated_at", "updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    input.kind,
    str(folder, "id"),
    itemOwner,
    scope,
    JSON.stringify(fields.map((f) => f.key)),
    uniqueHandle(ctx, name),
    input.spaceOnly === true ? 1 : 0,
    input.injectIntoDeployments === true ? 1 : 0,
    input.rotateEveryDays ?? null,
    0,
    now,
    now,
  );
  ctx.db.run(
    `INSERT INTO vault_item_x ("itemId", "createdAt", "secrets") VALUES (?, ?, ?)`,
    id,
    now,
    JSON.stringify(Object.fromEntries(fields.map((f) => [f.key, f.secret]))),
  );
  if (hosts.length > 0)
    ctx.db.run(`INSERT INTO vault_item_hosts ("itemId", "hosts") VALUES (?, ?)`, id, JSON.stringify(hosts));
  setShape(ctx, id, shape);
  record(ctx, id, "created");
  ctx.emit(
    "vault.item_created",
    `vault_item/${id}`,
    { itemId: id, kind: input.kind, folderId: str(folder, "id"), scope, name },
    { vis: "participants" },
  );
  return { item: metaOut(ctx, liveItem(ctx, id)) };
}

export async function itemUpdate(
  ctx: VaultCtx,
  input: {
    itemId: string;
    name?: string;
    fieldsSet?: unknown[];
    fieldsRemove?: string[];
    spaceOnly?: boolean;
    injectIntoDeployments?: boolean;
    rotateEveryDays?: number | null;
    allowedHosts?: string[];
    allowedPaths?: string[];
    allowedMethods?: string[];
    allowedPlaces?: string[];
    /** A sign-in saved again over an item no key can open: the new fields REPLACE the unreadable value under the current key (same item, handle, name and history). System use, not an input of the capability. */
    replaceUnopenable?: boolean;
    expectedUpdatedAt?: number;
  },
  /** The access the change needs. A connection's own housekeeping (itemRotateField) needs only the use the connection already holds. */
  level: "edit" | "use" = "edit",
  /** How often this change already started over because another one was saved first. */
  again = 0,
): Promise<{ item: ReturnType<typeof metaOut> }> {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, level);
  // a caller that read the item at updatedAt N is refused when it has changed since (F50); nothing is checked without it
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== num(r, "updatedAt"))
    throw fail("validation.version_conflict", ctx.trace.traceId, {
      message: "This changed after it was read, so this change was not saved. Read it again and redo the change.",
    });
  const changed: Record<string, string | number | null> = {};
  const settings: string[] = [];
  if (input.name !== undefined) {
    const name = nameOf(ctx, input.name);
    if (name !== str(r, "name")) {
      if (nameTaken(ctx, str(r, "folderId"), name, str(r, "id")))
        throw fail("validation.duplicate", ctx.trace.traceId, {
          message: "This folder already has an item with that name.",
        });
      // the handle stays: agents, chats and automations hold it, and renaming must not cut them off from the key
      changed["name"] = name;
      settings.push("name");
    }
  }
  for (const [k, col] of [
    ["spaceOnly", "spaceOnly"],
    ["injectIntoDeployments", "injectIntoDeployments"],
  ] as const) {
    const v = input[k];
    if (v === undefined) continue;
    if (typeof v !== "boolean") bad(ctx, `${k} is true or false.`);
    if ((v ? 1 : 0) !== num(r, col)) {
      changed[col] = v ? 1 : 0;
      settings.push(k);
    }
  }
  let newShape: { paths: string[]; methods: string[]; places: string[] } | undefined;
  if (input.allowedPaths !== undefined || input.allowedMethods !== undefined || input.allowedPlaces !== undefined) {
    const have = shapeOf(ctx, str(r, "id"));
    const next = shapeInput(
      ctx,
      input.allowedPaths ?? have.paths,
      input.allowedMethods ?? have.methods,
      input.allowedPlaces ?? have.places,
    );
    if (JSON.stringify(next) !== JSON.stringify(have)) {
      newShape = next;
      settings.push("allowedPaths");
    }
  }
  let newHosts: string[] | undefined;
  let websiteAdded = false;
  if (input.allowedHosts !== undefined) {
    newHosts = hostsInput(ctx, input.allowedHosts);
    if (JSON.stringify(newHosts) !== JSON.stringify(hostsOf(ctx, str(r, "id")))) settings.push("allowedHosts");
    else newHosts = undefined;
    const known = hostsOf(ctx, str(r, "id"));
    // the connect card is the one way without typing it: the person pressed Connect with the service's own addresses in front of them
    websiteAdded = ctx.callerModule !== "vault-requests" && (newHosts ?? []).some((h) => !known.includes(h));
  }
  if (input.rotateEveryDays !== undefined) {
    if (input.rotateEveryDays !== null && (!isInt(input.rotateEveryDays) || input.rotateEveryDays < 1))
      bad(ctx, "The rotation reminder is a whole number of days, or null to clear it.");
    changed["rotateEveryDays"] = input.rotateEveryDays;
    settings.push("rotateEveryDays");
  }
  const set = input.fieldsSet === undefined ? [] : cleanFields(ctx, input.fieldsSet, "fieldsSet");
  const remove =
    input.fieldsRemove === undefined
      ? []
      : list(input.fieldsRemove).map((k) =>
          typeof k === "string" && FIELD_KEY.test(k) ? k : bad(ctx, "Field keys are not valid."),
        );
  // a newly allowed website is a new place for the key to go, so it asks for the key like a changed address does
  if (websiteAdded && set.length === 0) {
    const x = first(ctx.db.all(`SELECT "secrets" FROM vault_item_x WHERE "itemId" = ?`, str(r, "id")));
    if (Object.values(parseJson<Record<string, boolean>>(x?.["secrets"], {})).includes(true))
      bad(ctx, "Enter the key again too: a saved key is never sent to a new address.");
  }
  const fieldsChanged: string[] = [];
  if (set.length || remove.length) {
    let have: Field[];
    let replaced = false;
    const hostsRead = JSON.stringify(hostsOf(ctx, str(r, "id")));
    let read = sealedOf(ctx, str(r, "id"));
    try {
      have = await openFields(ctx, r);
      // opening a value sealed to its owner's public key saves it again under their own key: that is not another change
      if (read.enc === ENC_MINE_SEALED) read = sealedOf(ctx, str(r, "id"));
    } catch (e) {
      if (input.replaceUnopenable === true && isUnopenable(e) && remove.length === 0 && set.length > 0) {
        have = [];
        replaced = true;
      } else throw e;
    }
    let next = have.filter((f) => !remove.includes(f.key));
    for (const k of remove) if (!have.some((f) => f.key === k)) bad(ctx, `This item has no field ${k}.`);
    for (const f of set)
      next = next.some((n) => n.key === f.key) ? next.map((n) => (n.key === f.key ? f : n)) : [...next, f];
    if (next.length === 0) bad(ctx, "An item needs at least one field.");
    const notRetyped = have.some((f) => f.secret === true && !set.some((g) => g.key === f.key));
    if (keyWouldTravel(have, next, set, remove) || (websiteAdded && notRetyped))
      bad(ctx, "Enter the key again too: a saved key is never sent to a new address.");
    // an AI account address changed here goes through the same check as adding one: no key in the address, https for a key, and the host guard
    if (set.some((f) => f.key === "address") || remove.includes("address")) {
      const addr = next.find((f) => f.key === "address")?.value.trim() ?? "";
      let hasAccount = false;
      try {
        hasAccount = rowsOf(ctx.db.all(`SELECT "id" FROM vault_provider WHERE "itemId" = ?`, str(r, "id"))).length > 0;
      } catch {
        // no AI account was ever added in this Space yet, so its table is not made and no account follows this item
        hasAccount = false;
      }
      if (hasAccount && addr !== "") {
        const hasKey = next.some((f) => f.secret === true);
        const refuse = hostOf()?.refuse;
        const caller = ctx.actingFor ?? ctx.principal.id;
        const why = addressProblem(addr, hasKey) ?? (refuse ? await refuse({ address: addr, caller }) : null);
        if (why) bad(ctx, why);
      }
    }
    const sealed = await sealFor(ctx, str(r, "id"), str(r, "scope"), str(r, "owner"), next, read.rev + 1);
    // the awaits above let another change land: the same checks again, in the same step as the write
    const now = reachable(ctx, input.itemId, level);
    // writing what was read before would put the real key back beside a website the other change added, so this one starts over from what is saved now
    const overtaken =
      sealedOf(ctx, str(r, "id")).rev !== read.rev || JSON.stringify(hostsOf(ctx, str(r, "id"))) !== hostsRead;
    if (overtaken && input.expectedUpdatedAt === undefined && again < 5)
      return itemUpdate(ctx, input, level, again + 1);
    if (overtaken || (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== num(now, "updatedAt")))
      throw fail("validation.version_conflict", ctx.trace.traceId, {
        message: "This changed after it was read, so this change was not saved. Read it again and redo the change.",
      });
    storeSealed(ctx, str(r, "id"), sealed);
    changed["fieldKeys"] = JSON.stringify(next.map((f) => f.key));
    ctx.db.run(
      `UPDATE vault_item_x SET "secrets" = ? WHERE "itemId" = ?`,
      JSON.stringify(Object.fromEntries(next.map((f) => [f.key, f.secret]))),
      str(r, "id"),
    );
    fieldsChanged.push(...new Set([...set.map((f) => f.key), ...remove]));
    if (fieldsChanged.includes("address")) followAddress(ctx, str(r, "id"), next);
    for (const k of fieldsChanged)
      record(ctx, str(r, "id"), "edited", {
        field: k,
        ...(replaced ? { detail: "Replaced: the earlier value could not be opened with the current keys." } : {}),
      });
    // a new value is a rotation: a reminder that keeps nagging after the key was changed teaches people to ignore it
    if (set.length > 0)
      ctx.db.run(`UPDATE vault_item_x SET "lastRotatedAt" = ? WHERE "itemId" = ?`, ctx.now(), str(r, "id"));
  }
  if (!fieldsChanged.length && !settings.length) return { item: metaOut(ctx, r) };
  if (newShape !== undefined) setShape(ctx, str(r, "id"), newShape);
  if (newHosts !== undefined) {
    ctx.db.run(`DELETE FROM vault_item_hosts WHERE "itemId" = ?`, str(r, "id"));
    if (newHosts.length > 0)
      ctx.db.run(
        `INSERT INTO vault_item_hosts ("itemId", "hosts") VALUES (?, ?)`,
        str(r, "id"),
        JSON.stringify(newHosts),
      );
  }
  patchMeta(ctx, str(r, "id"), changed);
  if (settings.length) record(ctx, str(r, "id"), "edited", { detail: settings.join(", ") });
  // a sign-in saved again on an account that read "Sign in again" puts it back to working; the next turn proves it
  if (fieldsChanged.some((k) => k === "setup_token" || k === "credentials" || k === "api_key" || k === "server_signin")) {
    try {
      ctx.db.run(
        `UPDATE vault_provider SET "state" = 'ok' WHERE "itemId" = ? AND "state" = 'needs_sign_in'`,
        str(r, "id"),
      );
    } catch {
      /* no provider table yet: nothing to put back */
    }
  }
  ctx.emit(
    "vault.item_updated",
    `vault_item/${str(r, "id")}`,
    { itemId: str(r, "id"), fieldsChanged, settingsChanged: settings, kind: str(r, "kind") },
    { vis: "participants" },
  );
  return { item: metaOut(ctx, liveItem(ctx, str(r, "id"))) };
}

/**
 * A connection's own housekeeping: an app that rotates its refresh token on every renewal hands back a new one, and the item the connection holds must take it at once or the connection is lost. This asks only for the
 * use the connection already has, never edit; it changes one existing secret field and nothing else, and leaves the audit line and history of any edit.
 */
export async function itemRotateField(ctx: VaultCtx, input: { itemId: string; key: string; value: string }) {
  ensure(ctx);
  // only the connector's own refresh token is renewed with use alone; anything else replaces what everybody has, and that is a change
  const housekeeping = ctx.callerModule === "connectors" && input.key === "refresh_token";
  const r = reachable(ctx, input.itemId, housekeeping ? "use" : "edit");
  if (
    typeof input.key !== "string" ||
    !FIELD_KEY.test(input.key) ||
    typeof input.value !== "string" ||
    input.value === ""
  )
    bad(ctx, "Name the field and give its new value.");
  const have = await openFields(ctx, r);
  if (!have.some((f) => f.key === input.key && f.secret === true))
    bad(ctx, `This item has no secret field ${input.key} to rotate.`);
  return itemUpdate(
    ctx,
    { itemId: input.itemId, fieldsSet: [{ key: input.key, value: input.value, secret: true }] },
    "use",
  );
}

export async function itemMove(ctx: VaultCtx, input: { itemId: string; folderId: string }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "manage");
  if (!isId("vfd", input.folderId)) bad(ctx, "Folder id is not valid.");
  const target = liveFolder(ctx, input.folderId);
  if (str(target, "id") === str(r, "folderId")) return { item: metaOut(ctx, r) };
  const to = str(target, "scope") === "mine" ? "mine" : "shared";
  if (to === "mine" && (str(target, "owner") !== ctx.principal.id || str(r, "owner") !== ctx.principal.id))
    refuse(ctx, "Only the owner can move an item into their own Mine folder.");
  if (to === "shared" && NEVER_SHARED.has(str(r, "kind") as never))
    refuse(ctx, "A subscription sign-in is yours alone. It cannot move to a Shared folder.");
  if (
    to === "shared" &&
    !atLeast(levelOn(ctx, "vault_folder", str(target, "id")), "edit") &&
    str(target, "owner") !== ctx.principal.id
  )
    return denied(ctx, "Adding to that folder needs edit access.");
  if (nameTaken(ctx, str(target, "id"), str(r, "name"), str(r, "id")))
    throw fail("validation.duplicate", ctx.trace.traceId, {
      message: "That folder already has an item with this name.",
    });
  if (to !== str(r, "scope")) {
    // crossing Mine and Shared: open under the old key, seal under the new one. A Mine item can only be opened by its owner, so only they can send it across.
    if (str(r, "owner") !== ctx.principal.id) refuse(ctx, "Only the owner can move a Mine item to a Shared folder.");
    // a yes from before the item was Mine opens nothing while it is there, and would again on the way out. Dropped before the move, not after: no moment when it counts
    if (to === "shared") await dropOldShares(ctx, str(r, "id"));
    let read = sealedOf(ctx, str(r, "id"));
    const fields = await openFields(ctx, r);
    if (read.enc === ENC_MINE_SEALED) read = sealedOf(ctx, str(r, "id"));
    const sealed = await sealFor(ctx, str(r, "id"), to, str(r, "owner"), fields, read.rev + 1);
    // a change saved meanwhile may have put a new website beside another key: the key read before must not go back beside it
    if (sealedOf(ctx, str(reachable(ctx, input.itemId, "manage"), "id")).rev !== read.rev)
      throw fail("validation.version_conflict", ctx.trace.traceId, {
        message: "This item changed while it was being moved, so it was not moved. Try again.",
      });
    storeSealed(ctx, str(r, "id"), sealed);
  }
  const from = str(r, "folderId");
  patchMeta(ctx, str(r, "id"), { folderId: str(target, "id"), scope: to });
  record(ctx, str(r, "id"), "moved", { detail: `${from} to ${str(target, "id")}` });
  ctx.emit(
    "vault.item_moved",
    `vault_item/${str(r, "id")}`,
    { itemId: str(r, "id"), fromFolderId: from, toFolderId: str(target, "id") },
    { vis: "participants" },
  );
  // item.moved takes fld_ and vfd_ folders alike (P-CC_28), so a Vault move carries from and to on the shared event too
  ctx.emit("item.moved", `vault_item/${str(r, "id")}`, {
    resource: { type: "vault_item", id: str(r, "id") },
    fromFolderId: from,
    toFolderId: str(target, "id"),
  });
  return { item: metaOut(ctx, liveItem(ctx, str(r, "id"))) };
}

async function dropOldShares(ctx: VaultCtx, itemId: string): Promise<void> {
  const out = obj(await ctx.call("access.unshare", { resource: { type: "vault_item", id: itemId } }));
  if (isInt(out["revoked"]) && out["revoked"] > 0) record(ctx, itemId, "unshared", { detail: "all, on leaving Mine" });
}

export async function itemMarkRotated(ctx: VaultCtx, input: { itemId: string }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "edit");
  ctx.db.run(`UPDATE vault_item_x SET "lastRotatedAt" = ? WHERE "itemId" = ?`, ctx.now(), str(r, "id"));
  patchMeta(ctx, str(r, "id"), {});
  record(ctx, str(r, "id"), "rotated");
  ctx.emit("vault.item_rotated", `vault_item/${str(r, "id")}`, { itemId: str(r, "id") }, { vis: "participants" });
  return { item: metaOut(ctx, liveItem(ctx, str(r, "id"))) };
}

/** An item that is deleted takes the paid runs the sweep watched for it (vault.watch_run). */
function dropWatched(ctx: VaultCtx, itemId: string): void {
  ensureTable(ctx);
  ctx.db.run(`DELETE FROM vault_watched_run WHERE "itemId" = ?`, itemId);
}

export async function itemDelete(ctx: VaultCtx, input: { itemId: string }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "manage");
  patchMeta(ctx, str(r, "id"), { deleted_at: ctx.now() });
  ctx.db.run(`UPDATE vault_item_x SET "deletedBy" = ? WHERE "itemId" = ?`, ctx.principal.id, str(r, "id"));
  dropWatched(ctx, str(r, "id"));
  record(ctx, str(r, "id"), "deleted");
  ctx.emit("vault.item_deleted", `vault_item/${str(r, "id")}`, { itemId: str(r, "id") }, { vis: "participants" });
  return { ok: true };
}

/**
 * Take back a key that a connect card saved and could not connect: the item, its sealed value, its history and its shares are removed for good, so nothing of it is left in the Vault or in Trash.
 * It is no general erase (review r-keyreach-9-b-connect, item C). It works only for a person's own call, only with the id of the connect request that saved this very item in its open try (the request module
 * answers that, and only for that person's own request), only on the person's own item, and only while the item has no use, reveal, edit or move on its record. An agent never reaches it.
 */
export async function itemDiscardNew(ctx: VaultCtx, input: { itemId: string; requestId: string }) {
  ensure(ctx);
  if (ctx.principal.kind !== "person") refuse(ctx, "Only a person can take back a key they just saved.");
  const r = reachable(ctx, input.itemId, "manage");
  const id = str(r, "id");
  const x = first(ctx.db.all(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, id));
  const history = ctx.db.all(`SELECT * FROM vault_history WHERE "itemId" = ?`, id) as Record<string, unknown>[];
  const only = history.every((h) => ["created", "shared"].includes(String(h["action"])));
  if (!x || !only || str(r, "owner") !== ctx.principal.id)
    refuse(ctx, "Only a key you saved from a connect card, and nobody has used, can be taken back.");
  // bound to the one request: the card that saved this item in this try says yes, nobody else does
  try {
    await ctx.call("vault.connect_card.may_discard", { requestId: input.requestId, itemId: id });
  } catch {
    refuse(ctx, "Only a key you saved from a connect card, and nobody has used, can be taken back.");
  }
  ctx.db.run(`DELETE FROM vault_secret WHERE "itemId" = ?`, id);
  ctx.db.run(`DELETE FROM vault_history WHERE "itemId" = ?`, id);
  ctx.db.run(`DELETE FROM vault_item_x WHERE "itemId" = ?`, id);
  ctx.db.run(`DELETE FROM vault_item_hosts WHERE "itemId" = ?`, id);
  ctx.db.run(`DELETE FROM vault_item_shape WHERE "itemId" = ?`, id);
  dropWatched(ctx, id);
  ctx.db.run(`DELETE FROM vault_meta WHERE "id" = ?`, id);
  return { ok: true };
}

export async function itemRestore(ctx: VaultCtx, input: { itemId: string }) {
  ensure(ctx);
  const r = reachable(ctx, input.itemId, "manage", { trashed: true });
  if (live(r)) refuse(ctx, "That item is not in Trash.");
  if (!first(ctx.db.all(`SELECT "itemId" FROM vault_secret WHERE "itemId" = ?`, str(r, "id"))))
    refuse(ctx, "Its key was erased when the account was removed, so it cannot come back. Add it again.");
  const folder = first(ctx.db.all(`SELECT * FROM vault_folder WHERE id = ?`, str(r, "folderId")));
  if (!folder || !live(folder)) refuse(ctx, "Its folder is gone. Move the item to another folder first.");
  if (nameTaken(ctx, str(r, "folderId"), str(r, "name")))
    throw fail("validation.duplicate", ctx.trace.traceId, {
      message: "This folder already has an item with that name.",
    });
  patchMeta(ctx, str(r, "id"), { deleted_at: null });
  ctx.db.run(`UPDATE vault_item_x SET "deletedBy" = ? WHERE "itemId" = ?`, null, str(r, "id"));
  record(ctx, str(r, "id"), "restored");
  ctx.emit("vault.item_restored", `vault_item/${str(r, "id")}`, { itemId: str(r, "id") }, { vis: "participants" });
  return { item: metaOut(ctx, liveItem(ctx, str(r, "id"))) };
}

// ---- sharing: a thin front over access.share and access.unshare

type ResourceIn = { type: string; id: string };
function shareTarget(
  ctx: VaultCtx,
  resource: ResourceIn,
  need: "view" | "manage",
): { row: Row; kind: "vault_item" | "vault_folder" } {
  const r = obj(resource);
  if (r["type"] === "vault_item" && typeof r["id"] === "string") {
    const row = reachable(ctx, r["id"], need);
    return { row, kind: "vault_item" };
  }
  if (r["type"] === "vault_folder" && isId("vfd", r["id"])) {
    const row = liveFolder(ctx, r["id"] as string);
    if (str(row, "scope") === "mine" && str(row, "owner") !== ctx.principal.id)
      throw fail("validation.not_found", ctx.trace.traceId, { message: "That folder is not in this Vault." });
    return { row, kind: "vault_folder" };
  }
  return bad(ctx, "Share an item or a folder.");
}

/** What the Vault itself refuses about a share, also before anybody is asked for a yes (host askable.ts). */
export function mayShare(ctx: VaultCtx, input: { resource: ResourceIn; subject: Json }) {
  ensure(ctx);
  const t = shareTarget(ctx, input.resource, "manage");
  if (t.kind === "vault_item") {
    if (NEVER_SHARED.has(str(t.row, "kind") as never)) refuse(ctx, "A subscription sign-in is never shared.");
    if (str(t.row, "scope") === "mine") refuse(ctx, "A Mine item is private. Move it to a Shared folder to share it.");
    if (isCompanyKey(str(t.row, "handle")) && obj(input.subject)["kind"] !== "person")
      refuse(ctx, "This key is for the server alone. Agents and automations never get it.");
  } else {
    if (str(t.row, "scope") === "mine") refuse(ctx, "A Mine folder is private. Make a Shared folder to share items.");
    if (!atLeast(levelOn(ctx, "vault_folder", str(t.row, "id")), "manage") && str(t.row, "owner") !== ctx.principal.id)
      return denied(ctx, "Sharing a folder needs manage access.");
  }
  return t;
}

export function mayUnshare(ctx: VaultCtx, input: { resource: ResourceIn }) {
  ensure(ctx);
  return shareTarget(ctx, input.resource, "manage");
}

export async function share(
  ctx: VaultCtx,
  input: { resource: ResourceIn; subject: Json; level: string; idempotencyKey: string; notify?: { message?: string } },
) {
  const key = keyOf(ctx, input);
  const t = mayShare(ctx, input);
  await ctx.call("access.share", {
    resource: { type: t.kind, id: str(t.row, "id") },
    subject: input.subject,
    level: input.level,
    idempotencyKey: key,
    ...(input.notify ? { notify: input.notify } : {}),
  });
  if (t.kind === "vault_item")
    record(ctx, str(t.row, "id"), "shared", {
      detail: `${String(obj(input.subject)["kind"])} ${String(obj(input.subject)["id"])} at ${input.level}`,
    });
  return { granted: true };
}

export async function unshare(ctx: VaultCtx, input: { resource: ResourceIn; subject: Json }) {
  const t = mayUnshare(ctx, input);
  const out = obj(
    await ctx.call("access.unshare", { resource: { type: t.kind, id: str(t.row, "id") }, subject: input.subject }),
  );
  const revoked = isInt(out["revoked"]) ? out["revoked"] : 0;
  if (t.kind === "vault_item" && revoked > 0)
    record(ctx, str(t.row, "id"), "unshared", {
      detail: `${String(obj(input.subject)["kind"])} ${String(obj(input.subject)["id"])}`,
    });
  return { revoked };
}

// ---- folders

function folderOut(ctx: VaultCtx, f: Row): Json {
  const items = rowsOf(ctx.db.all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, str(f, "id"))).filter((r) =>
    visible(ctx, r),
  ).length;
  const mine = str(f, "owner") === ctx.principal.id;
  const out: Json = {
    id: str(f, "id"),
    name: str(f, "name"),
    scope: str(f, "scope"),
    owner: str(f, "owner"),
    itemCount: items,
    whoCanExport: parseJson<unknown[]>(f["whoCanExport"], []),
    yourLevel: mine ? "manage" : (levelOn(ctx, "vault_folder", str(f, "id")) ?? "use"),
  };
  if (strOrNull(f, "parentId")) out["parentId"] = str(f, "parentId");
  return out;
}

export async function foldersList(ctx: VaultCtx, input: { scope?: string }) {
  ensure(ctx);
  if (input.scope !== undefined && input.scope !== "mine" && input.scope !== "shared")
    bad(ctx, "Scope is mine or shared.");
  const rows = rowsOf(ctx.db.all(`SELECT * FROM vault_folder`)).filter(
    (f) =>
      live(f) &&
      // the server's own folder for sealed values is shown to the server (it finds the folder to put values in), never to a person
      (isHostService(ctx.principal) || !isBackingFolder(ctx, f["id"])) &&
      (input.scope === undefined || str(f, "scope") === input.scope) &&
      (str(f, "scope") === "mine"
        ? str(f, "owner") === ctx.principal.id
        : str(f, "owner") === ctx.principal.id || levelOn(ctx, "vault_folder", str(f, "id")) !== null),
  );
  // the server looks the folder up to put sealed values in it: from then on it is the sealing code's folder, however it was made
  if (isHostService(ctx.principal))
    for (const f of rows)
      if (str(f, "name") === SEALED_FOLDER && str(f, "scope") === "shared" && !strOrNull(f, "parentId"))
        ctx.db.run(`INSERT OR IGNORE INTO vault_backing_folder ("folderId") VALUES (?)`, str(f, "id"));
  rows.sort(
    (a, b) =>
      str(a, "name").toLowerCase().localeCompare(str(b, "name").toLowerCase(), "en") ||
      str(a, "id").localeCompare(str(b, "id")),
  );
  return { folders: rows.map((f) => folderOut(ctx, f)) };
}

export async function foldersCreate(
  ctx: VaultCtx,
  input: { name: string; parentId?: string; scope: string; idempotencyKey: string },
) {
  ensure(ctx);
  keyOf(ctx, input);
  const name = nameOf(ctx, input.name);
  if (input.scope !== "mine" && input.scope !== "shared") bad(ctx, "Scope is mine or shared.");
  const owner = makerOwner(ctx);
  if (input.parentId !== undefined) {
    if (!isId("vfd", input.parentId)) bad(ctx, "Parent folder id is not valid.");
    const parent = liveFolder(ctx, input.parentId);
    if (str(parent, "scope") !== input.scope)
      refuse(ctx, "A folder lives in a folder of the same kind, Mine or Shared.");
    if (input.scope === "mine" && str(parent, "owner") !== owner)
      throw fail("validation.not_found", ctx.trace.traceId, { message: "That folder is not in this Vault." });
    if (
      input.scope === "shared" &&
      !atLeast(levelOn(ctx, "vault_folder", input.parentId), "edit") &&
      str(parent, "owner") !== ctx.principal.id
    )
      return denied(ctx, "Adding to this folder needs edit access.");
  }
  // an agent may make a Mine folder only for the person it is working for in this call, never for anyone else
  if (ctx.principal.kind === "agent" && input.scope === "mine" && owner === ctx.principal.id)
    return denied(ctx, "An agent can make a Mine folder only for the person it is working for.");
  const dup = rowsOf(ctx.db.all(`SELECT * FROM vault_folder`)).some(
    (f) =>
      live(f) &&
      str(f, "scope") === input.scope &&
      (input.scope === "shared" || str(f, "owner") === owner) &&
      (strOrNull(f, "parentId") ?? "") === (input.parentId ?? "") &&
      str(f, "name").toLowerCase() === name.toLowerCase(),
  );
  if (dup)
    throw fail("validation.duplicate", ctx.trace.traceId, {
      message: "There is already a folder with that name here.",
    });
  const id = newId("vfd", ctx.now());
  ctx.db.run(
    `INSERT INTO vault_folder ("id", "name", "parentId", "scope", "owner", "whoCanExport", "createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    input.parentId ?? null,
    input.scope,
    owner,
    "[]",
    ctx.now(),
  );
  // the server making its Sealed fields folder (a person's own folder of that name is a folder like any other)
  if (isHostService(ctx.principal) && input.scope === "shared" && !input.parentId && name === SEALED_FOLDER)
    ctx.db.run(`INSERT OR IGNORE INTO vault_backing_folder ("folderId") VALUES (?)`, id);
  ctx.emit("vault.folder_created", `vault_folder/${id}`, { folderId: id, scope: input.scope }, { vis: "participants" });
  return { folder: folderOut(ctx, liveFolder(ctx, id)) };
}

// ---- the service's own health

export async function serviceHealth(ctx: VaultCtx) {
  void ctx;
  const f = currentFiller();
  if (!f)
    return {
      state: "down" as const,
      detail: "The vault service has no key loaded. Values are safe while it is down; restart it in Console.",
    };
  const started = Date.now();
  try {
    const sealed = f.seal("vit_probe", [{ key: "probe", value: "ok", secret: false }]);
    if (f.open("vit_probe", sealed)[0]?.value !== "ok") throw new Error("probe");
  } catch {
    return { state: "degraded" as const, detail: "The vault service is up but its key does not round-trip." };
  }
  return { state: "healthy" as const, latencyMs: Date.now() - started };
}
