// huddles store: the room of a thread that is being spoken in, and the people, agents and guests in it. Rows only; no audio, no transcript, no network (see manifests/huddles.ts).
import { fail } from "../../host/src/routes/errors.ts";

export interface HuddlesDb {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface HuddlesCtx {
  space: string;
  depth?: number | undefined;
  forwarded?: boolean | undefined;
  principal: { kind: "person" | "agent" | "actor" | "service"; id: string };
  actingFor?: string | undefined;
  /** the chat this call is made from, when it is made from one (an agent's turn) */
  thread?: string | undefined;
  trace: { traceId: string };
  now(): number;
  db: HuddlesDb;
  emit(
    name: string,
    subject: string,
    payload: unknown,
    opts?: { vis?: "space" | "participants" | "owner" | "private" },
  ): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  /** ctx.seal: bytes sealed under a key of the Space, by scope */
  seal: { seal(v: Uint8Array, scope: string): unknown; unseal(s: unknown): Uint8Array };
  authorize(
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string },
  ): { effect: string };
  log: {
    info(msg: string, attrs?: Record<string, unknown>): void;
    warn(msg: string, attrs?: Record<string, unknown>): void;
  };
}

/** The host's half: the live socket. Frames are ephemeral (never stored, never replayed): audio of an agent's voice, a cut, and the offers and answers of the peers. */
export interface HuddlesHost {
  /** Send one frame to every open socket of these people. Returns how many sockets got it. */
  publish(ctx: Pick<HuddlesCtx, "trace" | "space">, to: readonly string[], frame: Record<string, unknown>): number;
  /** May this person open this chat, asked by the host itself. Someone suspended or removed may not. */
  mayOpen(person: string, threadId: string): Promise<boolean>;
  /** Every agent of the Space, whoever is asking: an agent has one name and one voice for everybody in a room. */
  agents(): Promise<Array<{ id: string; name: string; voice?: string }>>;
  /** A line in a chat in this person's name, for what the room does after they are gone. */
  postAs(personId: string, threadId: string, body: string, idempotencyKey: string): Promise<void>;
  /** The address people reach this Space at, for a guest's link; null when the Space has none a guest could use. */
  publicBase?(): Promise<string | null>;
  /** End a guest's open stream now: their link was replaced, ran out, or the huddle is over. */
  dropGuest?(ctx: Pick<HuddlesCtx, "trace" | "space">, key: string): void;
  /** The Space's own TURN credentials for one person in one huddle; null when there is no relay to give. */
  ice?(ctx: Pick<HuddlesCtx, "trace" | "space">, o: { huddleId: string; who: string }): Promise<{ servers: Array<{ urls: string[]; username: string; credential: string }>; ttl: number } | null>;
}
let host: HuddlesHost | null = null;
export function setHuddlesHost(h: HuddlesHost | null): void {
  host = h;
}
/** The live socket if the host gave one: a frame that only tells devices to stop what they play is not worth failing a call over. */
export const maybeLive = (): HuddlesHost | null => host;
export function needLive(ctx: Pick<HuddlesCtx, "trace">): HuddlesHost {
  if (!host) throw fail("internal.unavailable", ctx.trace.traceId, { message: "Huddles are not set up on this server." });
  return host;
}

export type PartyKind = "person" | "agent" | "outside";
export type PartyState = "invited" | "in" | "left";
export interface PartyRec {
  who: string;
  kind: PartyKind;
  name?: string;
  contact?: string;
  via: string;
  muted: boolean;
  speaking: boolean;
  state: PartyState;
  broughtBy?: string;
  joinedAt?: number;
  leftAt?: number;
  /** sha-256 of the guest link's token, and when the link stops working; never the token */
  tokenHash?: string;
  tokenUntil?: number;
  /** how many times this guest was brought: each is a new link */
  serial?: number;
}
export interface HuddleRec {
  id: string;
  thread: string;
  state: "live" | "ended";
  startedBy: string;
  startedAt: number;
  endedAt?: number;
  endReason?: "empty" | "ended";
  floor?: string;
  /** when an agent's audio will have finished playing; the floor is its until then */
  floorUntil?: number;
  /** characters agents have spoken in this huddle */
  spokenChars?: number;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

export function huddleOf(r: Row): HuddleRec {
  const out: HuddleRec = {
    id: String(r["id"]),
    thread: String(r["thread"]),
    state: r["state"] === "ended" ? "ended" : "live",
    startedBy: String(r["startedBy"]),
    startedAt: Number(r["startedAt"]),
  };
  const endedAt = num(r["endedAt"]);
  if (endedAt !== undefined) out.endedAt = endedAt;
  const reason = str(r["endReason"]);
  if (reason === "empty" || reason === "ended") out.endReason = reason;
  const floor = str(r["floor"]);
  if (floor !== undefined) out.floor = floor;
  const until = num(r["floorUntil"]);
  if (until !== undefined) out.floorUntil = until;
  const spoken = num(r["spokenChars"]);
  if (spoken !== undefined) out.spokenChars = spoken;
  return out;
}

export function partyOf(r: Row): PartyRec {
  const p: PartyRec = {
    who: String(r["who"]),
    kind: r["kind"] === "agent" ? "agent" : r["kind"] === "outside" ? "outside" : "person",
    via: String(r["via"]),
    muted: Number(r["muted"]) === 1,
    speaking: Number(r["speaking"]) === 1,
    state: r["state"] === "left" ? "left" : r["state"] === "invited" ? "invited" : "in",
    serial: num(r["serial"]) ?? 0,
  };
  for (const [k, v] of [
    ["name", str(r["name"])],
    ["contact", str(r["contact"])],
    ["broughtBy", str(r["broughtBy"])],
    ["tokenHash", str(r["tokenHash"])],
  ] as const)
    if (v !== undefined) (p as unknown as Row)[k] = v;
  const j = num(r["joinedAt"]);
  const l = num(r["leftAt"]);
  const tu = num(r["tokenUntil"]);
  if (tu !== undefined) p.tokenUntil = tu;
  if (j !== undefined) p.joinedAt = j;
  if (l !== undefined) p.leftAt = l;
  return p;
}

export function huddleById(db: HuddlesDb, id: string): HuddleRec | undefined {
  const r = db.all('SELECT * FROM "huddles_huddle" WHERE "id" = ?', id)[0] as Row | undefined;
  return r ? huddleOf(r) : undefined;
}
export function liveOfThread(db: HuddlesDb, thread: string): HuddleRec | undefined {
  const r = db.all('SELECT * FROM "huddles_huddle" WHERE "thread" = ? AND "state" = ? ORDER BY "startedAt" DESC', thread, "live")[0] as
    | Row
    | undefined;
  return r ? huddleOf(r) : undefined;
}
export function liveHuddles(db: HuddlesDb): HuddleRec[] {
  return (db.all('SELECT * FROM "huddles_huddle" WHERE "state" = ?', "live") as Row[]).map(huddleOf);
}
export function partiesOf(db: HuddlesDb, huddle: string): PartyRec[] {
  return (db.all('SELECT * FROM "huddles_party" WHERE "huddle" = ? ORDER BY "joinedAt", "who"', huddle) as Row[]).map(partyOf);
}
export function partyByToken(db: HuddlesDb, tokenHash: string): { huddle: string; party: PartyRec } | undefined {
  const r = db.all('SELECT * FROM "huddles_party" WHERE "tokenHash" = ?', tokenHash)[0] as Row | undefined;
  return r ? { huddle: String(r["huddle"]), party: partyOf(r) } : undefined;
}
export function partyBy(db: HuddlesDb, huddle: string, who: string): PartyRec | undefined {
  const r = db.all('SELECT * FROM "huddles_party" WHERE "huddle" = ? AND "who" = ?', huddle, who)[0] as Row | undefined;
  return r ? partyOf(r) : undefined;
}

export function insertHuddle(db: HuddlesDb, h: HuddleRec): void {
  db.run(
    'INSERT INTO "huddles_huddle" ("id", "thread", "state", "startedBy", "startedAt") VALUES (?, ?, ?, ?, ?)',
    h.id,
    h.thread,
    h.state,
    h.startedBy,
    h.startedAt,
  );
}
export function upsertParty(db: HuddlesDb, huddle: string, p: PartyRec): void {
  db.run(
    `INSERT INTO "huddles_party" ("huddle", "who", "kind", "name", "contact", "via", "muted", "speaking", "state", "broughtBy", "joinedAt", "leftAt", "tokenHash", "tokenUntil", "serial")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT("huddle", "who") DO UPDATE SET "kind" = excluded."kind", "name" = excluded."name", "contact" = excluded."contact", "via" = excluded."via",
       "muted" = excluded."muted", "speaking" = excluded."speaking", "state" = excluded."state", "broughtBy" = excluded."broughtBy", "joinedAt" = excluded."joinedAt", "leftAt" = excluded."leftAt",
       "tokenHash" = excluded."tokenHash", "tokenUntil" = excluded."tokenUntil", "serial" = excluded."serial"`,
    huddle,
    p.who,
    p.kind,
    p.name ?? null,
    p.contact ?? null,
    p.via,
    p.muted ? 1 : 0,
    p.speaking ? 1 : 0,
    p.state,
    p.broughtBy ?? null,
    p.joinedAt ?? null,
    p.leftAt ?? null,
    p.tokenHash ?? null,
    p.tokenUntil ?? null,
    p.serial ?? 0,
  );
}
export function setFloor(db: HuddlesDb, huddle: string, who: string | null, until?: number): void {
  db.run('UPDATE "huddles_huddle" SET "floor" = ?, "floorUntil" = ? WHERE "id" = ?', who, who === null ? null : (until ?? null), huddle);
}
export function addSpoken(db: HuddlesDb, huddle: string, n: number): void {
  db.run('UPDATE "huddles_huddle" SET "spokenChars" = "spokenChars" + ? WHERE "id" = ?', n, huddle);
}
export function endHuddle(db: HuddlesDb, huddle: string, now: number, reason: "empty" | "ended"): void {
  db.run(
    'UPDATE "huddles_huddle" SET "state" = ?, "endedAt" = ?, "endReason" = ?, "floor" = NULL, "floorUntil" = NULL WHERE "id" = ?',
    "ended",
    now,
    reason,
    huddle,
  );
}

/** What a caller sees of a party. A guest's contact stays in the table. */
export function partyOut(p: PartyRec): Record<string, unknown> {
  return {
    who: p.who,
    kind: p.kind,
    ...(p.name !== undefined ? { name: p.name } : {}),
    muted: p.muted,
    speaking: p.speaking,
    state: p.state,
    ...(p.broughtBy !== undefined ? { broughtBy: p.broughtBy } : {}),
    ...(p.joinedAt !== undefined ? { joinedAt: p.joinedAt } : {}),
    ...(p.leftAt !== undefined ? { leftAt: p.leftAt } : {}),
  };
}
/** The huddle as a caller reads it. An agent whose audio has finished playing no longer holds the floor, even if no call has come yet to say so. */
export function huddleOut(db: HuddlesDb, h: HuddleRec, now: number): Record<string, unknown> {
  const over = h.floor !== undefined && h.floorUntil !== undefined && h.floorUntil <= now;
  const floor = over ? undefined : h.floor;
  return {
    huddleId: h.id,
    threadId: h.thread,
    state: h.state,
    startedBy: h.startedBy,
    startedAt: h.startedAt,
    ...(h.endedAt !== undefined ? { endedAt: h.endedAt } : {}),
    ...(h.endReason !== undefined ? { endReason: h.endReason } : {}),
    ...(floor !== undefined ? { floor } : {}),
    parties: partiesOf(db, h.id).map((p) => partyOut(over && p.who === h.floor ? { ...p, speaking: false } : p)),
  };
}

export function refuse(ctx: Pick<HuddlesCtx, "trace">, code: "validation.not_found" | "validation.precondition_failed" | "permission.no_grant", message: string, reason?: string): never {
  throw fail(code, ctx.trace.traceId, { message, ...(reason ? { details: { reason } } : {}) });
}

export function markHeard(db: HuddlesDb, huddle: string, at: number): void {
  db.run('UPDATE "huddles_huddle" SET "heard" = "heard" + 1, "heardAt" = ? WHERE "id" = ?', at, huddle);
}
export function heardCount(db: HuddlesDb, huddle: string): number {
  return Number((db.all('SELECT "heard" FROM "huddles_huddle" WHERE "id" = ?', huddle)[0] as Row | undefined)?.["heard"] ?? 0);
}
export function markSaid(db: HuddlesDb, huddle: string, who: string, at: number): void {
  db.run('UPDATE "huddles_party" SET "saidAt" = ? WHERE "huddle" = ? AND "who" = ?', at, huddle, who);
}
export function spokeSinceHeard(db: HuddlesDb, huddle: string, who: string): boolean {
  const said = num((db.all('SELECT "saidAt" FROM "huddles_party" WHERE "huddle" = ? AND "who" = ?', huddle, who)[0] as Row | undefined)?.["saidAt"]);
  const heard = num((db.all('SELECT "heardAt" FROM "huddles_huddle" WHERE "id" = ?', huddle)[0] as Row | undefined)?.["heardAt"]);
  return said !== undefined && (heard === undefined || said >= heard);
}
/** A reading that failed was not heard: it can be asked for again. */
export function unmarkVoiced(db: HuddlesDb, huddle: string, message: string): void {
  db.run('DELETE FROM "huddles_voiced" WHERE "message" = ? AND "huddle" = ?', message, huddle);
}
/** True the first time only: a reply is read aloud once, whoever asks. */
export function markVoiced(db: HuddlesDb, huddle: string, message: string, at: number): boolean {
  return db.run('INSERT OR IGNORE INTO "huddles_voiced" ("message", "huddle", "at") VALUES (?, ?, ?)', message, huddle, at).changes === 1;
}
