// The connect card (b-connect, 14 Nov 2026; owner: "yes build the connect card, keep Mine"). One tool for an agent, one card for the person, eight states, every one read from the request row and the
// connection, never guessed on the screen. Design: team/v1/DESIGN-connect-card-2026-11-14.md.
// DECISION: nothing is stored until the key works. The typed key is tried against the app first (connectors.check_key); only then is it kept, the connection made and the request closed. A key that
// passes the try but cannot be connected is taken back out of the Vault, so a refusal leaves nothing behind.
// DECISION: the agent is told in one line what to do next and nothing else. The words handle, folder, clearance and role never reach a person from it; the card carries what a person must know.
// DECISION: the same request answers a second ask for the same service (the same card is updated); a card the person folded with Not now is opened again by the next ask.
import { ensureSpaceFolder } from "../../../lib/space-folder.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { TELL } from "../../../lib/connect-tell.ts";
import type { ConnectStatus as Status } from "../../../lib/connect-tell.ts";
import { keptUsable, madeByService } from "../kept.ts";
import type { FolderRef } from "../kept.ts";
import { TABLE, asRow, idsOf, nid, raise, requestById, strOf } from "../projections.ts";
import type { RequestRow, VaultReqCtx } from "../projections.ts";
import { CLAUDE_ACCOUNT, aiAccount, isAiAccount, keepAiToken } from "./connect-ai.ts";
import { reasonIn, reasonsOf } from "./reason.ts";
import { decidable, finishFulfil, managersFor, personOf, storeKey, visible } from "./request.ts";
import type { KeyAudience } from "./request.ts";
import { TERMS } from "../../../lib/words/terms.ts";

interface Field {
  name: string;
  label: string;
  optional: boolean;
}
interface Service {
  key: string;
  /** the server's count of the connector's publishes (connectors.for_service); the card pins it */
  revision: string;
  title: string;
  scope: "person" | "space";
  fields: Field[];
  site?: string;
  host?: string;
  hosts: string[];
  /** a choice the person makes on the card (a region); each option has its own connector and exact hosts */
  choice?: {
    name: string;
    label: string;
    options: { value: string; label: string; connector: string; hosts: string[]; revision: string }[];
  };
  builtin: boolean;
  /** not on Vyre's list: who published it */
  addedBy?: string;
  checks: boolean;
  /** published, but no call to the app has ever succeeded */
  untested?: boolean;
  connection?: { connectionId: string; owner: "mine" | "space"; state: string };
}
export type CardState = "ask" | "have" | "admin" | "asked" | "connected" | "wrong" | "offline" | "later" | "gone";

const SPACE_FOLDER = "Connections";
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** A name the Vault accepts for the item: letters, digits and underscores, starting with a letter. */
const itemName = (title: string): string => {
  const n = title
    .trim()
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return /^[A-Za-z]/.test(n) ? n : `Key_${n || "service"}`;
};

async function serviceOf(ctx: VaultReqCtx, said: string): Promise<Service | null> {
  if (isAiAccount(said)) return aiAccount(ctx);
  const got = asRow(await ctx.call("connectors.for_service", { service: said }));
  if (!got || got["found"] !== true) return null;
  const c = asRow(got["connector"])!;
  const conn = asRow(got["connection"]);
  return {
    key: String(c["key"]),
    revision: String(c["revision"] ?? ""),
    title: String(c["title"]),
    scope: c["scope"] === "space" ? "space" : "person",
    fields: (Array.isArray(c["fields"]) ? (c["fields"] as unknown[]) : []).map((f) => {
      const o = asRow(f)!;
      return { name: String(o["name"]), label: String(o["label"]), optional: o["optional"] === true };
    }),
    ...(strOf(c["site"]) ? { site: strOf(c["site"])! } : {}),
    ...(strOf(c["host"]) ? { host: strOf(c["host"])! } : {}),
    ...(strOf(c["addedBy"]) ? { addedBy: strOf(c["addedBy"])! } : {}),
    hosts: Array.isArray(c["hosts"]) ? (c["hosts"] as unknown[]).map(String) : [],
    ...(asRow(c["choice"])
      ? {
          choice: {
            name: String(asRow(c["choice"])!["name"]),
            label: String(asRow(c["choice"])!["label"]),
            options: (Array.isArray(asRow(c["choice"])!["options"])
              ? (asRow(c["choice"])!["options"] as unknown[])
              : []
            ).map((x) => {
              const o = asRow(x)!;
              return {
                value: String(o["value"]),
                label: String(o["label"]),
                connector: String(o["connector"]),
                hosts: Array.isArray(o["hosts"]) ? (o["hosts"] as unknown[]).map(String) : [],
                revision: String(o["revision"] ?? ""),
              };
            }),
          },
        }
      : {}),
    builtin: c["builtin"] === true,
    checks: c["checks"] === true,
    ...(c["untested"] === true ? { untested: true } : {}),
    ...(conn
      ? {
          connection: {
            connectionId: String(conn["connectionId"]),
            owner: conn["owner"] === "space" ? ("space" as const) : ("mine" as const),
            state: String(conn["state"]),
          },
        }
      : {}),
  };
}

/** The people who may connect a Space service: the Space's owners and admins (the person asking among them, when they are one). */
const adminsOf = (ctx: VaultReqCtx): Promise<string[]> => managersFor(ctx, undefined, "");

/** What the card stamps on a key it saves: the item, the person who saved it, and the hosts the connector's actions call. Set only by the card's own save. */
interface Stamp {
  item: string;
  by: string;
  hosts: string[];
  /** the handle the Vault gave the item when the card saved it: what the agent is told to use */
  handle?: string;
}
const sameHosts = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
const stampsOf = (row: RequestRow): Stamp[] => {
  try {
    const got = JSON.parse(row.saved_json ?? "[]") as unknown;
    return Array.isArray(got) ? (got as Stamp[]) : [];
  } catch {
    return [];
  }
};

/**
 * The person's own saved key for this service, offered only on their own card (a person's press, never an agent's call): a key THIS card saved for the same connector, for this person, with the same hosts
 * it is sent to now. A key named like the service, or typed by hand into the Vault, is never offered: the name proves nothing. Rule A of the review r-keyreach-9-b-connect.
 */
async function savedKey(
  ctx: VaultReqCtx,
  svc: Service,
  folders: Map<string, FolderRef>,
  usable: Map<string, boolean>,
): Promise<{ itemId: string; name: string; keptIn: string } | null> {
  const me = personOf(ctx);
  if (ctx.principal.kind !== "person" || !me || svc.hosts.length === 0) return null;
  const need = svc.fields.filter((f) => !f.optional).map((f) => f.name);
  const stamps = (ctx.db.all(`SELECT * FROM ${TABLE} WHERE service = ?`, svc.key) as RequestRow[])
    .flatMap(stampsOf)
    .filter((st) => st.by === me && sameHosts(st.hosts, svc.hosts))
    .reverse();
  for (const st of stamps) {
    let it: Record<string, unknown> | undefined;
    try {
      it = asRow(asRow(await ctx.call("vault.item.get", { itemId: st.item }))?.["item"]) ?? undefined;
    } catch {
      continue; // gone, trashed, or no longer this person's to open
    }
    const folder = it ? folders.get(String(it["folderId"] ?? "")) : undefined;
    if (!it || !folder) continue;
    const keys = Array.isArray(it["fieldKeys"]) ? (it["fieldKeys"] as unknown[]).map(String) : [];
    if (!need.every((k) => keys.includes(k)) || usable.get(folder.id) !== true) continue;
    // only the person's own saved key is offered back to them; a key the team shares is not theirs to attach
    if (folder.scope !== "mine") continue;
    return { itemId: String(it["id"]), name: String(it["name"] ?? ""), keptIn: "Mine" };
  }
  return null;
}

async function foldersOf(ctx: VaultReqCtx): Promise<Map<string, FolderRef>> {
  const got = asRow(await ctx.call("vault.folders.list", {}));
  const out = new Map<string, FolderRef>();
  for (const f of (Array.isArray(got?.["folders"]) ? (got["folders"] as unknown[]) : []).map((x) => asRow(x))) {
    if (!f) continue;
    out.set(String(f["id"]), {
      id: String(f["id"]),
      name: String(f["name"] ?? ""),
      scope: f["scope"] === "mine" ? "mine" : "shared",
      ...(typeof f["owner"] === "string" ? { owner: f["owner"] } : {}),
      ...(typeof f["parentId"] === "string" ? { parentId: f["parentId"] } : {}),
    });
  }
  return out;
}

/** The card, the whole of it, from the request row and the connection as they are now. */
export async function cardOf(ctx: VaultReqCtx, requestId: string) {
  const { row, asRequester, asManager } = visible(ctx, requestId);
  if (!row.service) raise(ctx.trace.traceId, "validation.not_found", "No such request.");
  const svc = (await serviceOf(ctx, row.service)) ?? {
    key: row.service,
    revision: "",
    title: row.service,
    scope: "person" as const,
    fields: [],
    builtin: true,
    checks: false,
    hosts: [],
  };
  const me = personOf(ctx);
  const askerView = asRequester;
  const admin = asManager && !asRequester && row.service !== CLAUDE_ACCOUNT;
  let state: CardState;
  let have: { itemId: string; name: string; keptIn: string } | null = null;
  let adminId: string | undefined;
  let mayFill = false;
  let keptIn: string | undefined;
  if (row.state === "canceled") state = "gone";
  else if (row.state === "declined") state = "later";
  else if (row.state === "fulfilled") state = svc.connection?.state === "active" ? "connected" : "later";
  else {
    const phase = row.phase === "kept" ? "" : (row.phase ?? "");
    // who can connect it here: a person's own service needs no permission; a Space service is for the Space's owners and admins
    const admins = svc.scope === "space" ? await adminsOf(ctx) : [];
    // whether somebody is an admin is asked now, not read from who was asked: one moved down since gets no form
    const mayConnect = svc.scope === "person" || (!!me && admins.includes(me));
    mayFill = mayConnect && (askerView || admin);
    if (!mayConnect) {
      // asked, and the one asked can still act; if they can not (suspended, removed, no longer an admin) the card offers the ask again, to another one
      const standing = phase === "asked" && !!row.admin_id && admins.includes(row.admin_id);
      state = standing ? "asked" : "admin";
      adminId = standing ? row.admin_id! : (admins.find((a) => a !== me) ?? admins[0]);
    } else if (phase === "wrong" || phase === "limited") state = "wrong";
    else if (phase === "offline") state = "offline";
    else {
      state = "ask";
      if (askerView && svc.scope === "person" && ctx.principal.kind === "person") {
        const folders = await foldersOf(ctx);
        const usable = await keptUsable(
          ctx,
          row.requester_kind === "agent" ? { kind: "agent", id: row.requester_id } : undefined,
          [...folders.values()],
        );
        have = await savedKey(ctx, svc, folders, usable);
        if (have) state = "have";
      }
    }
  }
  if (mayFill && (state === "ask" || state === "wrong" || state === "offline" || state === "have")) {
    // where a typed key goes unless the person chooses: said on the card before they press anything
    const all = await foldersOf(ctx);
    const principal = row.requester_kind === "agent" ? { kind: "agent", id: row.requester_id } : undefined;
    const id = defaultFolder(!admin, [...all.values()], await keptUsable(ctx, principal, [...all.values()]));
    const f = id ? all.get(id) : undefined;
    keptIn = svc.scope === "space" ? SPACE_FOLDER : f ? (f.scope === "mine" ? "Mine" : f.name) : "Mine";
  }
  if (state === "connected" && row.item_id) {
    try {
      const it = asRow(asRow(await ctx.call("vault.item.get", { itemId: row.item_id }))?.["item"]);
      keptIn = it?.["scope"] === "mine" ? "Mine" : (await foldersOf(ctx)).get(String(it?.["folderId"] ?? ""))?.name;
    } catch {
      /* the item is gone or not ours to read: the card says it is connected and leaves out where */
    }
  }
  return {
    requestId: row.id,
    state,
    service: { key: svc.key, revision: svc.revision, title: svc.title, ...(svc.site ? { site: svc.site } : {}) },
    fields: svc.fields,
    ...(row.requester_kind === "agent" ? { agentId: row.requester_id } : {}),
    mayFill,
    ...(adminId
      ? { admin: { id: adminId, ...(adminId === row.admin_id && row.admin_asked_at ? { askedAt: row.admin_asked_at } : {}) } }
      : {}),
    ...(have ? { have } : {}),
    ...(keptIn ? { keptIn } : {}),
    ...(row.tested ? { tested: row.tested } : {}),
    // a wrong try says which: the key itself, or a key that works but may not read what the check needs
    ...(state === "wrong" && row.phase === "limited" ? { problem: "permission" as const } : {}),
    ...(svc.choice && mayFill && ["ask", "wrong", "offline"].includes(state) ? { choice: svc.choice } : {}),
    ...(row.phase === "kept" && row.state === "waiting"
      ? { notice: `Your key is saved${svc.scope === "space" ? "" : " in Mine"}. Couldn't connect.` }
      : {}),
    checks: svc.checks,
    // said before a key is typed or after a try went wrong: a connector no call has ever answered may need a fix, and the person is told so
    ...(svc.untested && ["ask", "wrong", "offline"].includes(state) ? { untested: true } : {}),
    ...(svc.hosts.length > 0 && mayFill && ["ask", "wrong", "offline", "have"].includes(state)
      ? { checksWith: svc.hosts.join(", "), ...(svc.addedBy ? { addedBy: svc.addedBy } : {}) }
      : {}),
    ...(row.decided_by && row.decided_by !== row.asker_id ? { connectedBy: row.decided_by } : {}),
    ...(row.connection_id ? { connectionId: row.connection_id } : {}),
    usedBy: row.requester_kind === "agent" ? [{ kind: "agent" as const, id: row.requester_id }] : [],
  };
}

/** The card's own acts are a person's, pressed on their own screen: an agent, even one acting for the asker, is refused. */
function personOnly(ctx: VaultReqCtx): void {
  if (ctx.principal.kind !== "person")
    raise(ctx.trace.traceId, "permission.no_grant", "Only a person can do this, from the card.");
}

const connectRows = (ctx: VaultReqCtx, requesterId: string): RequestRow[] =>
  (ctx.db.all(`SELECT * FROM ${TABLE} WHERE requester_id = ?`, requesterId) as RequestRow[]).filter((r) => !!r.service);

/** The card as a block of the chat: the screen reads the request by id, so the block carries only who and what. */
function blockOf(row: RequestRow, ctx: VaultReqCtx, threadId: string) {
  return {
    type: "vault_request",
    v: 1,
    data: {
      requestId: row.id,
      name: row.name,
      fields: JSON.parse(row.fields_json) as string[],
      reason: reasonIn(row, threadId || undefined),
      requester: { kind: row.requester_kind, id: row.requester_id },
      service: row.service,
      threadId,
      ...(row.requester_kind === "agent" ? { agentId: row.requester_id } : {}),
      ...((row.asker_id ?? ctx.actingFor) ? { asker: row.asker_id ?? ctx.actingFor } : {}),
      state: "waiting",
    },
  };
}

async function drawIn(ctx: VaultReqCtx, row: RequestRow): Promise<void> {
  if (!ctx.thread) return;
  try {
    await ctx.call("chat.post", {
      threadId: ctx.thread,
      body: "",
      blocks: [blockOf(row, ctx, ctx.thread)],
      idempotencyKey: `${row.id}:card:${ctx.thread}`,
    });
  } catch (e) {
    ctx.log.warn("connect card: it was not drawn in the chat", {
      requestId: row.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** The agent's one tool: name the service; the server works out the rest and answers in a line. */
export async function connectService(
  ctx: VaultReqCtx,
  input: { service: string; reason?: string; idempotencyKey: string },
): Promise<{ status: Status; requestId?: string; tell: string }> {
  const trace = ctx.trace.traceId;
  const person = ctx.actingFor ?? (ctx.principal.kind === "person" ? ctx.principal.id : undefined);
  if (!person) raise(trace, "validation.bad_input", "Nobody is asking for this, so there is nobody to connect it for.");
  const said = input.service.trim();
  if (!said) raise(trace, "validation.bad_input", "Say which service.");
  const svc = await serviceOf(ctx, said);
  // no connector, or several of that name: the model is told the one next step, never a guess
  if (!svc) {
    // two connectors of equal standing with this name: said as that, never as "there is none to build"
    const two = asRow(await ctx.call("connectors.for_service", { service: said }));
    const near = Array.isArray(two?.["near"]) ? (two!["near"] as unknown[]) : [];
    if (near.length > 1 && new Set(near.map((n) => String(n).toLowerCase())).size === 1)
      return {
        status: "no_connector",
        tell: `More than one connector is called ${String(near[0])}, so none was chosen. Ask an admin to remove the one that should not be there, then call vault_connect again.`,
      };
    // a built-in service whose hosts cannot be made exact keeps its older way, and the agent is told to say so rather than build a second connector for it
    if (typeof two?.["older"] === "string") return { status: "no_connector", tell: TELL.older_way(two["older"]) };
    return { status: "no_connector", tell: TELL.no_connector(said) };
  }
  // already connected for this person, and working: nothing to ask
  if (svc.connection?.state === "active") {
    // the agent is told, here and only here (a tool answer no one else reads), the exact item the card saved for this connection: by its handle, never by a name another key of this person's may share
    const made = (ctx.db.all(`SELECT * FROM ${TABLE} WHERE service = ?`, svc.key) as RequestRow[]).find(
      (r) => r.state === "fulfilled" && r.connection_id === svc.connection!.connectionId && !!r.item_id,
    );
    const handle = made
      ? (ctx.db.all(`SELECT * FROM ${TABLE} WHERE service = ?`, svc.key) as RequestRow[])
          .flatMap(stampsOf)
          .find((x) => x.item === made.item_id)?.handle
      : undefined;
    return {
      status: "connected",
      tell: `${TELL.connected(svc.title)}${handle && /^#[A-Za-z0-9_]+$/.test(handle) ? ` Use it as ${handle}.` : ""}`,
    };
  }

  const requester = { kind: ctx.principal.kind, id: ctx.principal.id };
  const mine = connectRows(ctx, ctx.principal.id).filter(
    (r) => r.service === svc.key && (r.asker_id ?? null) === (ctx.principal.kind === "person" ? null : person),
  );
  const open = mine.find((r) => r.state === "waiting");
  // folded with Not now: stays folded. Folded by Disconnect: that was a connection the person removed, so the next call is a new ask with a new card
  const folded = mine
    .filter((r) => r.state === "declined" && r.phase !== "disconnected")
    .sort((a, b) => b.at - a.at)[0];
  const again = open ?? folded;
  // a card the person (or an admin) folded stays folded: only the person's own press on the card opens it again
  if (again && again.state === "declined")
    return { status: "declined", requestId: again.id, tell: TELL.declined(svc.title) };
  if (again) {
    if (ctx.thread && ctx.thread !== again.thread_id) {
      const reasons = { ...reasonsOf(again), [ctx.thread]: input.reason?.trim() || `${svc.title} is needed to answer.` };
      ctx.db.run(`UPDATE ${TABLE} SET thread_id = ?, reasons_json = ? WHERE id = ?`, ctx.thread, JSON.stringify(reasons), again.id);
    }
    const row = requestById(ctx, again.id)!;
    await drawIn(ctx, row);
    return statusOf(ctx, row, svc);
  }

  const id = nid("vrq");
  const required = svc.fields.filter((f) => !f.optional).map((f) => f.name);
  const reason = input.reason?.trim() || `${svc.title} is needed to answer.`;
  ctx.db.run(
    `INSERT INTO ${TABLE} (id, name, fields_json, reason, requester_kind, requester_id, for_run, folder_id, state, idem_key, managers_json, task_ids_json, at, handle_only, asker_id, thread_id, service) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    itemName(svc.title),
    JSON.stringify(required),
    reason,
    requester.kind,
    requester.id,
    null,
    null,
    "waiting",
    input.idempotencyKey,
    JSON.stringify(svc.scope === "space" ? await adminsOf(ctx) : []),
    JSON.stringify([]),
    ctx.now(),
    0,
    ctx.principal.kind === "person" ? null : person,
    ctx.thread ?? null,
    svc.key,
  );
  const row = requestById(ctx, id)!;
  await drawIn(ctx, row);
  return statusOf(ctx, row, svc);
}

/** What the agent is told, from the request as it stands. */
async function statusOf(
  ctx: VaultReqCtx,
  row: RequestRow,
  svc: Service,
): Promise<{ status: Status; requestId: string; tell: string }> {
  const state = (await cardOf(ctx, row.id)).state;
  const status: Status =
    state === "connected"
      ? "connected"
      : state === "later"
        ? "declined"
        : state === "admin" || state === "asked"
          ? "waiting_admin"
          : "waiting_person";
  return { status, requestId: row.id, tell: TELL[status](svc.title) };
}

export async function connectGet(ctx: VaultReqCtx, input: { requestId: string }) {
  personOnly(ctx);
  return { card: await cardOf(ctx, input.requestId) };
}

/** Where a key typed on this card goes unless the person chooses: their own Mine when it is theirs to add, else (an admin connecting it for the Space) the first shared folder an agent can use. Reads only: the Mine folder is made when the key is kept. */
function defaultFolder(own: boolean, folders: readonly FolderRef[], usable: Map<string, boolean>): string | undefined {
  if (own) return folders.find((f) => f.scope === "mine")?.id;
  const open = folders
    .filter((f) => f.scope === "shared" && !madeByService(f) && usable.get(f.id) === true)
    .sort((a, b) => a.name.localeCompare(b.name));
  return (open.find((f) => f.name === SPACE_FOLDER) ?? open[0])?.id;
}

/** Where the key can be kept: Mine, the shared folders an agent can use, and those it cannot (shown, not choosable). */
export async function connectOptions(ctx: VaultReqCtx, input: { requestId: string }) {
  personOnly(ctx);
  const { row, asRequester, asManager } = visible(ctx, input.requestId);
  const svcOf = row.service ? await serviceOf(ctx, row.service) : null;
  // a Space service is kept in the Space's Connections folder and nowhere else: the menu offers that one (or nothing, when it is yet to be made)
  const folders = [...(await foldersOf(ctx)).values()].filter(
    (f) => !madeByService(f) && (svcOf?.scope !== "space" || (f.scope === "shared" && f.name === SPACE_FOLDER)),
  );
  const principal = row.requester_kind === "agent" ? { kind: "agent", id: row.requester_id } : undefined;
  const usable = await keptUsable(ctx, principal, folders);
  const own = asRequester && !(asManager && !asRequester);
  const def = defaultFolder(own, folders, usable);
  return {
    folders: folders
      .map((f) => ({
        id: f.id,
        name: f.scope === "mine" ? "Mine" : f.name,
        scope: f.scope,
        usable: usable.get(f.id) === true,
      }))
      .sort(
        (a, b) =>
          Number(b.usable) - Number(a.usable) ||
          (a.scope === b.scope ? a.name.localeCompare(b.name) : a.scope === "mine" ? -1 : 1),
      ),
    ...(def ? { default: def } : {}),
  };
}

/** Try the key, connect the service, keep the key. Nothing is kept unless the key works; a refusal at any step leaves the Vault as it was. */
export async function connectSubmit(
  ctx: VaultReqCtx,
  input: {
    requestId: string;
    fields?: { key: string; value: string }[];
    useSaved?: boolean;
    folderId?: string;
    audience?: KeyAudience;
    hosts: string[];
    /** the service revision the card showed; a call without it is refused in the same words as a stale one (the schema leaves it optional so an old bundle hears those words, not "not right") */
    revision?: string;
    /** the option the person picked for the service's choice (a region); the first one when left out */
    choice?: string;
  },
) {
  personOnly(ctx);
  const trace = ctx.trace.traceId;
  const decided = decidable(ctx, input.requestId);
  const { row } = decided;
  if (!row.service) raise(trace, "validation.precondition_failed", "This is not a service to connect.");
  const base =
    (await serviceOf(ctx, row.service)) ?? raise(trace, "validation.not_found", "That service is no longer set up.");
  // a service with a choice (a region) is, for the key, the one connector the person chose: its fields, its exact hosts, its connection. Never both.
  let svc = base;
  if (base.choice) {
    const picked = base.choice.options.find((o) => o.value === (input.choice ?? base.choice!.options[0]!.value));
    if (!picked) raise(trace, "validation.bad_input", `Choose ${base.choice.label.toLowerCase()}.`);
    if (picked!.connector !== base.key) {
      const other = await serviceOf(ctx, picked!.connector);
      if (!other || other.hosts.join() !== picked!.hosts.join())
        raise(
          trace,
          "validation.precondition_failed",
          `${base.title} changed since this card was shown. Open it again.`,
        );
      svc = other;
    }
  }
  // the key goes only where the card said it would: a service republished since the card was drawn has other addresses, and nothing is sent or kept
  if (
    !Array.isArray(input.hosts) ||
    !sameHosts(
      input.hosts.map((h) => h.toLowerCase()),
      svc.hosts.map((h) => h.toLowerCase()),
    )
  )
    raise(trace, "validation.precondition_failed", `${svc.title} changed since this card was shown. Open it again.`);
  // an empty revision is a missing one, on both sides: a service that reports none cannot be pinned, so nothing is tried
  if (!input.revision || !svc.revision || input.revision !== svc.revision)
    raise(trace, "validation.precondition_failed", `${svc.title} changed since this card was shown. Open it again.`);
  const card = await cardOf(ctx, row.id);
  if (!card.mayFill)
    raise(trace, "permission.no_grant", "Only an admin can connect this service here. Ask one from the card.");
  const needed = svc.fields.filter((f) => !f.optional).map((f) => f.name);
  const given = new Map((input.fields ?? []).map((f) => [f.key, f.value.trim()] as const).filter(([, v]) => v !== ""));
  const saved = input.useSaved === true ? card.have : undefined;
  if (input.useSaved === true && !saved)
    raise(trace, "validation.precondition_failed", "There is no saved key to use.");
  if (!saved) {
    const missing = needed.filter((k) => !given.get(k));
    if (missing.length > 0)
      raise(
        trace,
        "validation.bad_input",
        `${missing.map((k) => svc.fields.find((f) => f.name === k)?.label ?? k).join(", ")} is needed.`,
      );
  }
  if (svc.key === CLAUDE_ACCOUNT) {
    const kept = await keepAiToken(ctx, row, decided.me, given);
    if (kept.result === "kept") {
      await finishFulfil(ctx, decided, { itemId: kept.itemId, handle: undefined, own: true, made: false });
      return { result: "connected" as const, card: await cardOf(ctx, row.id) };
    }
    ctx.db.run(`UPDATE ${TABLE} SET phase = ? WHERE id = ?`, kept.result, row.id);
    return { result: kept.result, card: await cardOf(ctx, row.id) };
  }
  // where the key will be kept is settled first, so a refusal here comes before anything is written: a shared folder only when an agent can use a key kept there
  const space = svc.scope === "space";
  const chosen = !saved && !space && input.folderId ? (await foldersOf(ctx)).get(input.folderId) : undefined;
  if (chosen?.scope === "shared") {
    const usable = await keptUsable(
      ctx,
      row.requester_kind === "agent" ? { kind: "agent", id: row.requester_id } : undefined,
      [chosen],
    );
    if (usable.get(chosen.id) !== true)
      raise(
        trace,
        "validation.precondition_failed",
        "Agents can't use keys kept there. Keep it in Mine or another folder.",
      );
  }
  // a key typed here goes where the person chose. A Space service is different: its key goes to the Space's Connections folder, shared with Everyone at Use and made on first use, never to one person's Mine
  let folderId = !saved && !space ? input.folderId : undefined;
  if (!saved && space)
    folderId = await ensureSpaceFolder(ctx.call, { name: SPACE_FOLDER, idem: `${row.id}:space-folder` });
  else if (!saved && !folderId && !decided.askedForMe) {
    const all = [...(await foldersOf(ctx)).values()];
    const principal = row.requester_kind === "agent" ? { kind: "agent", id: row.requester_id } : undefined;
    folderId = defaultFolder(false, all, await keptUsable(ctx, principal, all));
    folderId ??= await ensureSpaceFolder(ctx.call, { name: SPACE_FOLDER, idem: `${row.id}:space-folder` });
  }
  // one try, one key: a Retry never replays what an earlier try did
  const attempt = nid("att").slice(4, 12);
  const done = async (result: "connected" | "wrong" | "offline") => ({ result, card: await cardOf(ctx, row.id) });
  const stay = (phase: "wrong" | "limited" | "offline" | "kept" | null) =>
    ctx.db.run(`UPDATE ${TABLE} SET phase = ? WHERE id = ?`, phase, row.id);

  // 1 Checked: the typed key is tried against the app and kept nowhere
  let testedLine: string | null = null;
  if (!saved) {
    const checked = asRow(
      await ctx.call("connectors.check_key", { connector: svc.key, secrets: Object.fromEntries(given) }),
    );
    if (checked?.["result"] === "rejected") {
      stay("wrong");
      return done("wrong");
    }
    if (checked?.["result"] === "limited") {
      stay("limited");
      return done("wrong");
    }
    if (checked?.["result"] !== "ok") {
      stay("offline");
      return done("offline");
    }
    // "Reached X" only when a call really ran
    if (typeof checked?.["tested"] === "string") testedLine = checked["tested"];
  }

  // 2 keep the key where it goes (a new item, or the saved one attached)
  // the card's pin travels with the key: kept and connected only if the service is still what the card showed
  const pin = { connector: svc.key, revision: svc.revision, hosts: svc.hosts };
  const stored = await storeKey(
    ctx,
    decided,
    saved
      ? { itemId: saved.itemId, pin }
      : {
          pin,
          fields: [...given].map(([key, value]) => ({ key, value })),
          ...(folderId ? { folderId } : {}),
          ...(input.audience ? { audience: input.audience } : {}),
          ...(chosen?.scope === "shared" || space ? { shared: true } : {}),
          attempt,
        },
  );
  // The card's own stamp on the key it just saved (who, which service, the hosts the key goes to) and the one item of this try that can be taken back: written only here, never from a name a person gave an item.
  if (stored.made) {
    const kept = [
      ...stampsOf(requestById(ctx, row.id) ?? row),
      { item: stored.itemId, by: decided.me, hosts: svc.hosts, ...(stored.handle ? { handle: stored.handle } : {}) },
    ];
    ctx.db.run(
      `UPDATE ${TABLE} SET saved_json = ?, try_item = ? WHERE id = ?`,
      JSON.stringify(kept),
      stored.itemId,
      row.id,
    );
  }
  // A key that was saved in this same call and could not be connected is erased for good (vault.item.discard_new, bound to this request and this try: only the one item this card saved and nothing has used),
  // and a connection made from it is removed. If the erase itself fails the person is told on the card that the key is saved.
  const takeBack = async (connectionId?: string): Promise<boolean> => {
    if (connectionId)
      await ctx
        .call("connections.delete", { connectionId, idempotencyKey: `${row.id}:take-back-connection:${attempt}` })
        .catch(() => undefined);
    if (!stored.made) return true;
    if (row.requester_kind === "agent" && !stored.own)
      await ctx
        .call("vault.unshare", {
          resource: { type: "vault_item", id: stored.itemId },
          subject: { kind: "agent", id: row.requester_id },
          idempotencyKey: `${row.id}:take-back-share:${attempt}`,
        })
        .catch(() => undefined);
    try {
      await ctx.call("vault.item.discard_new", {
        itemId: stored.itemId,
        requestId: row.id,
        idempotencyKey: `${row.id}:take-back-key:${attempt}`,
      });
      // gone: its stamp goes too, so it is never offered back
      const left = stampsOf(requestById(ctx, row.id) ?? row).filter((x) => x.item !== stored.itemId);
      ctx.db.run(`UPDATE ${TABLE} SET saved_json = ?, try_item = ? WHERE id = ?`, JSON.stringify(left), null, row.id);
      return true;
    } catch {
      return false;
    }
  };

  // 3 Connected: the connection names the item's fields by their handles
  const handle = stored.handle && /^#[A-Za-z0-9_]+$/.test(stored.handle) ? stored.handle : `#${row.name}`;
  const slots: Record<string, string> = {};
  let itemKeys: string[] | null = null;
  if (saved) {
    const it = asRow(asRow(await ctx.call("vault.item.get", { itemId: saved.itemId }))?.["item"]);
    itemKeys = Array.isArray(it?.["fieldKeys"]) ? (it["fieldKeys"] as unknown[]).map(String) : [];
  }
  for (const f of svc.fields)
    if (saved ? itemKeys!.includes(f.name) : given.has(f.name)) slots[f.name] = `${handle}.${f.name}`;
  let connectionId: string | undefined;
  try {
    const made = asRow(
      await ctx.call("connections.create", {
        idempotencyKey: `${row.id}:connect:${attempt}`,
        connector: svc.key,
        title: svc.title,
        ownerKind: svc.scope === "space" ? "space" : "person",
        secrets: slots,
        pin: [svc.revision, ...svc.hosts],
      }),
    );
    // no id back means the next call refuses, which takes the key back below
    connectionId = strOf(asRow(made?.["connection"])?.["connectionId"]) ?? "";
    if (saved) {
      const probe = asRow(await ctx.call("connections.test", { connectionId }));
      if (probe?.["state"] === "down") {
        await takeBack(connectionId);
        const why = String(probe["detail"] ?? "")
          .toLowerCase()
          .includes("reject")
          ? "wrong"
          : "offline";
        stay(why);
        return done(why);
      }
    } else await ctx.call("connections.mark_working", { connectionId, idempotencyKey: `${row.id}:working:${attempt}` });
  } catch (e) {
    const erased = await takeBack(connectionId);
    // the service changed between the card and the connecting (connections.create checks the card's pin): the key just stored is taken back above, and the person is told so in these words
    if (
      erased &&
      (e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details?.reason === "service_changed"
    )
      raise(
        trace,
        "validation.precondition_failed",
        "The service changed while you were connecting. Nothing was saved. Open it again.",
      );
    if (saved) throw e;
    // the key passed its check but the service could not be connected: it is erased; if that failed too, the card says it is saved
    stay(erased ? "offline" : "kept");
    return done("offline");
  }

  // The same hosts go on the key itself: that is what keeps it to them when an agent runs a command with it. A saved key keeps the hosts it already had.
  try {
    const it = asRow(asRow(await ctx.call("vault.item.get", { itemId: stored.itemId }))?.["item"]);
    const had = Array.isArray(it?.["allowedHosts"]) ? (it["allowedHosts"] as unknown[]).map(String) : [];
    await ctx.call("vault.item.update", { itemId: stored.itemId, allowedHosts: [...new Set([...had, ...svc.hosts])] });
  } catch (e) {
    ctx.log.warn("connect card: the address was not saved with the key", {
      requestId: row.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }

  // The person pressed Connect with the hosts in front of them, so those exact hosts (and no other) are the ones this key is approved for: without it a run on the connection would wait for a person on the key's page
  for (const host of svc.hosts) {
    try {
      await ctx.call("automations.key_hosts.allow", { vaultItemId: stored.itemId, host });
    } catch (e) {
      ctx.log.warn("connect card: the key's hosts were not recorded", {
        requestId: row.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // 4 Saved: the request closes, and the agent is told to carry on. The key is kept now, so nothing of this try is left to take back.
  ctx.db.run(`UPDATE ${TABLE} SET try_item = ? WHERE id = ?`, null, row.id);
  await finishFulfil(ctx, decided, stored, {
    connectionId,
    ...(saved ? (svc.checks ? { tested: "Used your saved key" } : {}) : testedLine ? { tested: testedLine } : {}),
  });
  return done("connected");
}

/** The line everyone in the chat may read: a connection was asked of someone, and how it stands. The request id comes from the card block they can already read; nothing of keys, choices or the Vault is in it. */
export async function connectLine(ctx: VaultReqCtx, input: { requestId: string }) {
  const row = requestById(ctx, input.requestId);
  if (!row || !row.service) raise(ctx.trace.traceId, "validation.not_found", "No such request.");
  // who may read it: the person the card was asked for, or a person who can see the chat the card is in (the chat module answers that: reading the thread is its own check)
  const me = ctx.principal.kind === "person" ? ctx.principal.id : undefined;
  const mine = me !== undefined && (row.asker_id ?? null) === me;
  if (!mine) {
    let sees = false;
    if (me !== undefined && row.thread_id) {
      try {
        await ctx.call("threads.get", { threadId: row.thread_id });
        sees = true;
      } catch {
        sees = false;
      }
    }
    // only a service the host runs reads it for someone else; a service a tenant can create (a Space Automation, a public form, a site) is judged like anyone who cannot see the chat
    if (!sees && !isTrustedService(ctx.principal)) raise(ctx.trace.traceId, "validation.not_found", "No such request.");
  }
  const svc = await serviceOf(ctx, row.service);
  return {
    state:
      row.state === "waiting"
        ? ("asked" as const)
        : row.state === "fulfilled"
          ? ("connected" as const)
          : ("declined" as const),
    service: svc?.title ?? row.service,
    ...(row.asker_id ? { asker: row.asker_id } : {}),
    ...(row.state === "fulfilled" && row.decided_by ? { connectedBy: row.decided_by } : {}),
    ...(row.thread_id ? { threadId: row.thread_id } : {}),
    ...(row.requester_kind === "agent" ? { agentId: row.requester_id } : {}),
    ...(row.decided_at !== null ? { answeredAt: row.decided_at } : {}),
  };
}

/**
 * The Vault asks this before it erases a key (vault.item.discard_new): is this item the one key this person's own card saved in its open try, before any connection was made from it? A person only, for their own
 * request only. Nothing else is ever erased: not an agent's call, not another request's item, not a key a connection already uses.
 */
export async function connectMayDiscard(ctx: VaultReqCtx, input: { requestId: string; itemId: string }) {
  personOnly(ctx);
  const { row } = visible(ctx, input.requestId);
  if (!row.service || !row.try_item || row.try_item !== input.itemId)
    raise(ctx.trace.traceId, "permission.no_grant", "Only the key this card just saved can be taken back.");
  return { ok: true };
}

/** The person may not connect this service: ask an admin, by name. The card then says Asked and finishes by itself when the admin connects it. */
export async function connectAskAdmin(ctx: VaultReqCtx, input: { requestId: string; admin?: string }) {
  personOnly(ctx);
  const trace = ctx.trace.traceId;
  const { row, asRequester } = visible(ctx, input.requestId);
  const me = personOf(ctx);
  if (!row.service || !asRequester || !me)
    raise(trace, "permission.no_grant", "Only the person this was asked for can ask an admin.");
  if (row.state !== "waiting") raise(trace, "validation.precondition_failed", "This card is closed.");
  const admins = (await adminsOf(ctx)).filter((a) => a !== me);
  if (row.phase === "asked" && row.admin_id && admins.includes(row.admin_id)) return { card: await cardOf(ctx, row.id) };
  const svc = (await serviceOf(ctx, row.service))!;
  const pick = input.admin && admins.includes(input.admin) ? input.admin : admins[0];
  if (!pick) raise(trace, "validation.precondition_failed", "Nobody can connect this service here.");
  const block = blockOf(row, ctx, row.thread_id ?? "");
  const made = asRow(
    await ctx.call("tasks.create", {
      kind: "unblock",
      title: `Connect ${svc.title}`,
      summary: block.data.reason,
      why: `Connect ${svc.title} and your agent carries on.`,
      ...(row.thread_id ? { notes: { thread: row.thread_id } } : {}),
      assigned: { kind: "person", id: pick },
      source: { kind: "manual", id: row.id },
      blocks: [block],
      actions: [{ key: "cannot", label: TERMS.later.screen, note: "optional" }],
      idempotencyKey: `${row.id}:${pick}`,
    }),
  );
  const taskId = strOf(asRow(made?.["task"])?.["id"]);
  if (!taskId) raise(trace, "internal.unexpected", "The ask was not sent.");
  ctx.db.run(
    `UPDATE ${TABLE} SET phase = ?, admin_id = ?, admin_asked_at = ?, managers_json = ?, task_ids_json = ?, reasons_json = ? WHERE id = ?`,
    "asked",
    pick,
    ctx.now(),
    JSON.stringify([...new Set([pick, ...admins])]),
    // the ask of someone who can no longer act stays on the list, so it closes with this one
    JSON.stringify([...new Set([...idsOf(row.task_ids_json), taskId])]),
    JSON.stringify({ ...reasonsOf(row), [pick]: block.data.reason }),
    row.id,
  );
  return { card: await cardOf(ctx, row.id) };
}

/** Not now was pressed earlier; the person opens the card again. */
export async function connectReopen(ctx: VaultReqCtx, input: { requestId: string }) {
  personOnly(ctx);
  const trace = ctx.trace.traceId;
  const { row, asRequester } = visible(ctx, input.requestId);
  if (!row.service || !asRequester)
    raise(trace, "permission.no_grant", "Only the person this was asked for can open it again.");
  if (row.state === "waiting") return { card: await cardOf(ctx, row.id) };
  if (row.state !== "declined") raise(trace, "validation.precondition_failed", "This card cannot be opened again.");
  ctx.db.run(`UPDATE ${TABLE} SET state = ?, phase = ?, decided_at = ? WHERE id = ?`, "waiting", null, null, row.id);
  return { card: await cardOf(ctx, row.id) };
}

/** Disconnect: the connection goes, the key stays in the Vault, and the card folds to Not connected. */
export async function connectDisconnect(ctx: VaultReqCtx, input: { requestId: string }) {
  personOnly(ctx);
  const trace = ctx.trace.traceId;
  const { row, asRequester, asManager } = visible(ctx, input.requestId);
  if (!row.service || !(asRequester || asManager))
    raise(trace, "permission.no_grant", "This is not yours to disconnect.");
  if (row.state !== "fulfilled" || !row.connection_id)
    raise(trace, "validation.precondition_failed", "This service is not connected through this card.");
  await ctx.call("connections.delete", {
    connectionId: row.connection_id,
    idempotencyKey: `${row.id}:disconnect:${ctx.now()}`,
  });
  // the key stays in Mine, but its stamp goes: the card never offers it back, so the next card is a clean one
  if (row.item_id)
    for (const r of ctx.db.all(`SELECT * FROM ${TABLE} WHERE service = ?`, row.service) as RequestRow[]) {
      const left = stampsOf(r).filter((x) => x.item !== row.item_id);
      if (left.length !== stampsOf(r).length)
        ctx.db.run(`UPDATE ${TABLE} SET saved_json = ? WHERE id = ?`, JSON.stringify(left), r.id);
    }
  ctx.db.run(
    `UPDATE ${TABLE} SET state = ?, phase = ?, connection_id = ?, tested = ? WHERE id = ?`,
    "declined",
    "disconnected",
    null,
    null,
    row.id,
  );
  return { card: await cardOf(ctx, row.id) };
}
