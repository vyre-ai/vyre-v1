// What agents left undone under Never ask (design part 28): nothing waits there, so each refused step, and each question or command kept for later, is one line on the person's own list. The same thing again
// only counts up. A line leaves when the thing was done after all, when the person clears it, or after 30 days. It never keeps what the agent wanted to send.
import { targetsOf } from "../../../lib/grants.ts";
import { holdShort } from "../../../lib/hold-words.ts";
import { mintId } from "../../../lib/ids.ts";
import { outwardOf } from "../../../lib/outward.ts";
import { redact, scan } from "../../../lib/secret-scrub.ts";
import { outsideChats } from "../../../lib/text-from.ts";
import { isHostService, isPersonPress } from "../../../lib/trust.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { actOf, raise, rawSecretIn, sha } from "../projections.ts";
import type { Db, GateCtx } from "../projections.ts";
import { holdNamesOf } from "./hold.ts";

/** What the server or the chat puts on the list. */
interface AddIn {
  what: Row["what"];
  threads: string[];
  person?: string;
  agentId?: string;
  capName?: string;
  input?: Record<string, unknown>;
  act?: string;
  messageId?: string;
}
type DoneIn = Required<Pick<AddIn, "person" | "threads" | "capName">> & Pick<AddIn, "input">;
interface Row {
  id: string;
  agent_id: string;
  thread_id: string;
  what: "refused" | "answer" | "command";
  act: string | null;
  words: string | null;
  message_id: string | null;
  outside: number;
  times: number;
  at: number;
}

export const LEFT_MS = 30 * 86_400_000;
/** More different things than this of one kind in one chat become one line with a number: a hundred refused mails must not bury the rest. */
const MANY = 20;
const REST = "rest";
const WORDS = 200;

const byServer = (ctx: GateCtx): boolean =>
  isHostService(ctx.principal) || ((ctx.origin === "gate" || ctx.origin === "engine") && (ctx.depth ?? 0) === 0);
const refuse = (ctx: GateCtx, message: string, reason: string): never => raise(ctx, "permission.role_lacks_permission", message, { reason });

/** What makes two calls the same thing: for a message who it goes to (its words change with every try), for the rest everything it holds. */
async function sameOf(cap: string, input: unknown): Promise<string> {
  const to = outwardOf(cap, input) ? targetsOf(input).sort() : [];
  if (to.length > 0) return sha({ to });
  if (input === null || typeof input !== "object" || Array.isArray(input)) return sha({ input: input ?? null });
  const { idempotencyKey: _once, ...rest } = input as Record<string, unknown>;
  return sha({ input: rest });
}

/** The same input with every secret in its texts taken out, before anything is cut: half a key is no longer recognised as one. */
function scrubbed(v: unknown): unknown {
  if (typeof v === "string") return redact(v.slice(0, 4000)).text;
  if (Array.isArray(v)) return v.map(scrubbed);
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubbed(x)]));
  return v;
}

/** The step in words, like the card would have said it. An input that carries a secret gives only what kind of step it was. */
async function wordsOf(ctx: GateCtx, cap: string, input: unknown): Promise<string> {
  const plain = holdShort(cap, {});
  if (rawSecretIn(input) !== null) return plain;
  const words = holdShort(cap, scrubbed(input), await holdNamesOf(ctx, cap, input));
  return scan(words, { bare: true }).length > 0 ? plain : visibleText(words, WORDS);
}

/** Put a thing on the list. A refused step comes from the server; a question or a command from the chat, in the agent's own call, for the person it acts for. */
export async function leftAdd(ctx: GateCtx, input: AddIn): Promise<unknown> {
  const refused = input.what === "refused";
  if (refused ? !byServer(ctx) : ctx.principal.kind !== "agent" || (ctx.depth ?? 0) === 0 || ctx.forwarded === true)
    refuse(ctx, "Only the server writes this.", "system_only");
  if (!refused && (input.person !== undefined || input.agentId !== undefined || !ctx.actingFor))
    refuse(ctx, "This goes on the list of the person the agent works for.", "own_person_only");
  const person = refused ? input.person : ctx.actingFor;
  const agentId = refused ? input.agentId : ctx.principal.id;
  if (!person || !agentId || (refused && !input.capName)) raise(ctx, "validation.bad_input", "Say who left what undone.");
  const threads = input.threads;
  const cap = refused ? (input.capName ?? "") : "";
  const outside = outsideChats(ctx.db, threads).size > 0 ? 1 : 0;
  const key = [person, agentId, threads[0], input.what, cap];
  const again = (same: string): boolean =>
    ctx.db.run(
      `UPDATE gate_left SET times = times + 1, at = ?, outside = MAX(outside, ?), message_id = COALESCE(?, message_id), act = COALESCE(?, act)
       WHERE person = ? AND agent_id = ? AND thread_id = ? AND what = ? AND cap = ? AND same = ?`,
      ctx.now(),
      outside,
      input.messageId ?? null,
      input.act ?? null,
      ...key,
      same,
    ).changes > 0;
  let same = await sameOf(cap, input.input);
  if (again(same)) return { ok: true };
  const words = refused ? await wordsOf(ctx, cap, input.input) : null;
  // counted after the last wait, so two calls at once cannot both find room
  const [{ n }] = ctx.db.all(
    "SELECT COUNT(*) AS n FROM gate_left WHERE person = ? AND agent_id = ? AND thread_id = ? AND what = ? AND cap = ? AND same <> ?",
    ...key,
    REST,
  ) as [{ n: number }];
  const rest = n >= MANY;
  if (rest) same = REST;
  if (again(same)) return { ok: true };
  ctx.db.run(
    "INSERT INTO gate_left (id, person, agent_id, thread_id, what, cap, same, act, words, message_id, outside, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    mintId("lft", ctx.now()).replaceAll("-", ""),
    ...key,
    same,
    input.act ?? null,
    rest && refused ? holdShort(cap, {}) : words,
    input.messageId ?? null,
    outside,
    ctx.now(),
  );
  return { ok: true };
}

/** The thing was done after all, by whichever agent: its line leaves. */
export async function leftDone(ctx: GateCtx, input: DoneIn): Promise<unknown> {
  if (!byServer(ctx)) refuse(ctx, "Only the server says this.", "system_only");
  const same = await sameOf(input.capName, input.input);
  for (const t of input.threads)
    ctx.db.run(
      "DELETE FROM gate_left WHERE person = ? AND thread_id = ? AND what = 'refused' AND cap = ? AND same = ?",
      input.person,
      t,
      input.capName,
      same,
    );
  return { ok: true };
}

/** The words of a question or a command, read from its message as the person who reads the list. Without them the line still says what it is. */
async function wordsInChat(ctx: GateCtx, r: Row): Promise<string | undefined> {
  if (r.message_id === null) return undefined;
  try {
    const got = (await ctx.call?.("chat.message.get", { threadId: r.thread_id, messageId: r.message_id })) as { message?: { body?: unknown } } | null;
    const body = got?.message?.body;
    if (typeof body !== "string") return undefined;
    // the first paragraph is the chat's own line ("A question for later ..."), the rest is what the agent asked
    const words = redact(body.split("\n\n").slice(1).join("\n\n")).text.trim();
    return words === "" ? undefined : visibleText(words, WORDS);
  } catch {
    return undefined; // the message was deleted, or the person may no longer read it: the line has no words of it
  }
}

/** A person's own list, newest first, without the chats they may no longer open. */
export async function leftList(ctx: GateCtx, input: { cursor?: string; limit?: number }): Promise<unknown> {
  if (ctx.principal.kind !== "person") refuse(ctx, "Only a person has this list.", "people_only");
  const may = new Map<string, boolean>();
  const sees = (id: string): boolean => {
    if (!may.has(id)) may.set(id, ctx.authorize?.({ perm: null, level: "view" }, { type: "thread", id }).effect === "allow");
    return may.get(id)!;
  };
  const [before, beforeId] = String(input.cursor ?? "").split(":");
  const rows = (
    ctx.db.all(
      "SELECT * FROM gate_left WHERE person = ? AND at > ? AND (? = '' OR at < ? OR (at = ? AND id < ?)) ORDER BY at DESC, id DESC",
      ctx.principal.id,
      ctx.now() - LEFT_MS,
      before,
      Number(before),
      Number(before),
      beforeId ?? "",
    ) as Row[]
  ).filter((r) => sees(r.thread_id));
  const limit = input.limit ?? 100;
  const page = rows.slice(0, limit);
  const lines = await Promise.all(
    page.map(async (r) => {
      const words = r.what === "refused" ? (r.words ?? undefined) : await wordsInChat(ctx, r);
      return {
        id: r.id,
        agentId: r.agent_id,
        threadId: r.thread_id,
        what: r.what,
        ...(words !== undefined ? { words } : {}),
        ...(r.act !== null ? { why: `Only with a yes: ${actOf(r.act).title}` } : {}),
        ...(r.message_id !== null ? { messageId: r.message_id } : {}),
        times: r.times,
        at: r.at,
        fromOutside: r.outside === 1,
      };
    }),
  );
  const last = page.at(-1);
  return { lines, ...(last && rows.length > limit ? { next: `${last.at}:${last.id}` } : {}) };
}

/** A person takes lines off their own list, with their own press. Nothing is done or allowed by it. */
export async function leftClear(ctx: GateCtx, input: { ids: string[] }): Promise<unknown> {
  if (!isPersonPress(ctx)) refuse(ctx, "Only a person clears their own list.", "people_only");
  let cleared = 0;
  for (const id of input.ids)
    cleared += ctx.db.run("DELETE FROM gate_left WHERE id = ? AND person = ?", id, ctx.principal.id).changes;
  return { cleared };
}

export const dropOldLeft = (db: Db, now: number): void => void db.run("DELETE FROM gate_left WHERE at <= ?", now - LEFT_MS);
export const dropLeftOf = (db: Db, person: string): void => void db.run("DELETE FROM gate_left WHERE person = ?", person);
