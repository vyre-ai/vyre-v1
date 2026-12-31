// AI providers (spec 2.17, 4.14; ARCH 7.8): the accounts the engine runs a turn on. A provider is an item the Vault holds (an API key or a local model address in a folder, or an ai_subscription sign-in that stays
// Mine) plus a row saying which provider, how it is connected, whose it is and whether the Space may use it. providers.list answers for the person the call acts for, which is how a Mine account of anyone else
// never reaches a turn. The values stay in the items; the engine asks for a handle and the filler fills it. providers.test asks the host to reach the provider (the module has no network of its own) and only
// ever sees the key for that one call.
// DECISION: a Shared provider is an API key or a local model; a subscription sign-in is Mine for ever (the kind cannot be shared). The Space may use a Mine provider only when its owner says so.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { inLine, newSigninNo } from "./signin-no.ts";
import { AI_ACCOUNTS, pickSpaceFolder, shareWithEveryone } from "../../../lib/space-folder.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { itemMove, MINE_CLOSED, itemDelete, itemPut, itemUpdate, maySealMine, openFields, resealOwn } from "./items.ts";
import {
  atLeast,
  bad,
  denied,
  ensure,
  first,
  isId,
  levelOn,
  newId,
  num,
  patchMeta,
  record,
  rowsOf,
  statements,
  str,
} from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";
import { hostOf } from "./use.ts";
import { SERVER_SIGNIN_FIELD } from "../../../lib/claude-signin.ts";
import { dropOtherSignin, holds, oneServerSignin, sameAccount, SIGNIN_KEYS, setSigninEnds, signInEnds } from "./signin-server.ts";
import { currentKeyPort } from "./crypto.ts";
import type { SigninPort } from "./use.ts";
import { readFileSync } from "node:fs";
import { addressProblem, builtinDefs, shownAddress } from "./provider-defs.ts";
import { eraseKey, usedByAnother } from "./erase-key.ts";
import { addressMoved, MOVED } from "./key-address.ts";
import { forget as forgetSpaceKey, mayManage as mayManageSpaceKey, spaceKeyModels, spaceKeyProviderId } from "./space-key.ts";
import { dropUses, isSpaceAccount, keepModels, keepsNothingOf, setKeepsNothing, setUses, spaceFields } from "./space-accounts.ts";
import type { CatalogEntry } from "./provider-defs.ts";
import { identityOfFields } from "../../../host/src/seams/signin-identity.ts";
import { decideRefresh, providerOfFiles } from "../../../host/src/seams/signin-refresh.ts";
import type { ReadBack } from "../../../host/src/seams/signin-refresh.ts";
import {
  aliasesOf,
  identityOf,
  learnIdentities,
  liveSignins,
  nameForNew,
  olderOf,
  setIdentity,
  shownName,
  tidySignins,
} from "./signins.ts";

export type { CatalogEntry } from "./provider-defs.ts";

/** The built-in providers this server knows, read from modules/vault/providers/*.json when the module loads (a bad file stops it there). A Space's custom endpoints are rows (customDefs). */
export const CATALOG: readonly CatalogEntry[] = builtinDefs();

function customDefs(ctx: VaultCtx): CatalogEntry[] {
  ensureProviders(ctx);
  return rowsOf(ctx.db.all(`SELECT * FROM vault_provider_def`))
    .filter(live)
    .map((r) => ({
      key: str(r, "key"),
      name: str(r, "name"),
      connections: [num(r, "keyless") === 1 ? "local_model" : "api_key"] as CatalogEntry["connections"],
      modelsSource: `${str(r, "base")}/models`,
      engine: "custom",
      base: str(r, "base"),
      ...(num(r, "keyless") === 1 ? { keyless: true } : {}),
      models: JSON.parse(str(r, "models")) as string[],
      custom: true,
    }));
}
/** The definition for a key: a built-in file, else a custom endpoint of this Space. */
export const entry = (ctx: VaultCtx, key: unknown): CatalogEntry | undefined =>
  CATALOG.find((c) => c.key === key) ?? customDefs(ctx).find((c) => c.key === key);

/** What the host does with a key to see whether the provider takes it (omitted: the module cannot say). */
/** `refused`: the vendor answered 401 or 403 to the key. Only that marks an account failing (providers.test); a network error, a timeout or a 5xx is "couldn't check". */
export interface ProviderProbe {
  (p: {
    providerKey: string;
    connection: string;
    caller: string;
    apiKey?: string;
    address?: string;
    engine?: string;
  }): Promise<{ ok: boolean; models: string[]; detail?: string; refused?: boolean }>;
}

const providersSql = readFileSync(new URL("../migrations/0003_providers.sql", import.meta.url), "utf8");
const defsSql = readFileSync(new URL("../migrations/0004_provider_defs.sql", import.meta.url), "utf8");
const identitySql = readFileSync(new URL("../migrations/0006_provider_identity.sql", import.meta.url), "utf8");
const endsSql = readFileSync(new URL("../migrations/0015_signin_ends.sql", import.meta.url), "utf8");
const ready = new WeakSet<object>();
export function ensureProviders(ctx: VaultCtx): void {
  ensure(ctx);
  if (ready.has(ctx.db)) return;
  // the sign-in files each item has held since its person last signed in (hashes): a reply that began from an older one may not write it back
  ctx.db.run(`CREATE TABLE IF NOT EXISTS vault_signin_line ("itemId" TEXT PRIMARY KEY, "hashes" TEXT NOT NULL)`);
  ctx.db.run(
    `CREATE TABLE IF NOT EXISTS vault_provider_unopenable ("providerId" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)`,
  );
  try {
    ctx.db.all(`SELECT "id" FROM vault_provider WHERE "id" = ?`, "probe");
  } catch {
    for (const s of statements(providersSql)) ctx.db.run(s);
  }
  try {
    ctx.db.all(`SELECT "key" FROM vault_provider_def WHERE "key" = ?`, "probe");
  } catch {
    for (const s of statements(defsSql)) ctx.db.run(s);
  }
  try {
    ctx.db.all(`SELECT "handle" FROM vault_provider_alias WHERE "handle" = ?`, "probe");
    ctx.db.all(`SELECT "providerId" FROM vault_provider_identity WHERE "providerId" = ?`, "probe");
  } catch {
    for (const s of statements(identitySql)) ctx.db.run(s);
  }
  for (const s of statements(endsSql)) ctx.db.run(s);
  ready.add(ctx.db);
}

const me = (ctx: VaultCtx): string => ctx.actingFor ?? ctx.principal.id;
const monthStart = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
export const live = (r: Row): boolean => r["deleted_at"] === null || r["deleted_at"] === undefined;

export function itemOf(ctx: VaultCtx, itemId: string): Row | null {
  const r = first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, itemId));
  return r && live(r) ? r : null;
}

function viaOf(connection: string, scope: string): string {
  if (connection === "local_model") return "Local model";
  return `${connection === "subscription" ? "Subscription" : "API key"}, ${scope === "mine" ? "yours" : "shared"}`;
}

/** A subscription account whose item holds neither a credentials nor a setup_token field has nothing to sign in with: it reads "needs sign in" whatever its saved state says, so Settings offers Sign in again. */
export function hasSignin(item: Row | null): boolean {
  if (!item) return true;
  let keys: unknown = [];
  try {
    keys = JSON.parse(String(item["fieldKeys"] ?? "[]"));
  } catch {
    keys = [];
  }
  return Array.isArray(keys) && ([...SIGNIN_KEYS, SERVER_SIGNIN_FIELD].some((k) => keys.includes(k)));
}

function rowOut(
  ctx: VaultCtx,
  p: Row,
  used?: { tokens: number; costCents: number },
  spaceKey = spaceKeyProviderId(ctx),
  older = olderOf(ctx, str(p, "owner")),
  using?: { agents: string[]; chats: string[] | null },
): Record<string, unknown> {
  const c = entry(ctx, str(p, "providerKey"));
  const item = itemOf(ctx, str(p, "itemId"));
  const address = first(ctx.db.all(`SELECT "address" FROM vault_provider_extra WHERE "providerId" = ?`, str(p, "id")));
  // a sign-in reads by its account ("Claude Code, ilian@...") or the name the person gave it, never by a counter; an older sign-in of the same provider names the row it shows under
  const sub = str(p, "connection") === "subscription";
  const who = sub ? identityOf(ctx, str(p, "id")) : undefined;
  const aliases = sub ? aliasesOf(ctx, str(p, "id")) : [];
  const under = older.get(str(p, "id"));
  return {
    ...(who?.label ? { identity: who.label } : {}),
    ...(sub
      ? {
          displayName: shownName(
            c?.name ?? str(p, "providerKey"),
            item ? str(item, "name") : "",
            who?.label || undefined,
          ),
        }
      : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(under ? { olderOf: under } : {}),
    id: str(p, "id"),
    providerKey: str(p, "providerKey"),
    name: c?.name ?? str(p, "providerKey"),
    ...(c?.logo ? { logo: c.logo } : {}),
    connection: str(p, "connection"),
    via: viaOf(str(p, "connection"), str(p, "scope")),
    scope: str(p, "scope"),
    itemId: str(p, "itemId"),
    ...(item && str(item, "name") ? { itemName: str(item, "name") } : {}),
    ...(item && str(item, "handle") ? { handle: str(item, "handle") } : {}),
    agentsUsing: using?.agents ?? [],
    chatsUsing: using ? using.chats : null,
    usage: { tokens: used?.tokens ?? 0, costCents: used?.costCents ?? 0, periodStart: monthStart(ctx.now()) },
    engine: c?.engine ?? str(p, "providerKey"),
    spaceMayUse: num(p, "spaceMayUse") === 1,
    state: sub && str(p, "state") === "ok" && !hasSignin(item) ? "needs_sign_in" : str(p, "state"),
    keepsNothing: keepsNothingOf(ctx, p),
    ...signInEnds(ctx, p),
    ...(address ? shownAddress(str(address, "address")) : {}),
    ...(c?.keyless || str(p, "connection") === "local_model" ? { keyless: true } : {}),
    ...(spaceKey !== null && spaceKey === str(p, "id") ? { spaceKey: true } : {}),
    ...(sub &&
    str(p, "state") === "needs_sign_in" &&
    first(ctx.db.all(`SELECT "providerId" FROM vault_provider_unopenable WHERE "providerId" = ?`, str(p, "id")))
      ? { unopenable: true }
      : {}),
  };
}

/** The provider the caller may see, or a not-found: a Mine provider is its owner's alone. */
function mayAct(ctx: VaultCtx, p: Row, need: "use" | "manage"): void {
  // the Space AI key is the Spaces, not its setters: having set it once counts for nothing after the role is gone
  if (spaceKeyProviderId(ctx) === str(p, "id")) {
    if (!mayManageSpaceKey(ctx)) denied(ctx, "Only an owner or admin changes the Space AI key.");
    return;
  }
  if (str(p, "scope") === "mine") {
    if (str(p, "owner") !== me(ctx))
      throw fail("validation.not_found", ctx.trace.traceId, { message: "That provider is not in this Vault." });
    return;
  }
  if (str(p, "owner") === me(ctx)) return;
  if (!atLeast(levelOn(ctx, "vault_item", str(p, "itemId")), need))
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That provider is not in this Vault." });
}

function providerById(ctx: VaultCtx, id: unknown): Row {
  if (!isId("prv", id)) return bad(ctx, "Provider id is not valid.");
  const p = first(ctx.db.all(`SELECT * FROM vault_provider WHERE id = ?`, id));
  if (!p || !live(p))
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That provider is not in this Vault." });
  return p;
}

// ---- reads

export async function catalog(ctx: VaultCtx, _input: Record<string, never>) {
  return {
    providers: [...CATALOG, ...customDefs(ctx)].map((c) => ({
      key: c.key,
      name: c.name,
      ...(c.logo ? { logo: c.logo } : {}),
      connections: c.connections,
      modelsSource: c.modelsSource,
      engine: c.engine,
      ...(c.custom ? { custom: true } : {}),
      ...(c.base ? { base: c.base } : {}),
    })),
  };
}

/** This month's tokens and cost on an account, from the turns the engine metered on its item (the person sees their own). Zero when the engine does not answer. */
async function usageThisMonth(ctx: VaultCtx, itemId: string): Promise<{ tokens: number; costCents: number }> {
  try {
    const r = (await ctx.call("engine.usage.query", { by: "agent", itemId, from: monthStart(ctx.now()) })) as {
      totals?: { tokensIn?: number; tokensOut?: number; costMicros?: number };
    } | null;
    return {
      tokens: (r?.totals?.tokensIn ?? 0) + (r?.totals?.tokensOut ?? 0),
      costCents: Math.round((r?.totals?.costMicros ?? 0) / 10_000),
    };
  } catch {
    return { tokens: 0, costCents: 0 };
  }
}

const CHAT_CAP = 20;
const THREAD_KINDS = ["chat", "channel", "thread", "ask", "run", "helper", "console"];
type AgentUse = { uses: string[]; runsOn: string[] };

function refsOf(ctx: VaultCtx, p: Row, older: Map<string, string>): string[] {
  const refs = new Set<string>([str(p, "itemId")]);
  const item = itemOf(ctx, str(p, "itemId"));
  if (item && str(item, "handle")) refs.add(str(item, "handle"));
  for (const h of aliasesOf(ctx, str(p, "id"))) refs.add(h);
  for (const q of rowsOf(ctx.db.all(`SELECT * FROM vault_provider`))) {
    if (older.get(str(q, "id")) !== str(p, "id")) continue;
    refs.add(str(q, "itemId"));
    const qm = first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, str(q, "itemId")));
    if (qm && str(qm, "handle")) refs.add(str(qm, "handle"));
  }
  return [...refs];
}

function agentUseOf(a: Record<string, unknown>): AgentUse {
  const uses: string[] = [];
  const runsOn: string[] = [];
  const key = a["accountKey"];
  if (a["accountPolicy"] === "key" && typeof key === "string") {
    uses.push(key);
    runsOn.push(key);
  }
  for (const k of ["workKey", "memoryKey"]) {
    const v = a[k];
    if (typeof v === "string") uses.push(v);
  }
  const fb = a["accountFallback"];
  if (Array.isArray(fb)) for (const x of fb) if (typeof x === "string") uses.push(x);
  return { uses, runsOn };
}

/** Which agents and chats the caller may see use each provider: bounded, and unknown (null) when the engine cannot tell. */
async function usageByProvider(
  ctx: VaultCtx,
  shown: Row[],
  older: Map<string, string>,
): Promise<Map<string, { agents: string[]; chats: string[] | null }>> {
  const refTo = new Map<string, string>();
  for (const p of shown) {
    const id = str(p, "id");
    for (const r of refsOf(ctx, p, older)) if (!refTo.has(r)) refTo.set(r, id);
  }
  const result = new Map<string, { agents: string[]; chats: string[] | null }>();
  for (const p of shown) result.set(str(p, "id"), { agents: [], chats: null });
  let agentRows: Array<Record<string, unknown>> | null = null;
  try {
    const r = (await ctx.call("agents.list", { limit: 500, teammates: "include" })) as {
      agents?: unknown;
      next?: string;
    } | null;
    if (r && Array.isArray(r.agents) && r.next === undefined && r.agents.length < 500)
      agentRows = r.agents as Array<Record<string, unknown>>;
  } catch {
    agentRows = null;
  }
  const agents = new Map<string, AgentUse>();
  if (agentRows) {
    for (const a of agentRows) {
      const id = a["agentId"];
      if (typeof id !== "string") continue;
      const use = agentUseOf(a);
      agents.set(id, use);
      for (const ref of use.uses) {
        const pid = refTo.get(ref);
        if (!pid) continue;
        const got = result.get(pid)!;
        if (!got.agents.includes(id)) got.agents.push(id);
      }
    }
  }
  let threads: Array<Record<string, unknown>> | null = null;
  try {
    const r = (await ctx.call("threads.list", {
      kind: THREAD_KINDS,
      limit: 500,
      order: "latest",
    })) as { threads?: unknown; next?: string } | null;
    if (r && Array.isArray(r.threads) && r.next === undefined && r.threads.length < 500)
      threads = r.threads as Array<Record<string, unknown>>;
  } catch {
    threads = null;
  }
  if (threads !== null) {
    for (const got of result.values()) got.chats = [];
    let seatsUnknown = false;
    for (const t of threads) {
      const tid = t["threadId"];
      if (typeof tid !== "string") continue;
      const seats = t["agents"];
      if (!Array.isArray(seats)) {
        seatsUnknown = true;
        continue;
      }
      const hits = new Set<string>();
      for (const raw of seats) {
        if (!raw || typeof raw !== "object") continue;
        const seat = raw as Record<string, unknown>;
        const aref = seat["accountRef"];
        const aid = seat["agentId"];
        if (typeof aref === "string" && aref !== "") {
          const pid = refTo.get(aref);
          if (pid) hits.add(pid);
        } else if (typeof aid === "string") {
          const use = agents.get(aid);
          if (!use) seatsUnknown = true;
          else for (const ref of use.runsOn) {
            const pid = refTo.get(ref);
            if (pid) hits.add(pid);
          }
        }
      }
      for (const pid of hits) {
        const got = result.get(pid)!;
        const chats = got.chats;
        if (chats && !chats.includes(tid) && chats.length < CHAT_CAP) chats.push(tid);
      }
    }
    if (seatsUnknown) for (const got of result.values()) got.chats = null;
  }
  return result;
}

export async function list(ctx: VaultCtx, _input: Record<string, never>) {
  ensureProviders(ctx);
  const out: Record<string, unknown>[] = [];
  // the Space AI key is every member's to run on, though its item is Restricted: listed for all (a handle and a name, never a value)
  const spaceKey = spaceKeyProviderId(ctx);
  // the person's own Codex and Grok sign-ins saved before accounts were named learn theirs here, while their key is open (a Claude setup token names nobody)
  try {
    await learnIdentities(ctx, me(ctx));
  } catch {
    /* the list still answers */
  }
  const older = olderOf(ctx, me(ctx));
  const shown = rowsOf(ctx.db.all(`SELECT * FROM vault_provider`))
    .filter(live)
    .filter((p) => {
      if (!itemOf(ctx, str(p, "itemId"))) return false;
      if (str(p, "scope") === "mine") return str(p, "owner") === me(ctx);
      // a Space AI account (uses set by an owner or admin) is every member's to reach through its uses, like the Space AI key: listed for all (a handle and a name, never a value)
      return (
        str(p, "owner") === me(ctx) ||
        str(p, "id") === spaceKey ||
        isSpaceAccount(ctx, str(p, "id")) ||
        atLeast(levelOn(ctx, "vault_item", str(p, "itemId")), "use")
      );
    })
    .sort((a, b) => num(a, "createdAt") - num(b, "createdAt") || str(a, "id").localeCompare(str(b, "id")));
  // the engine asks for this list on every turn to pick an account: it does not need who uses what, so skip the scan there
  const using = ctx.callerModule === "engine" ? new Map<string, { agents: string[]; chats: string[] | null }>() : await usageByProvider(ctx, shown, older);
  for (const p of shown) {
    const used = await usageThisMonth(ctx, str(p, "itemId"));
    out.push({
      ...rowOut(ctx, p, used, spaceKey, older, using.get(str(p, "id"))),
      ...(await spaceFields(ctx, p, used.costCents, str(p, "id") === spaceKey ? spaceKeyModels(ctx) : undefined)),
    });
  }
  return { providers: out };
}

/** Who runs on their own AI sign-ins: a count per person of the Mine providers they keep, never a name of an account or a value. An admin reads it to say "4 people do today". */
export async function ownPeople(ctx: VaultCtx, _input: Record<string, never>) {
  ensureProviders(ctx);
  const by = new Map<string, number>();
  for (const p of rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).filter(live)) {
    if (str(p, "scope") !== "mine" || !itemOf(ctx, str(p, "itemId"))) continue;
    by.set(str(p, "owner"), (by.get(str(p, "owner")) ?? 0) + 1);
  }
  return {
    people: [...by]
      .map(([personId, accounts]) => ({ personId, accounts }))
      .sort((a, b) => b.accounts - a.accounts || a.personId.localeCompare(b.personId)),
  };
}

// ---- add and remove

async function mineFolder(ctx: VaultCtx): Promise<string> {
  const have = rowsOf(ctx.db.all(`SELECT * FROM vault_folder`)).find(
    (f) =>
      live(f) &&
      str(f, "scope") === "mine" &&
      str(f, "owner") === ctx.principal.id &&
      str(f, "name") === "AI providers",
  );
  if (have) return str(have, "id");
  // The folder is announced like any other (vault.folder_created): the access module registers a folder from that event, and a folder that was never registered answers "not found" to its own owner
  // when an item is put into it (the Add to the Vault sheet offers it as Mine).
  const id = newId("vfd", ctx.now());
  ctx.db.run(
    `INSERT INTO vault_folder ("id", "name", "parentId", "scope", "owner", "whoCanExport", "createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    "AI providers",
    null,
    "mine",
    ctx.principal.id,
    "[]",
    ctx.now(),
  );
  ctx.emit("vault.folder_created", `vault_folder/${id}`, { folderId: id, scope: "mine" }, { vis: "participants" });
  return id;
}

/** A name no live item of the folder has (a shared folder holds several people's keys for one provider): "OpenRouter", else "OpenRouter 2", and so on. */
function freeName(ctx: VaultCtx, folderId: string, want: string): string {
  const taken = new Set(
    rowsOf(ctx.db.all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, folderId))
      .filter((r) => live(r))
      .map((r) => str(r, "name").toLowerCase()),
  );
  if (!taken.has(want.toLowerCase())) return want;
  for (let i = 2; ; i++) if (!taken.has(`${want} ${i}`.toLowerCase())) return `${want} ${i}`;
}

/** The shared folder a Space-wide key goes in when none was chosen: pickSpaceFolder's rule over the shared folders this person can add to; "AI accounts" is made on first use and shared with
 * Everyone at Use (a Personal Space has nobody to share with, so there it is just made). */
export async function spaceFolder(ctx: VaultCtx, idem: string): Promise<string> {
  const shared = rowsOf(ctx.db.all(`SELECT * FROM vault_folder`)).filter(
    (f) => live(f) && str(f, "scope") === "shared",
  );
  const pick = pickSpaceFolder(
    shared.map((f) => ({
      id: str(f, "id"),
      name: str(f, "name"),
      canAdd: str(f, "owner") === me(ctx) || atLeast(levelOn(ctx, "vault_folder", str(f, "id")), "edit"),
    })),
  );
  // your own empty "AI accounts" may be left from a try whose sharing was refused: it is shared again, or refused again, never used as if everyone could open it. One that holds keys keeps the sharing it has.
  const left =
    pick.id !== undefined &&
    pick.name.toLowerCase() === AI_ACCOUNTS.toLowerCase() &&
    shared.some((f) => str(f, "id") === pick.id && str(f, "owner") === me(ctx)) &&
    !rowsOf(ctx.db.all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, pick.id)).some((r) => live(r));
  if (pick.id && !left) return pick.id;
  const id = pick.id ?? String(
    (
      (await ctx.call("vault.folders.create", {
        name: AI_ACCOUNTS,
        scope: "shared",
        idempotencyKey: `${idem}:ai-folder`,
      })) as { folder: { id: string } }
    ).folder.id,
  );
  // shared with Everyone at Use; a refusal is said (lib/space-folder.ts), except in a Personal Space, where there is nobody to share with
  await shareWithEveryone((cap, input) => ctx.call(cap, input), id, idem);
  return id;
}

export const OWN_TOKEN = "A Claude setup token is your own account, so it cannot be a key for everyone. Add it as your own, or paste an API key.";
export const isSetupToken = (pasted: string): boolean => /^sk-ant-oat/.test(pasted.trim());

/** waiting: a sign-in that is not finished yet, which a pasted setup token passes through */
type Made = { provider: ReturnType<typeof rowOut> };
type Added = Made | { waiting: boolean };

export async function add(
  ctx: VaultCtx,
  input: {
    providerKey: string;
    connection: string;
    scope: string;
    apiKey?: string;
    address?: string;
    folderId?: string;
    idempotencyKey: string;
  },
): Promise<Added> {
  ensureProviders(ctx);
  const c = entry(ctx, input.providerKey);
  if (!c) return bad(ctx, "That provider is not known.");
  if (input.connection !== "api_key" && input.connection !== "local_model")
    return bad(ctx, "Add a key or a local model here; a subscription is connected with Sign in.");
  if (!c.connections.includes(input.connection)) return bad(ctx, `${c.name} does not connect that way.`);
  if (input.scope !== "mine" && input.scope !== "shared") return bad(ctx, "A provider is Mine or Shared.");
  if (input.connection === "api_key" && (typeof input.apiKey !== "string" || input.apiKey.trim() === ""))
    return bad(ctx, "Paste the key.");
  // a Claude setup token pasted where a key goes is the person's own Claude account: it is signed in, never kept as an API key
  if (c.key === "anthropic" && input.connection === "api_key" && isSetupToken(input.apiKey!)) {
    if (input.scope !== "mine") return bad(ctx, OWN_TOKEN);
    const flow = await subscriptionStart(ctx, { providerKey: "claude-code", idempotencyKey: input.idempotencyKey });
    // a terminal breaks a long token over two lines, and a paste brings the break along
    return subscriptionComplete(ctx, { flowId: flow.flowId, code: input.apiKey!.replace(/\s+/g, "") });
  }
  // a custom endpoint carries its own address; a local model is told one
  const address = c.custom ? c.base : input.address;
  if (input.connection === "local_model" && (typeof address !== "string" || !/^https?:\/\//.test(address)))
    return bad(ctx, "A local model needs its address, like http://localhost:11434.");
  if (address !== undefined) {
    const why = addressProblem(address, input.connection === "api_key") ?? (await refusedByHost(ctx, address));
    if (why) return bad(ctx, why);
  }
  // A key is checked with the provider before anything is written or called connected: a refused key is said so in the provider's own words and nothing is saved; a provider that cannot be reached
  // says the key could not be checked, and nothing is saved either (rc.22 client walk: a made-up key was "connected" and "Working" until a later check flipped it to Failed). No host probe at all (a module
  // run on its own) leaves the old behaviour.
  if (input.connection === "api_key") await checkKey(ctx, c, input.apiKey!.trim());
  // shared with the Space and no folder chosen: the Space's one shared folder, else "AI accounts" made now and shared with Everyone (lib/space-folder.ts)
  const folderId =
    input.folderId ?? (input.scope === "shared" ? await spaceFolder(ctx, input.idempotencyKey) : await mineFolder(ctx));
  const n = rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).filter(
    (p) => live(p) && entry(ctx, str(p, "providerKey"))?.name === c.name && str(p, "owner") === me(ctx),
  ).length;
  const made = await itemPut(ctx, {
    folderId,
    name: freeName(ctx, folderId, n === 0 ? c.name : `${c.name} ${n + 1}`),
    kind: input.connection === "api_key" ? "api_key" : "other",
    fields: [
      ...(input.apiKey ? [{ key: "api_key", value: input.apiKey.trim(), secret: true }] : []),
      ...(address ? [{ key: "address", value: address.trim(), secret: false }] : []),
    ],
    idempotencyKey: `${input.idempotencyKey}:item`,
  } as Parameters<typeof itemPut>[1]);
  const itemId = str((made as unknown as { item: Row }).item, "id");
  const id = newId("prv", ctx.now());
  ctx.db.run(
    `INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    c.key,
    input.connection,
    input.scope,
    me(ctx),
    itemId,
    input.scope === "shared" ? 1 : 0,
    "ok",
    ctx.now(),
    null,
  );
  if (address)
    ctx.db.run(`INSERT INTO vault_provider_extra ("providerId", "address") VALUES (?, ?)`, id, address.trim());
  ctx.emit(
    "provider.added",
    `entity/${id}`,
    { providerId: id, providerKey: c.key, connection: input.connection, scope: input.scope },
    { vis: "participants" },
  );
  return { provider: rowOut(ctx, providerById(ctx, id)) };
}

/** Asks the provider whether it accepts this key (the host reaches it; the module has no network). Throws provider.auth_failed with the provider's reason, or provider.unavailable when it could not be asked. */
async function checkKey(ctx: VaultCtx, c: CatalogEntry, apiKey: string): Promise<void> {
  const run = hostOf()?.probe;
  if (!run) return;
  let r: { ok: boolean; models: string[]; detail?: string; refused?: boolean };
  try {
    r = await run({
      providerKey: c.key,
      connection: "api_key",
      caller: me(ctx),
      apiKey,
      ...(c.custom && c.base ? { address: c.base } : {}),
      engine: c.engine,
    });
  } catch {
    r = { ok: false, models: [], detail: "The provider could not be reached." };
  }
  if (r.ok) return;
  const said = (r.detail ?? "")
    .replace(/sk-[A-Za-z0-9_-]+/g, "[key]")
    .replace(/\s+/g, " ")
    .trim();
  if (
    r.refused === true ||
    (/accept|invalid|unauthori[sz]ed|incorrect|key/i.test(said) && !/reach|answer|time/i.test(said))
  ) {
    throw fail("provider.auth_failed", ctx.trace.traceId, {
      message: `${c.name} did not accept that key.${said && said.length <= 140 && !/^the provider did not accept this key\.?$/i.test(said) ? ` It said: ${said.replace(/\.$/, "")}.` : ""} Check the key and try again.`,
    });
  }
  throw fail("provider.unavailable", ctx.trace.traceId, {
    message: `Vyre could not reach ${c.name} to check the key, so it was not saved. Check this server's internet connection and try again.`,
  });
}

/** The host's network guard says no (link-local always; loopback and private unless this is the caller's own computer). No host, no DNS: the syntax check stands. */
async function refusedByHost(ctx: VaultCtx, address: string): Promise<string | null> {
  const refuse = hostOf()?.refuse;
  return refuse ? refuse({ address, caller: me(ctx) }) : null;
}

export async function remove(ctx: VaultCtx, input: { providerId: string }) {
  ensureProviders(ctx);
  const p = providerById(ctx, input.providerId);
  mayAct(ctx, p, "manage");
  const onServer = holds(ctx, str(p, "itemId"), SERVER_SIGNIN_FIELD);
  const itemId = str(p, "itemId");
  if (itemOf(ctx, itemId) && !usedByAnother(ctx, itemId, str(p, "id"))) await itemDelete(ctx, { itemId });
  if (onServer) await hostOf()?.signin?.signOut?.(str(p, "owner"));
  eraseKey(ctx, itemId, str(p, "id"));
  ctx.db.run(`UPDATE vault_provider SET "deleted_at" = ? WHERE "id" = ?`, ctx.now(), str(p, "id"));
  forgetSpaceKey(ctx, str(p, "id"));
  ctx.emit("provider.removed", `entity/${str(p, "id")}`, { providerId: str(p, "id") }, { vis: "participants" });
  return { ok: true };
}

/** providers.uses.set (owner ruling 9): what a shared provider may pay for in this Space, and its monthly cap. The capability is gated on policy.manage (owners and admins). */
export async function usesSet(ctx: VaultCtx, input: { providerId: string; uses: unknown; capCents?: number | null }) {
  ensureProviders(ctx);
  const p = providerById(ctx, input.providerId);
  setUses(ctx, p, input);
  // the models it serves, so a turn can tell whether it fits (a provider that does not answer leaves the list as it was)
  if (hostOf()?.probe) {
    try {
      await test(ctx, { providerId: str(p, "id") });
    } catch {
      /* listed again on the next test */
    }
  }
  const used = await usageThisMonth(ctx, str(p, "itemId"));
  return {
    provider: { ...rowOut(ctx, providerById(ctx, str(p, "id")), used), ...(await spaceFields(ctx, p, used.costCents)) },
  };
}

/** providers.set_keeps_nothing: an owner or admin says whether a shared account keeps nothing of what it is sent. The capability is gated on policy.manage. */
export async function setKeepsNothingFor(ctx: VaultCtx, input: { providerId: string; keepsNothing: boolean }) {
  ensureProviders(ctx);
  const p = providerById(ctx, input.providerId);
  setKeepsNothing(ctx, p, input.keepsNothing);
  const used = await usageThisMonth(ctx, str(p, "itemId"));
  return {
    provider: { ...rowOut(ctx, providerById(ctx, str(p, "id")), used), ...(await spaceFields(ctx, p, used.costCents)) },
  };
}

/** Move an API key between its owner's Mine and the Space's shared AI keys. The item keeps its id and handle, so what points at the account still finds it. */
async function offerKey(ctx: VaultCtx, p: Row, everyone: boolean): Promise<void> {
  const from = everyone ? "mine" : "shared";
  // the Space AI key is shared by what it is, and only the person whose key it is can take it back into their Mine
  if (str(p, "scope") !== from || str(p, "owner") !== me(ctx) || spaceKeyProviderId(ctx) === str(p, "id")) return;
  // a Personal Space has nobody else: there the switch is only about the person's own goals and Automations
  const space = everyone ? ((await ctx.call("spaces.get", {})) as { space?: { kind?: string } }).space : undefined;
  if (space?.kind === "personal") return;
  const itemId = str(p, "itemId");
  const folderId = everyone ? await spaceFolder(ctx, `space-use:${str(p, "id")}`) : await mineFolder(ctx);
  const item = itemOf(ctx, itemId);
  if (!item) return;
  const name = freeName(ctx, folderId, str(item, "name"));
  if (name !== str(item, "name")) await itemUpdate(ctx, { itemId, name });
  await itemMove(ctx, { itemId, folderId });
  ctx.db.run(`UPDATE vault_provider SET "scope" = ? WHERE "id" = ?`, everyone ? "shared" : "mine", str(p, "id"));
  if (!everyone) dropUses(ctx, str(p, "id"));
}

export async function setSpaceUse(ctx: VaultCtx, input: { providerId: string; allow: boolean }) {
  ensureProviders(ctx);
  if (typeof input.allow !== "boolean") bad(ctx, "Allow is yes or no.");
  const p = providerById(ctx, input.providerId);
  mayAct(ctx, p, "manage");
  if (str(p, "owner") !== me(ctx) && !atLeast(levelOn(ctx, "vault_item", str(p, "itemId")), "manage"))
    denied(ctx, "Only the owner of a provider says whether the Space may use it.");
  // an API key switched on is everyone's to run on, in chats too: it moves to where the Space keeps its shared AI keys, since a Mine item opens only for its owner. Off moves it back.
  // A plan sign-in never moves: its switch only says whether the Space's own work may run on it.
  if (str(p, "connection") === "api_key") await offerKey(ctx, p, input.allow);
  ctx.db.run(`UPDATE vault_provider SET "spaceMayUse" = ? WHERE "id" = ?`, input.allow ? 1 : 0, str(p, "id"));
  ctx.emit(
    "provider.updated",
    `entity/${str(p, "id")}`,
    { providerId: str(p, "id"), spaceMayUse: input.allow },
    { vis: "participants" },
  );
  return { provider: rowOut(ctx, providerById(ctx, str(p, "id"))) };
}

// ---- subscription sign-in

/** Which sign-ins are on the computer this Space runs on: yes or no for Claude Code and for Codex. Any signed-in person of the Space may ask; an agent may not. Both no in a Space that is not a Personal Space on its own computer. `grokSignIn: false` only where Grok’s command line is missing. */
export async function localSignins(ctx: VaultCtx, _input: Record<string, never>) {
  if (ctx.principal.kind === "agent") return bad(ctx, "Signing in is something a person does.");
  const signin = hostOf()?.signin;
  const found = signin?.localPresent?.() ?? { claudeCode: false, codex: false };
  return signin?.grokMissing?.() ? { ...found, grokSignIn: false } : found;
}

export async function subscriptionStart(
  ctx: VaultCtx,
  input: { providerKey: string; idempotencyKey: string; local?: boolean },
) {
  ensureProviders(ctx);
  const c = entry(ctx, input.providerKey);
  if (!c || !c.connections.includes("subscription"))
    return bad(ctx, "That provider does not sign in with a subscription.");
  // a sign-in is a person's own act: it ends with a credential in their own Mine folder
  if (ctx.principal.kind === "agent")
    return bad(ctx, "Signing in is something a person does. Ask them to press Sign in.");
  const id = newId("sub", ctx.now());
  const port = hostOf()?.signin;
  if (port?.has(c.key)) {
    let started: Awaited<ReturnType<SigninPort["start"]>>;
    try {
      started = await port.start({
        id,
        provider: c.key,
        person: me(ctx),
        ...(input.local === true ? { local: true } : {}),
      });
    } catch (e) {
      return bad(ctx, e instanceof Error ? e.message : "The sign-in could not start. Try again.");
    }
    ctx.db.run(
      `INSERT INTO vault_provider_flow ("id", "person", "providerKey", "startedAt", "doneAt") VALUES (?, ?, ?, ?, ?)`,
      id,
      me(ctx),
      c.key,
      ctx.now(),
      null,
    );
    // the sign-in on this computer (owner decision D2): read already, so finishing it saves it; there is no link to open
    if (input.local === true)
      return { flowId: id, needsCode: false, instruction: `Using the ${c.name} sign-in on this computer.` };
    return {
      flowId: id,
      url: started.url,
      ...(started.userCode ? { userCode: started.userCode } : {}),
      needsCode: started.needsCode,
      instruction: started.needsCode
        ? `Open the sign-in, approve it, then paste the code ${c.name} shows.`
        : `Open the sign-in and enter the code ${started.userCode ?? ""}. This page finishes by itself.`.replace(
            "  ",
            " ",
          ),
    };
  }
  if (input.local === true)
    return bad(ctx, "The sign-in on this computer can be used in your Personal Space only. Sign in instead.");
  ctx.db.run(
    `INSERT INTO vault_provider_flow ("id", "person", "providerKey", "startedAt", "doneAt") VALUES (?, ?, ?, ?, ?)`,
    id,
    me(ctx),
    c.key,
    ctx.now(),
    null,
  );
  return {
    flowId: id,
    needsCode: false,
    instruction: c.instruction ?? `Sign in to ${c.name} on your computer, then come back here.`,
  };
}

/** Sends still being checked, by sign-in: a double press waits for the first one. */
const keySends = new Map<string, { digest: string; send: Promise<Added> }>();

function keyFromCodeBox(ctx: VaultCtx, f: Row, apiKey: string): Promise<Added> {
  const flowId = str(f, "id");
  const digest = sha256Hex(apiKey);
  const taken = () => bad(ctx, "This sign-in already saved a key. Start again to add another one.");
  const sent = keySends.get(flowId);
  if (sent) return sent.digest === digest ? sent.send : taken();
  // finished some other way, or before a restart: nothing says this is the same key, so it is not reported as saved
  if (f["doneAt"] !== null) return taken();
  const send = add(ctx, { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey, idempotencyKey: `${flowId}:key` })
    .then((made) => {
      ctx.db.run(`UPDATE vault_provider_flow SET "doneAt" = ? WHERE "id" = ?`, ctx.now(), flowId);
      hostOf()?.signin?.cancel(flowId);
      return made;
    })
    .catch((error: unknown) => {
      keySends.delete(flowId); // a refused key can be tried again
      throw error;
    });
  keySends.set(flowId, { digest, send });
  return send;
}

export async function subscriptionComplete(ctx: VaultCtx, input: { flowId: string; code?: string }) {
  ensureProviders(ctx);
  if (!isId("sub", input.flowId)) bad(ctx, "Flow id is not valid.");
  const f = first(ctx.db.all(`SELECT * FROM vault_provider_flow WHERE id = ?`, input.flowId));
  if (!f || str(f, "person") !== me(ctx))
    throw fail("validation.not_found", ctx.trace.traceId, { message: "That sign-in was not started by you." });
  if (ctx.principal.kind === "agent") return bad(ctx, "Signing in is something a person does.");
  const providerKey = str(f, "providerKey");
  // and the other way round: an API key pasted where Claude's sign-in code goes is added as a key
  const apiKey = input.code?.trim() ?? "";
  if (providerKey === "claude-code" && apiKey.startsWith("sk-ant-api")) return keyFromCodeBox(ctx, f, apiKey);
  if (f["doneAt"] !== null) {
    // Done pressed again: the account this sign-in saved or refreshed (the one touched last)
    const again = liveSignins(ctx, me(ctx), providerKey).sort(
      (a, b) => num(itemOf(ctx, str(b, "itemId")), "updatedAt") - num(itemOf(ctx, str(a, "itemId")), "updatedAt"),
    )[0];
    if (again) return { provider: rowOut(ctx, again) };
  }
  const port = hostOf()?.signin;
  const linked = new Set(rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).map((p) => str(p, "itemId")));
  /** The person's own sign-in saved since this flow began and not yet linked as a provider (their client saved it). */
  const saved = (): Row | undefined =>
    rowsOf(ctx.db.all(`SELECT * FROM vault_meta`))
      .filter(
        (r) =>
          live(r) && str(r, "kind") === "ai_subscription" && str(r, "owner") === me(ctx) && !linked.has(str(r, "id")),
      )
      .filter(
        (r) =>
          num(first(ctx.db.all(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, str(r, "id"))), "createdAt") >=
          num(f, "startedAt"),
      )
      .sort((a, b) => num(b, "updatedAt") - num(a, "updatedAt"))[0];
  const pasted = typeof input.code === "string" && input.code.trim() !== "";
  // no code, and the sign-in is already saved in Mine by the person's client: the flow is not needed, link what they saved
  if (port?.active(input.flowId) && !pasted && saved()) port.cancel(input.flowId);
  if (port?.active(input.flowId)) {
    // the credential is sealed with the person's own key: a locked key is asked for before the provider is, so a pasted code is not spent on a save that cannot happen
    if (!(await maySealMine(me(ctx))))
      throw fail("auth.unauthenticated", ctx.trace.traceId, {
        message: MINE_CLOSED,
        details: { reason: "vault_locked" },
      });
    const step = await port.step({
      id: input.flowId,
      person: me(ctx),
      ...(pasted ? { code: input.code as string } : {}),
    });
    if (step.state === "waiting") return { waiting: true };
    // `again`: the host kept the sign-in, so the screen keeps it too and the same code can be sent once more
    if (step.state === "failed")
      throw fail(step.again ? "provider.network" : "provider.auth_failed", ctx.trace.traceId, { message: step.message });
    const who = step.identity ?? identityOfFields(providerKey, step.fields);
    const kept = await keepSignin(ctx, providerKey, who, step.fields, input.flowId);
    setSigninEnds(ctx, kept, step.ends);
    ctx.db.run(`UPDATE vault_provider_flow SET "doneAt" = ? WHERE "id" = ?`, ctx.now(), input.flowId);
    // saved: the host may let go of it (until now a retry is answered from the finished flow, never by asking the provider again)
    port.cancel(input.flowId);
    return { provider: rowOut(ctx, providerById(ctx, kept)) };
  }
  const item = saved();
  if (!item)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "The sign-in has not finished yet. Complete it, then press Finish again.",
    });
  const id = newId("prv", ctx.now());
  ctx.db.run(
    `INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    providerKey,
    "subscription",
    "mine",
    me(ctx),
    str(item, "id"),
    0,
    "ok",
    ctx.now(),
    null,
  );
  ctx.db.run(`UPDATE vault_provider_flow SET "doneAt" = ? WHERE "id" = ?`, ctx.now(), input.flowId);
  ctx.emit(
    "provider.added",
    `entity/${id}`,
    { providerId: id, providerKey, connection: "subscription", scope: "mine" },
    { vis: "participants" },
  );
  // what the client saved names its account when its files do; a second save of that account folds into the row it already had
  try {
    await learnIdentities(ctx, me(ctx));
  } catch {
    /* looked for again on the next list */
  }
  tidySignins(ctx, me(ctx));
  return { provider: rowOut(ctx, providerById(ctx, aliasedTo(ctx, id))) };
}

function writeLine(ctx: VaultCtx, itemId: string, hashes: string[]): void {
  ctx.db.run(`DELETE FROM vault_signin_line WHERE "itemId" = ?`, itemId);
  ctx.db.run(`INSERT INTO vault_signin_line ("itemId", "hashes") VALUES (?, ?)`, itemId, JSON.stringify(hashes));
}
function lineOf(ctx: VaultCtx, itemId: string): string[] | null {
  const r = first(ctx.db.all(`SELECT "hashes" FROM vault_signin_line WHERE "itemId" = ?`, itemId));
  if (!r) return null;
  try {
    return JSON.parse(str(r, "hashes")) as string[];
  } catch {
    return [];
  }
}
/** The person just signed in: only replies that begin from these files (or from a renewal of them) may write the sign-in back. */
function startLine(ctx: VaultCtx, itemId: string, fields: unknown[]): void {
  const files = (fields as { key: string; value: string }[]).find((f) => f.key === "credentials")?.value;
  writeLine(ctx, itemId, files === undefined ? [] : [sha256Hex(files)]);
  newSigninNo(ctx.db, itemId);
}

/**
 * Save a finished sign-in as the person's account and answer its provider id. Signing in again to an account the person already has refreshes THAT item in place: the same provider, handle and name,
 * so nothing set up on it (a chat's account, an agent's key, a fallback, the Space's use) is left pointing at a dead copy. A sign-in that names an account matches only a row of that account; one that
 * names nobody refreshes the row that names nobody either (the newest that works). Anything else is a new row, named by its account.
 */
async function keepSignin(
  ctx: VaultCtx,
  providerKey: string,
  who: { id: string; label?: string } | null,
  fields: unknown[],
  flowId: string,
): Promise<string> {
  // rows saved before accounts were named learn theirs first (Codex, Grok) and copies of one account are folded, so a sign-in of the same account finds the one row that keeps it
  try {
    await learnIdentities(ctx, me(ctx));
  } catch {
    /* matched on what is known */
  }
  tidySignins(ctx, me(ctx));
  const mine = liveSignins(ctx, me(ctx), providerKey);
  const nameless = mine.filter((p) => (identityOf(ctx, str(p, "id"))?.id ?? "") === "");
  // the nameless row a person sees (the others are listed under it): the one a nameless sign-in refreshes
  const older = olderOf(ctx, me(ctx));
  const onServer = (fields as { key: string }[]).some((f) => f.key === SERVER_SIGNIN_FIELD);
  const unnamed = nameless.find((p) => !older.has(str(p, "id"))) ?? nameless[nameless.length - 1];
  // a server sign-in adds to a row and takes nothing from it, so a row that names nobody may take it
  const same = who ? (mine.find((p) => sameAccount(ctx, p, who, onServer)) ?? (onServer ? unnamed : undefined)) : unnamed;
  if (same) {
    // an item no key can open (saved under an older key) is REPLACED by this sign-in: the same item, handle, name and history, under the current key
    // in the same line as a renewal's save, so an old reply that ends now can not write over what is being signed in
    await inLine(str(same, "itemId"), async () => {
      await itemUpdate(ctx, { itemId: str(same, "itemId"), fieldsSet: fields, replaceUnopenable: true });
      try {
        await dropOtherSignin(ctx, me(ctx), str(same, "itemId"), fields);
      } finally {
        // the files are already the new ones: they get their own line and number even when the old pasted token could not be removed
        startLine(ctx, str(same, "itemId"), fields);
      }
    });
    ctx.db.run(`DELETE FROM vault_provider_unopenable WHERE "providerId" = ?`, str(same, "id"));
    if (who) setIdentity(ctx, str(same, "id"), who);
    if (str(same, "state") !== "ok") {
      ctx.db.run(`UPDATE vault_provider SET "state" = ? WHERE "id" = ?`, "ok", str(same, "id"));
      ctx.emit(
        "provider.updated",
        `entity/${str(same, "id")}`,
        { providerId: str(same, "id"), state: "ok" },
        { vis: "participants" },
      );
    }
    if (onServer) await oneServerSignin(ctx, me(ctx), providerKey, str(same, "id"));
    return str(same, "id");
  }
  // the credential goes straight into the person's own Mine folder; it is not returned to anyone
  const c = entry(ctx, providerKey)!;
  const folderId = await mineFolder(ctx);
  // the handle comes from the provider's name alone (an email is never in a handle, which agents and logs carry); the item is then named by its account
  const made = await itemPut(ctx, {
    folderId,
    name: nameForNew(ctx, folderId, c.name),
    kind: "ai_subscription",
    fields,
    idempotencyKey: `${flowId}:item`,
  } as Parameters<typeof itemPut>[1]);
  const itemId = str((made as unknown as { item: Row }).item, "id");
  startLine(ctx, itemId, fields);
  if (who?.label) await itemUpdate(ctx, { itemId, name: nameForNew(ctx, folderId, c.name, who.label) });
  const id = newId("prv", ctx.now());
  ctx.db.run(
    `INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    providerKey,
    "subscription",
    "mine",
    me(ctx),
    itemId,
    0,
    "ok",
    ctx.now(),
    null,
  );
  setIdentity(ctx, id, who);
  ctx.emit(
    "provider.added",
    `entity/${id}`,
    { providerId: id, providerKey, connection: "subscription", scope: "mine" },
    { vis: "participants" },
  );
  if (onServer) await oneServerSignin(ctx, me(ctx), providerKey, id);
  return id;
}

/** The row a provider id now lives on: itself, or the row it was folded into (the one holding its item now, else the one its handle leads to). */
function aliasedTo(ctx: VaultCtx, providerId: string): string {
  const p = first(ctx.db.all(`SELECT * FROM vault_provider WHERE id = ?`, providerId));
  if (!p || live(p)) return providerId;
  const holder = rowsOf(ctx.db.all(`SELECT * FROM vault_provider WHERE "itemId" = ?`, str(p, "itemId"))).find(live);
  if (holder) return str(holder, "id");
  const handle = str(
    first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, str(p, "itemId"))),
    "handle",
  ).toLowerCase();
  const hit = rowsOf(ctx.db.all(`SELECT * FROM vault_provider_alias`)).find(
    (r) => str(r, "handle").toLowerCase() === handle,
  );
  return hit ? str(hit, "providerId") : providerId;
}

/** Fold the sign-ins of one account that were saved twice into one row (a module hook at start and on a timer; signins.ts). */
export function tidy(ctx: VaultCtx): { folded: number } {
  ensureProviders(ctx);
  return { folded: tidySignins(ctx) };
}

// ---- a sign-in the CLI refreshed during a turn

export const fileMap = (json: string | undefined): ReadBack | null => {
  if (json === undefined) return null;
  try {
    const v = JSON.parse(json) as unknown;
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
  } catch {
    return null;
  }
};

/**
 * The host's save of sign-in files a CLI rewrote during a turn (host/src/seams/signin-refresh.ts), run only as the host's own call (vault.signin_refreshed in hostCalls; host/src/daemon/consumers.ts
 * refuses any other caller). The files come from the host under a single-use ticket, never as input. They are saved over the item's `credentials` field only when the item is the person's own
 * live Codex or Grok sign-in, the files are still a sign-in of the same account, and they are newer than what the item holds now (decideRefresh). A history line and vault.item_updated say it was
 * refreshed; neither carries a value.
 */
export async function signinRefreshed(
  ctx: VaultCtx,
  input: { ticket: string; itemId: string; asker: string },
): Promise<{ saved: boolean; reason: string }> {
  const itemId = typeof input?.itemId === "string" ? input.itemId : "";
  return inLine(itemId, () => refreshOne(ctx, input));
}

/** What follows every save of a refreshed sign-in: `files` joins the versions a later reply may begin from, and a history line and an event say it happened. Neither carries a value. */
export function refreshKept(ctx: VaultCtx, itemId: string, providerKey: string, files: string): void {
  const line = lineOf(ctx, itemId);
  if (line) writeLine(ctx, itemId, [...line, sha256Hex(files)].slice(-32));
  const name = entry(ctx, providerKey)?.name ?? providerKey;
  patchMeta(ctx, itemId, {});
  record(ctx, itemId, "edited", { field: "credentials", detail: `${name} refreshed its sign-in` });
  ctx.emit(
    "vault.item_updated",
    `vault_item/${itemId}`,
    { itemId, fieldsChanged: ["credentials"], settingsChanged: [], kind: "ai_subscription", refreshed: true },
    { vis: "participants" },
  );
}

async function refreshOne(
  ctx: VaultCtx,
  input: { ticket: string; itemId: string; asker: string },
): Promise<{ saved: boolean; reason: string }> {
  ensureProviders(ctx);
  const done = (
    saved: boolean,
    reason: string,
    extra: Record<string, unknown> = {},
  ): { saved: boolean; reason: string } => {
    ctx.log.info("vault.signin_refreshed", { itemId: input.itemId, saved, reason, ...extra });
    return { saved, reason };
  };
  const held =
    typeof input.ticket === "string" && typeof input.itemId === "string"
      ? (hostOf()?.refreshed?.take(input.ticket, input.itemId) ?? null)
      : null;
  if (!held || held.asker !== input.asker) return done(false, "gone");
  const it = itemOf(ctx, input.itemId);
  // the person's own subscription sign-in, still live, still the item their provider row keeps
  if (!it || str(it, "kind") !== "ai_subscription" || str(it, "scope") !== "mine" || str(it, "owner") !== held.asker)
    return done(false, "not_a_signin");
  const row = rowsOf(ctx.db.all(`SELECT * FROM vault_provider WHERE "itemId" = ?`, input.itemId)).find(
    (p) => live(p) && str(p, "connection") === "subscription" && str(p, "owner") === held.asker,
  );
  const providerKey = row ? str(row, "providerKey") : "";
  if (providerKey !== "codex" && providerKey !== "grok" && providerKey !== "claude-code") return done(false, "not_a_signin");
  const filled = fileMap(held.filled);
  if (!filled) return done(false, "unreadable", { providerKey });
  const line = lineOf(ctx, input.itemId);
  if (line && !line.includes(sha256Hex(held.filled))) return done(false, "older", { providerKey });
  // a Claude account is written back only with Claude Code's own file: a token pasted at sign-in has no files to refresh
  if (providerKey === "claude-code" && providerOfFiles(filled) !== "claude-code") return done(false, "not_a_signin");
  // Claude's file names no account, so there is nothing to compare it with: the files are the ones this turn was given
  const known = providerKey === "claude-code" ? null : (identityOf(ctx, str(row!, "id"))?.id ?? null);
  let why = "unchanged";
  const saved = await resealOwn(ctx, it, (fields) => {
    const current = fileMap(fields.find((f) => f.key === "credentials")?.value);
    if (!current) {
      why = "unreadable";
      return null;
    }
    const d = decideRefresh({ provider: providerKey, filled, current, back: held.files, known });
    if (!d.save) {
      why = d.why;
      return null;
    }
    // a field holds up to 64 KB, as anywhere else in the Vault
    if (JSON.stringify(held.files).length > 64 * 1024) {
      why = "too_large";
      return null;
    }
    return fields.map((f) => (f.key === "credentials" ? { ...f, value: JSON.stringify(held.files) } : f));
  });
  if (!saved) return done(false, why, { providerKey });
  refreshKept(ctx, input.itemId, providerKey, JSON.stringify(held.files));
  return done(true, "refreshed", { providerKey });
}

// ---- test

export async function test(ctx: VaultCtx, input: { providerId: string }) {
  ensureProviders(ctx);
  const p = providerById(ctx, input.providerId);
  mayAct(ctx, p, "use");
  const c = entry(ctx, str(p, "providerKey"));
  const item = itemOf(ctx, str(p, "itemId"));
  const extra = first(ctx.db.all(`SELECT "address" FROM vault_provider_extra WHERE "providerId" = ?`, str(p, "id")));
  const started = Date.now();
  const done = (ok: boolean, models: string[], detail?: string) => {
    ctx.db.run(
      `UPDATE vault_provider SET "state" = ? WHERE "id" = ?`,
      ok ? "ok" : str(p, "connection") === "subscription" ? "needs_sign_in" : "failing",
      str(p, "id"),
    );
    return { ok, models, latencyMs: Math.max(0, Date.now() - started), ...(detail ? { detail } : {}) };
  };
  // the vendor could not be asked (no network, a timeout, a 5xx, no way to reach it from here): nothing is known about the key, so its state stays as it was
  const unchecked = (detail: string) => ({
    ok: false,
    models: [] as string[],
    latencyMs: Math.max(0, Date.now() - started),
    detail: `Couldn't check: ${detail}`,
  });
  if (!item) return done(false, [], "The item that holds this account is gone. Add it again.");
  if (str(p, "connection") === "subscription") {
    // a subscription is proved by a turn; here the sign-in is there and the models are the ones it offers
    return done(true, c?.models ?? []);
  }
  const probe = hostOf()?.probe;
  if (!probe) return unchecked("This server cannot reach the provider to test it yet.");
  const fields = await openFields(ctx, item);
  const value = (k: string): string | undefined => fields.find((f) => f.key === k)?.value;
  if (addressMoved(ctx, str(item, "id"), fields)) return unchecked(MOVED);
  try {
    const r = await probe({
      providerKey: str(p, "providerKey"),
      connection: str(p, "connection"),
      caller: me(ctx),
      ...(value("api_key") ? { apiKey: value("api_key")! } : {}),
      ...(value("address") ? { address: value("address")! } : extra ? { address: str(extra, "address") } : {}),
      engine: c?.engine ?? str(p, "providerKey"),
    });
    // only the vendor refusing the key (401 or 403) marks the account failing; any other miss leaves it usable
    if (r.ok) keepModels(ctx, str(p, "id"), r.models);
    if (r.ok || r.refused === true) return done(r.ok, r.models, r.detail);
    return unchecked(r.detail ?? "The provider did not answer.");
  } catch (e) {
    return unchecked(
      e instanceof Error
        ? e.message.replace(/sk-[A-Za-z0-9_-]+/g, "[key]").slice(0, 200)
        : "The provider did not answer.",
    );
  }
}

// ---- custom OpenAI-compatible endpoints (a Space's own definitions)

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "endpoint";

function defOut(c: CatalogEntry, ctx: VaultCtx): Record<string, unknown> {
  const mine = rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).filter(
    (p) => live(p) && str(p, "providerKey") === c.key && str(p, "owner") === me(ctx),
  ).length;
  return {
    key: c.key,
    name: c.name,
    base: shownAddress(c.base ?? "").address,
    keyless: c.keyless === true,
    models: c.models ?? [],
    connected: mine,
  };
}

/** Register an endpoint that speaks Chat Completions (a gateway, vLLM, LiteLLM, a hosted model) and connect it with the caller's key. The base address is checked (https for a key; the host's network guard for the rest). */
export async function customAdd(
  ctx: VaultCtx,
  input: {
    name: string;
    baseUrl: string;
    apiKey?: string;
    models?: string[];
    scope: string;
    folderId?: string;
    idempotencyKey: string;
  },
) {
  ensureProviders(ctx);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name === "") return bad(ctx, "Give the endpoint a name.");
  const base = typeof input.baseUrl === "string" ? input.baseUrl.trim().replace(/\/+$/, "") : "";
  const hasKey = typeof input.apiKey === "string" && input.apiKey.trim() !== "";
  const why = addressProblem(base, hasKey) ?? (await refusedByHost(ctx, base));
  if (why) return bad(ctx, why);
  if (
    input.models !== undefined &&
    (!Array.isArray(input.models) || input.models.some((m) => typeof m !== "string" || m.trim() === ""))
  )
    return bad(ctx, "Models are a list of names.");
  const taken = new Set([
    ...CATALOG.map((c) => c.key),
    ...rowsOf(ctx.db.all(`SELECT * FROM vault_provider_def`)).map((r) => str(r, "key")),
  ]);
  const sameBase = rowsOf(ctx.db.all(`SELECT * FROM vault_provider_def`)).find(
    (r) => live(r) && str(r, "base") === base && str(r, "name") === name,
  );
  let key = sameBase ? str(sameBase, "key") : `custom-${slug(name)}`;
  if (!sameBase) for (let n = 2; taken.has(key); n++) key = `custom-${slug(name)}-${n}`;
  if (!sameBase) {
    ctx.db.run(
      `INSERT INTO vault_provider_def ("key", "name", "base", "keyless", "models", "createdBy", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      key,
      name,
      base,
      hasKey ? 0 : 1,
      JSON.stringify((input.models ?? []).map((m) => m.trim())),
      me(ctx),
      ctx.now(),
      null,
    );
  }
  let added: Made;
  try {
    // only the anthropic key can turn into a sign-in that is still waiting, so here an account always comes back
    added = (await add(ctx, {
      providerKey: key,
      connection: hasKey ? "api_key" : "local_model",
      scope: input.scope,
      ...(hasKey ? { apiKey: input.apiKey! } : {}),
      ...(input.folderId ? { folderId: input.folderId } : {}),
      idempotencyKey: input.idempotencyKey,
    })) as Made;
  } catch (e) {
    // a key the endpoint refuses leaves nothing behind, not even the endpoint's definition made a moment ago
    if (!sameBase) ctx.db.run(`DELETE FROM vault_provider_def WHERE "key" = ?`, key);
    throw e;
  }
  return { endpoint: defOut(entry(ctx, key)!, ctx), provider: added.provider };
}

export async function customList(ctx: VaultCtx, _input: Record<string, never>) {
  return { endpoints: customDefs(ctx).map((c) => defOut(c, ctx)) };
}

/** Remove an endpoint definition and the caller's own connections to it. Another person's connection to it stops the removal (they remove theirs first, or the owner of the definition asks them). */
export async function customRemove(ctx: VaultCtx, input: { key: string }) {
  ensureProviders(ctx);
  const def = rowsOf(ctx.db.all(`SELECT * FROM vault_provider_def`)).find(
    (r) => live(r) && str(r, "key") === input.key,
  );
  if (!def) throw fail("validation.not_found", ctx.trace.traceId, { message: "That endpoint is not registered." });
  if (str(def, "createdBy") !== me(ctx)) denied(ctx, "Only the person who registered an endpoint removes it.");
  const using = rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).filter(
    (p) => live(p) && str(p, "providerKey") === input.key,
  );
  if (using.some((p) => str(p, "owner") !== me(ctx)))
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "Someone else still uses this endpoint. They remove their connection first.",
    });
  for (const p of using) await remove(ctx, { providerId: str(p, "id") });
  ctx.db.run(`UPDATE vault_provider_def SET "deleted_at" = ? WHERE "key" = ?`, ctx.now(), input.key);
  return { ok: true };
}

/**
 * System: a turn found this account's sign-in missing or refused. The person's own subscription account reads "Sign in again" (needs_sign_in) until the sign-in is done;
 * a key, a Shared account and an account of someone else are never marked here.
 */
export function markSigninNeeded(ctx: VaultCtx, input: { handle: string; why?: string }): { marked: boolean } {
  ensureProviders(ctx);
  const want = String(input.handle ?? "")
    .replace(/^#/, "")
    .split(".")[0]!
    .toLowerCase();
  if (want === "") return { marked: false };
  const mine = rowsOf(
    ctx.db.all(
      `SELECT * FROM vault_provider WHERE "owner" = ? AND "connection" = ? AND "scope" = ?`,
      me(ctx),
      "subscription",
      "mine",
    ),
  ).filter(live);
  const p = mine.find(
    (r) =>
      str(first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, str(r, "itemId"))), "handle")
        .replace(/^#/, "")
        .toLowerCase() === want,
  );
  if (!p) return { marked: false };
  if (input.why === "unopenable") {
    ctx.db.run(`DELETE FROM vault_provider_unopenable WHERE "providerId" = ?`, str(p, "id"));
    ctx.db.run(`INSERT INTO vault_provider_unopenable ("providerId", "at") VALUES (?, ?)`, str(p, "id"), ctx.now());
  }
  if (str(p, "state") !== "needs_sign_in") {
    ctx.db.run(`UPDATE vault_provider SET "state" = ? WHERE "id" = ?`, "needs_sign_in", str(p, "id"));
    ctx.emit(
      "provider.updated",
      `entity/${str(p, "id")}`,
      { providerId: str(p, "id"), state: "needs_sign_in" },
      { vis: "participants" },
    );
  }
  return { marked: true };
}
