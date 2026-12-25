// Talk (lib/talk.ts): a person's choices, the keys and the session. What covers a person: their own key, else the Space key while it is on, else nothing and the first-press sheet asks.
// DECISION: a key is validated before anything is written, with the same grant Talk makes every time. A key that fails is never stored.
// DECISION: talk.session mints from the Space key through the host with no asker, so it reads a Shared item with no grant to the member. That is what keeps the key Restricted: members never need Use on it.
import { mintId } from "../../../lib/ids.ts";
import { chargeTool, priceMicros } from "../../../lib/tool-prices.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { VOICE_FOLDER } from "../../../lib/company-keys.ts";
import { isSpeechCall } from "../../../lib/trust.ts";
import { SPEECH_MAX_SENTENCE, SPEECH_VOICES, pcmMs, sentences, toBase64, voiceFor, voicesFor } from "../../../lib/speech.ts";
import { spaceVoiceRoom } from "../../../lib/voice-budget.ts";
import { boostTerms, talkProvider } from "../../../lib/talk.ts";
import type { TalkProvider } from "../../../lib/talk.ts";
import {
  catalog,
  dropSpace,
  needHost,
  ownKeyCount,
  prefsOf,
  putPick,
  putPrefs,
  putSpace,
  spaceOf,
  spaceProviders,
} from "../projections.ts";
import type { Prefs, SpaceKey, TalkCtx } from "../projections.ts";

type Item = { id: string; name: string; handle: string; scope: string; owner: string; folderId?: string };
type Row = Record<string, unknown>;
type Field = { key: string; value: string; secret?: boolean };

const MINE_FOLDER = "Accounts";

const refuse = (ctx: Pick<TalkCtx, "trace">, message: string, reason?: string): never => {
  throw fail("validation.precondition_failed", ctx.trace.traceId, {
    message,
    ...(reason ? { details: { reason } } : {}),
  });
};
const bad = (ctx: Pick<TalkCtx, "trace">, message: string): never => {
  throw fail("validation.bad_input", ctx.trace.traceId, { message });
};

/** The person a call is about: the person, or the person an agent acts for. */
function who(ctx: TalkCtx): string {
  if (ctx.principal.kind === "person") return ctx.principal.id;
  if ((ctx.principal.kind === "agent" || ctx.principal.kind === "actor") && ctx.actingFor) return ctx.actingFor;
  throw fail("auth.unauthenticated", ctx.trace.traceId);
}
/** Keys and sessions are a person's press. */
function personOnly(ctx: TalkCtx): string {
  if (ctx.principal.kind !== "person")
    throw fail("permission.no_grant", ctx.trace.traceId, {
      message: "A person adds a key and opens Talk, never an agent. Post the key card instead.",
    });
  return ctx.principal.id;
}
function providerOf(ctx: TalkCtx, key: string): TalkProvider {
  const p = talkProvider(key);
  if (!p) return bad(ctx, "That voice provider is not known. Vyre has Deepgram and ElevenLabs.");
  return p;
}
function keyFrom(ctx: TalkCtx, p: TalkProvider, fields: readonly Field[]): string {
  const value = fields.find((f) => f.key === p.keyField)?.value.trim();
  if (!value) return bad(ctx, "Paste the key.");
  return value;
}
const mayManage = (ctx: TalkCtx): boolean =>
  ctx.authorize({ perm: "policy.manage", level: "view" }, { type: "space", id: ctx.space }).effect === "allow";

/** The person's own key in the Vault. Only they can list it; an agent acting for them learns of it from the row a press left. */
async function ownItem(ctx: TalkCtx, p: TalkProvider): Promise<Item | null> {
  if (ctx.principal.kind !== "person") return null;
  const out = (await ctx.call("vault.items.list", { section: "personal", kind: "api_key", q: p.keyName })) as {
    items?: Item[];
  };
  return out.items?.find((i) => i.name === p.keyName && i.scope === "mine" && i.owner === ctx.principal.id) ?? null;
}
async function mineFolder(ctx: TalkCtx, idem: string): Promise<string> {
  const list = (await ctx.call("vault.folders.list", { scope: "mine" })) as { folders: { id: string; name: string }[] };
  const have = list.folders.find((f) => f.name === MINE_FOLDER) ?? list.folders[0];
  if (have) return have.id;
  return (
    (await ctx.call("vault.folders.create", {
      name: MINE_FOLDER,
      scope: "mine",
      idempotencyKey: `${idem}:folder`,
    })) as { folder: { id: string } }
  ).folder.id;
}

async function statusFor(ctx: TalkCtx, person: string, prefs: Prefs): Promise<Row> {
  const p = providerOf(ctx, prefs.provider);
  const own = (await ownItem(ctx, p)) !== null || (ctx.principal.kind !== "person" && prefs.keyItem !== null);
  const space = spaceOf(ctx);
  const spaceOn = space?.on === true;
  return {
    on: prefs.on,
    provider: prefs.provider,
    language: prefs.language,
    model: prefs.model,
    source: own ? "own" : spaceOn ? "space" : "none",
    spaceOn,
    speaks: spaceOf(ctx, "elevenlabs")?.on === true,
    mayManage: mayManage(ctx),
    providers: catalog(),
  };
}
function spaceOut(ctx: TalkCtx, s: SpaceKey | null): Row {
  const people = ownKeyCount(ctx);
  if (!s) return { set: false, on: false, peopleOwnKey: people, keyed: [] };
  return {
    set: true,
    on: s.on,
    provider: s.provider,
    itemId: s.keyItem,
    setBy: s.setBy,
    checkedAt: s.checkedAt,
    state: s.state,
    peopleOwnKey: people,
    keyed: spaceProviders(ctx),
  };
}

// ---- a person

export async function status(ctx: TalkCtx, _i: Record<string, never>) {
  const person = who(ctx);
  return statusFor(ctx, person, prefsOf(ctx, person));
}

export async function configure(
  ctx: TalkCtx,
  i: { on?: boolean; provider?: string; language?: string; model?: string },
) {
  const person = who(ctx);
  const was = prefsOf(ctx, person);
  const p = providerOf(ctx, i.provider ?? was.provider);
  const language = i.language ?? (i.provider ? p.defaultLanguage : was.language);
  const model = i.model ?? (i.provider ? p.defaultModel : was.model);
  if (!p.languages.some((l) => l.id === language))
    bad(ctx, `${p.name} does not offer that language here. It offers ${p.languages.map((l) => l.label).join(", ")}.`);
  if (!p.models.some((m) => m.id === model))
    bad(ctx, `${p.name} does not offer that model. It offers ${p.models.map((m) => m.label).join(", ")}.`);
  const next: Prefs = { ...was, on: i.on ?? was.on, provider: p.key, language, model };
  putPrefs(ctx, person, next);
  ctx.emit(
    "talk.configured",
    `entity/${person}`,
    { person, on: next.on, provider: next.provider, language: next.language, model: next.model, by: ctx.principal.id },
    { vis: "participants" },
  );
  return statusFor(ctx, person, next);
}

export async function connect(ctx: TalkCtx, i: { provider: string; fields: Field[]; idempotencyKey: string }) {
  const person = personOnly(ctx);
  const p = providerOf(ctx, i.provider);
  const value = keyFrom(ctx, p, i.fields);
  await needHost(ctx).check(ctx, { provider: p.key, apiKey: value });
  const field = { key: p.keyField, value, secret: true };
  const have = await ownItem(ctx, p);
  const item =
    have ??
    (
      (await ctx.call("vault.item.put", {
        folderId: await mineFolder(ctx, i.idempotencyKey),
        name: p.keyName,
        kind: "api_key",
        fields: [field],
        idempotencyKey: `${i.idempotencyKey}:item`,
      })) as { item: Item }
    ).item;
  if (have) await ctx.call("vault.item.update", { itemId: have.id, fieldsSet: [field] });
  const prefs: Prefs = { ...prefsOf(ctx, person), on: true, provider: p.key, keyItem: item.id };
  putPrefs(ctx, person, prefs);
  ctx.emit(
    "talk.connected",
    `entity/${p.key}`,
    { scope: "mine", provider: p.key, by: person },
    { vis: "participants" },
  );
  return statusFor(ctx, person, prefs);
}

export async function disconnect(ctx: TalkCtx, _i: Record<string, never>) {
  const person = personOnly(ctx);
  const was = prefsOf(ctx, person);
  const p = providerOf(ctx, was.provider);
  const item = await ownItem(ctx, p);
  if (item) await ctx.call("vault.item.delete", { itemId: item.id });
  const prefs: Prefs = { ...was, keyItem: null };
  putPrefs(ctx, person, prefs);
  ctx.emit(
    "talk.disconnected",
    `entity/${p.key}`,
    { scope: "mine", provider: p.key, by: person },
    { vis: "participants" },
  );
  return statusFor(ctx, person, prefs);
}

export async function session(ctx: TalkCtx, _i: Record<string, never>) {
  const person = personOnly(ctx);
  const prefs = prefsOf(ctx, person);
  if (!prefs.on) refuse(ctx, "Talk is off. Turn it on in Settings, AI, Voice.", "off");
  const mine = providerOf(ctx, prefs.provider);
  const own = await ownItem(ctx, mine);
  const space = spaceOf(ctx);
  if (!own && !space?.on) refuse(ctx, "Talk needs a key.", "no_key");
  // a person's own key is for the provider they chose; the Space key is for the provider the Space chose, and the person's model and language count only when it is the same one
  const p = own ? mine : providerOf(ctx, space!.provider);
  const model = p.key === prefs.provider ? prefs.model : p.defaultModel;
  const language = p.key === prefs.provider ? prefs.language : p.defaultLanguage;
  // the person's own use is a use of their item; a Space use is the audit row of this call, with no grant on the item
  const used = own
    ? ((await ctx.call("vault.use", { item: own.id, fields: [p.keyField], purpose: "Talk" })) as { handle: string })
    : null;
  const minted = own
    ? await needHost(ctx).mint(ctx, {
        provider: p.key,
        handle: `${used!.handle}.${p.keyField}`,
        asker: person,
        own: true,
      })
    : await needHost(ctx).mint(ctx, { provider: p.key, handle: `${space!.handle}.${p.keyField}`, own: false });
  const socket = p.socket({ model, language, token: minted.token, terms: await termsFor(ctx) });
  // what this person left open before (a page that never said it was over) ends now, as of this mint
  for (const left of ctx.db.all(`SELECT * FROM talk_session WHERE "person" = ? AND "endedAt" IS NULL`, person) as Row[]) await closeSession(ctx, left, ctx.now());
  // the session is written down so its minutes can be counted when the page closes it (sessionEnd)
  const sessionId = mintId("b", ctx.now());
  ctx.db.run(
    `INSERT OR REPLACE INTO talk_session ("id", "person", "provider", "source", "threadId", "startedAt", "endedAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    sessionId,
    person,
    p.key,
    own ? "own" : "space",
    ctx.thread ?? null,
    ctx.now(),
    null,
  );
  return {
    sessionId,
    provider: p.key,
    url: socket.url,
    protocols: socket.protocols,
    ...(socket.context ? { context: socket.context } : {}),
    source: own ? "own" : "space",
    expiresIn: Math.max(1, Math.round(minted.expiresIn)),
  };
}

/** A socket stays open at most this long however the page closes it: a token is for one socket and a person does not talk for hours. */
const MAX_SESSION_MINUTES = 60;

/** Ends a Talk session as of `endAt` and counts its minutes (at least one, at most MAX_SESSION_MINUTES) at the provider's list price, once, in the chat it was opened from. */
async function closeSession(ctx: TalkCtx, row: Row, endAt: number, billMinutes?: number): Promise<{ minutes: number; recorded: boolean }> {
  ctx.db.run(
    `INSERT OR REPLACE INTO talk_session ("id", "person", "provider", "source", "threadId", "startedAt", "endedAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    row["id"],
    row["person"],
    row["provider"],
    row["source"],
    row["threadId"],
    row["startedAt"],
    endAt,
  );
  const minutes = billMinutes ?? Math.min(MAX_SESSION_MINUTES, Math.max(1, Math.ceil((endAt - Number(row["startedAt"])) / 60_000)));
  const thread = typeof row["threadId"] === "string" ? (row["threadId"] as string) : undefined;
  const provider = String(row["provider"]);
  const recorded = await chargeTool(
    { call: (cap, input) => ctx.call(cap, input), thread, person: String(row["person"]), log: (ctx as { log?: { warn(m: string, a?: Record<string, unknown>): void } }).log },
    `talk:${provider}`,
    priceMicros(`${provider}_talk`, minutes),
    true,
    `talk:${String(row["id"])}`,
  );
  return { minutes, recorded };
}

/** The page closed a Talk session: its minutes, counted by the server from the session's start, once, only for the person who opened it. */
export async function sessionEnd(ctx: TalkCtx, i: { sessionId: string }) {
  const person = personOnly(ctx);
  const found = ctx.db.all(`SELECT * FROM talk_session WHERE "id" = ?`, i.sessionId)[0] as Row | undefined;
  const row = found && found["person"] === person ? found : undefined;
  if (!row) refuse(ctx, "There is no such Talk session.", "not_found");
  if (row!["endedAt"] !== null) return { minutes: 0, recorded: false };
  return closeSession(ctx, row!, ctx.now());
}

/** A session still open after this long is closed by the sweep: the page did not say it was over. */
const SWEEP_AFTER_MS = 60 * 60_000;

/**
 * Closes what the page did not: a session open for an hour is closed and billed at the cap, 60 minutes (how long it ran is not known, so the larger figure), and a closed one a week old is dropped.
 * Opening a new session closes the person's earlier open ones at that moment, billed up to that new mint (session above).
 */
export async function sweepSessions(ctx: TalkCtx): Promise<number> {
  const at = ctx.now();
  const open = ctx.db.all(`SELECT * FROM talk_session WHERE "endedAt" IS NULL AND "startedAt" <= ?`, at - SWEEP_AFTER_MS) as Row[];
  // how long it really ran is not known, so the larger figure is billed: the cap
  for (const row of open) await closeSession(ctx, row, Number(row["startedAt"]) + MAX_SESSION_MINUTES * 60_000, MAX_SESSION_MINUTES);
  ctx.db.run(`DELETE FROM talk_session WHERE "endedAt" IS NOT NULL AND "endedAt" < ?`, at - 7 * 24 * 3_600_000);
  return open.length;
}

/** The words a provider mishears most: Vyre, the Space's name, and the names of its agents and people. Read as the person asking, so only what they may see; a read that fails leaves its words out and the session goes on. */
async function termsFor(ctx: TalkCtx): Promise<string[]> {
  const ask = async <T>(cap: string, input: unknown): Promise<T | null> => {
    try {
      return (await ctx.call(cap, input)) as T;
    } catch {
      return null;
    }
  };
  const [space, principals] = await Promise.all([
    ask<{ space?: { name?: string } }>("spaces.get", {}),
    ask<{ principals?: { kind: string; name: string; private?: boolean }[] }>("access.principals.list", {
      status: "active",
    }),
  ]);
  const named = (kind: string): string[] =>
    (principals?.principals ?? []).filter((x) => x.kind === kind && x.private !== true).map((x) => x.name);
  return boostTerms({ product: "Vyre", space: space?.space?.name, agents: named("agent"), people: named("person") });
}

export async function askKey(ctx: TalkCtx, i: { scope?: "mine" | "space"; provider?: string }) {
  who(ctx);
  if (!ctx.thread) refuse(ctx, "The key card goes in a chat. Ask in a chat, or press the mic.");
  const p = providerOf(ctx, i.provider ?? prefsOf(ctx, who(ctx)).provider);
  const scope = i.scope ?? "mine";
  await ctx.call("chat.post", {
    threadId: ctx.thread,
    body: "",
    blocks: [{ type: "talk_key", v: 1, data: { provider: p.key, scope } }],
    idempotencyKey: `talk-key:${ctx.thread}:${scope}:${ctx.now()}`,
  });
  return { ok: true };
}

// ---- the Space

export async function spaceStatus(ctx: TalkCtx, _i: Record<string, never>) {
  return spaceOut(ctx, spaceOf(ctx));
}

const label = (ctx: TalkCtx, type: "vault_folder" | "vault_item", id: string): Promise<unknown> =>
  ctx.call("access.labels.set", { resource: { type, id }, label: "restricted" });

/** The Restricted Shared folder the Space key lives in. A Member's role carries Edit over the Space, so the label is what keeps the key from them, before and after the value goes in. */
async function spaceFolder(ctx: TalkCtx, idem: string): Promise<string> {
  const list = (await ctx.call("vault.folders.list", { scope: "shared" })) as {
    folders: { id: string; name: string }[];
  };
  const id =
    list.folders.find((f) => f.name === VOICE_FOLDER)?.id ??
    (
      (await ctx.call("vault.folders.create", {
        name: VOICE_FOLDER,
        scope: "shared",
        idempotencyKey: `${idem}:folder`,
      })) as { folder: { id: string } }
    ).folder.id;
  await label(ctx, "vault_folder", id);
  return id;
}

export async function spaceConnect(ctx: TalkCtx, i: { provider: string; fields: Field[]; idempotencyKey: string }) {
  const person = personOnly(ctx);
  const p = providerOf(ctx, i.provider);
  const value = keyFrom(ctx, p, i.fields);
  await needHost(ctx).check(ctx, { provider: p.key, apiKey: value });
  const field = { key: p.keyField, value, secret: true };
  const was = spaceOf(ctx, p.key);
  let item: { id: string; handle: string };
  if (was) {
    await ctx.call("vault.item.update", { itemId: was.keyItem, fieldsSet: [field] });
    item = { id: was.keyItem, handle: was.handle };
  } else {
    const folderId = await spaceFolder(ctx, i.idempotencyKey);
    item = (
      (await ctx.call("vault.item.put", {
        folderId,
        name: p.spaceKeyName,
        kind: "api_key",
        fields: [field],
        spaceOnly: true,
        idempotencyKey: `${i.idempotencyKey}:item`,
      })) as { item: Item }
    ).item;
    await label(ctx, "vault_item", item.id);
  }
  const next: SpaceKey = {
    on: true,
    provider: p.key,
    keyItem: item.id,
    handle: item.handle,
    setBy: person,
    checkedAt: ctx.now(),
    state: "ok",
  };
  putSpace(ctx, next);
  ctx.emit(
    "talk.connected",
    `entity/${p.key}`,
    { scope: "space", provider: p.key, by: person },
    { vis: "participants" },
  );
  ctx.emit("talk.space_changed", `entity/${person}`, { on: true, by: person });
  return spaceOut(ctx, next);
}

export async function spaceConfigure(ctx: TalkCtx, i: { on?: boolean; provider?: string }) {
  const was = spaceOf(ctx);
  if (!was) return refuse(ctx, "Add a key first. An admin adds it in Console, Voice.");
  if (i.on === undefined && i.provider === undefined) bad(ctx, "Say what to change: on or off, or which provider.");
  const provider = i.provider === undefined ? was.provider : providerOf(ctx, i.provider).key;
  const keyed = spaceOf(ctx, provider);
  if (!keyed) return refuse(ctx, `Add a ${providerOf(ctx, provider).name} key first, then pick it.`, "no_key");
  const on = i.on ?? was.on;
  putPick(ctx, provider, on);
  const next: SpaceKey = { ...keyed, on };
  ctx.emit("talk.space_changed", `entity/${ctx.principal.id}`, { on, by: ctx.principal.id });
  return spaceOut(ctx, next);
}

export async function spaceCheck(ctx: TalkCtx, _i: Record<string, never>) {
  const was = spaceOf(ctx);
  if (!was) return refuse(ctx, "No Space key to check.");
  let state: SpaceKey["state"] = "ok";
  // a real probe of the chosen provider with the Space's key from the Vault: a grant that lives one second, thrown away
  try {
    await needHost(ctx).mint(ctx, {
      provider: was.provider,
      handle: `${was.handle}.${providerOf(ctx, was.provider).keyField}`,
      own: false,
      ttl: 1,
    });
  } catch (e) {
    if ((e as { error?: { code?: string } }).error?.code !== "provider.auth_failed") throw e;
    state = "failing";
  }
  const next: SpaceKey = { ...was, checkedAt: ctx.now(), state };
  putSpace(ctx, next);
  ctx.emit("talk.space_checked", `entity/${state}`, { state });
  return spaceOut(ctx, next);
}

export async function spaceDisconnect(ctx: TalkCtx, _i: Record<string, never>) {
  const was = spaceOf(ctx);
  if (was) await ctx.call("vault.item.delete", { itemId: was.keyItem });
  if (was) dropSpace(ctx, was.provider);
  if (was)
    ctx.emit(
      "talk.disconnected",
      `entity/${was.provider}`,
      { scope: "space", provider: was.provider, by: ctx.principal.id },
      { vis: "participants" },
    );
  return spaceOut(ctx, spaceOf(ctx));
}

// ---- an agent's voice

/**
 * One sentence of an agent's voice, for a huddle. Only another capability may ask (huddles.say): a person's press or an agent's own call is refused, so no one can spend the Space's key by typing the address.
 * The key is the Space's ElevenLabs key, read through the host at the last moment, and never a person's own: an agent speaks for the Space. Returns the audio whole, as 16 kHz mono 16-bit, base64.
 */
export async function speak(ctx: TalkCtx, i: { text: string; voice: string; requestId: string; model?: string; threadId?: string; idempotencyKey?: string }) {
  if (!isSpeechCall(ctx as never))
    throw fail("permission.no_grant", ctx.trace.traceId, { message: "Speech is made by a huddle, not asked for directly." });
  return sentenceAudio(ctx, i);
}

/** The paid request itself. Callers have already decided who may ask: speak (a huddle) and readAloud (a person's press on a message). */
async function sentenceAudio(ctx: TalkCtx, i: { text: string; voice: string; requestId: string; model?: string; threadId?: string }) {
  const text = i.text.trim();
  if (text === "") return bad(ctx, "There is nothing to say.");
  if (text.length > SPEECH_MAX_SENTENCE + 60) return bad(ctx, "Say one sentence at a time.");
  const p = providerOf(ctx, "elevenlabs");
  if (!p.speech) return bad(ctx, "That voice provider cannot speak.");
  const space = spaceOf(ctx, p.key);
  if (!space || !space.on)
    return refuse(ctx, "Agents can speak once the Space has an ElevenLabs key. An admin can add it in Console, Voice.", "no_key");
  const { pcm } = await needHost(ctx).speak(ctx, {
    provider: p.key,
    handle: `${space.handle}.${p.keyField}`,
    voiceId: i.voice,
    text,
    ...(i.model ? { model: i.model } : {}),
  });
  // the Space's money: the characters asked of the provider, once under this sentence's request id, in the chat the huddle is in. A bill that cannot be recorded never stops the voice.
  await chargeTool(
    { call: (cap, input) => ctx.call(cap, input), ...(i.threadId ? { thread: i.threadId } : {}), ...(ctx.actingFor ? { person: ctx.actingFor } : {}), log: (ctx as { log?: { warn(m: string, a?: Record<string, unknown>): void } }).log },
    "elevenlabs:tts",
    priceMicros("elevenlabs_tts", text.length),
    true,
    `tts:${i.requestId}`,
  );
  return {
    requestId: i.requestId,
    audio: toBase64(pcm),
    format: "pcm_16000",
    ms: pcmMs(pcm.length),
    characters: text.length,
  };
}

// ---- read a message aloud

/** The most of one message that is read aloud. The rest stays on the screen. */
export const READ_ALOUD_MAX_CHARS = 4000;

/** The most one person can have read aloud in a day (ten of the longest messages, about $1.60). It holds where the Space has set no budget too. */
export const READ_ALOUD_DAY_CHARS = 40_000;

/** Counts the characters before they are bought, so presses made together cannot all pass. Gives back the way to undo it when nothing was bought; refuses past the day's limit. */
function takeFromToday(ctx: TalkCtx, person: string, chars: number): () => void {
  const day = new Date(ctx.now()).toISOString().slice(0, 10);
  const today = (): number => {
    const row = ctx.db.all(`SELECT * FROM talk_read WHERE "person" = ?`, person)[0] as { day: string; characters: number } | undefined;
    return row?.day === day ? row.characters : 0;
  };
  const keep = (n: number): void => void ctx.db.run(`INSERT OR REPLACE INTO talk_read ("person", "day", "characters") VALUES (?, ?, ?)`, person, day, n);
  const used = today();
  if (used + chars > READ_ALOUD_DAY_CHARS) return refuse(ctx, "You have had a lot read aloud today. It works again tomorrow.", "daily_limit");
  keep(used + chars);
  return () => keep(Math.max(0, today() - chars));
}

/**
 * One sentence of one chat message, for the person who pressed Read aloud. The words come from the chat as that person sees it, never from the caller, so this cannot be used to buy any other speech.
 * One sentence a call: Stop asks for no more, and no more is paid for.
 */
export async function readAloud(ctx: TalkCtx, i: { threadId: string; messageId: string; seq: number; part: number }) {
  const person = personOnly(ctx);
  const r = (await ctx.call("chat.messages.list", { threadId: i.threadId, after: i.seq - 1, limit: 1 })) as {
    messages: Array<{ messageId: string; author: { kind: string; id: string }; body: string }>;
  };
  const m = r.messages.find((x) => x.messageId === i.messageId);
  if (!m) return refuse(ctx, "That message is not here any more.", "no_message");
  const all = sentences(m.body);
  const parts: string[] = [];
  let size = 0;
  for (const s of all) {
    if (size + s.length > READ_ALOUD_MAX_CHARS) break;
    parts.push(s);
    size += s.length;
  }
  if (parts.length === 0) return refuse(ctx, "There is nothing to read aloud here.", "nothing_to_say");
  const text = parts[i.part];
  if (text === undefined) return bad(ctx, "That part of the message does not exist.");
  const room = await spaceVoiceRoom((cap, input) => ctx.call(cap, input), ctx.now(), text.length, (why) => ctx.log.warn("talk.read_aloud.budget_unreadable", { why }));
  if (room === "over_budget") return refuse(ctx, "The Space has used its AI budget for this month, so messages cannot be read aloud now.", "over_budget");
  if (room === "unreadable") return refuse(ctx, "The Space's AI budget could not be read, so messages cannot be read aloud now.", "budget_unreadable");
  const voice = await voiceOfAuthor(ctx, m.author);
  const giveBack = takeFromToday(ctx, person, text.length);
  const out = await sentenceAudio(ctx, {
    text,
    voice,
    // the time makes each press its own paid request: hearing a message again costs again, and is counted again
    requestId: `read:${m.messageId}:${i.part}:${ctx.now()}`,
    threadId: i.threadId,
  }).catch((e: unknown) => {
    giveBack();
    throw e;
  });
  return { part: i.part, parts: parts.length, audio: out.audio, format: out.format, ms: out.ms, cut: parts.length < all.length };
}

/** An agent is heard in its own voice, the same one it has in a huddle. A person's words take the first voice. */
async function voiceOfAuthor(ctx: TalkCtx, author: { kind: string; id: string }): Promise<string> {
  if (author.kind !== "agent") return SPEECH_VOICES[0]!.id;
  try {
    const r = (await ctx.call("agents.list", {})) as { agents: Array<{ id: string; voice?: string }> };
    return voicesFor(r.agents).get(author.id) ?? voiceFor(author.id);
  } catch (e) {
    ctx.log.warn("talk.read_aloud.voices_unreadable", { why: e instanceof Error ? e.message : "failed" });
    return voiceFor(author.id);
  }
}
