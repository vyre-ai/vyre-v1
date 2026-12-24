// A chat, a channel, a run, a task, an automation or somebody's private agent that keeps the caller out must answer like one that does not exist, in every action, also in an action somebody writes next year. So the door itself does it: before anything looks at the input, the id of
// such a thing is changed to an id that nothing has. What runs after that cannot tell the difference, because there is none. The caller reads the id they gave, and the audit keeps it.
import { mintUuid } from "../../../lib/ids.ts";
import { deref } from "../../../packages/contracts/src/jsonschema.ts";
import type { Defs } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";

/** A reply and a message are in a chat, so they are as closed as it is. */
export type Named = { type: "thread" | "run" | "turn" | "message" | "agent" | "task" | "channel" | "automation"; id: string };
type Loose = JsonSchema & Record<string, unknown>;

const PREFIX = { thread: "thr", run: "run", turn: "trn", message: "msg", agent: "agt", task: "tsk", channel: "chn", automation: "aut" } as const;
const ID = /^(thr|run|trn|msg|agt|tsk|chn|aut)_[a-z0-9]+$/;
const typeOf = (id: string): Named["type"] => (Object.keys(PREFIX) as Named["type"][]).find((t) => id.startsWith(`${PREFIX[t]}_`))!;
/** Fields that name a chat, a channel, a run, a reply, a message, a task, an automation or an agent and say no pattern in their schema. */
const NAMES_ONE = /(((thread|run|node|job|chat|channel|room|automation|turn|message|msg|task|agent|assignee|owner|scope|subject|resource|target|who)_?ids?|agents?|teammates|dependsOn)$|^(principal|lead|member|assigned|assignee|follower|owner|who|by|actor|actingFor|targets?)s?$)/i;

/** A pattern that asks for one: ^thr_, or a choice that has one in it, such as ^(usr|agt|act|svc)_. */
const TAKES_ONE = /^\^(\((\?:)?([a-z]+\|)*)?(thr|run|trn|msg|agt|tsk|chn|aut)(\|[a-z]+)*\)?_/;

/** Does any text in here look like the id of a chat, a run or an agent? Almost no call has one, so almost no call is walked with its schema. */
function mentions(v: unknown, deep = 0): boolean {
  if (typeof v === "string") return ID.test(v);
  if (v === null || typeof v !== "object" || deep > 12) return false;
  return Object.values(v).some((x) => mentions(x, deep + 1));
}

/**
 * The input with every id in a place that takes a chat, a run or an agent handed to `each`. Such a place is a field whose schema asks for the id, a field named after one, or the id beside a type or kind (a goal and a meeting are chats too, so the word itself does not matter).
 * Free text and open data are left as they are: what a person writes is only text.
 */
export function mapIds(schema: JsonSchema | undefined, value: unknown, each: (n: Named) => string, defs?: Defs, name = "", deep = 0): unknown {
  if (schema === undefined || deep > 20) return value;
  const s = deref(schema, defs) as Loose; // a shape that can not be found is an error: skipped, it would let the id through
  const go = (x: JsonSchema | undefined, v: unknown, n = name): unknown => mapIds(x, v, each, defs, n, deep + 1);
  let out = value;
  if (typeof out === "string") {
    const asks = typeof s.pattern === "string" ? TAKES_ONE.test(s.pattern) : NAMES_ONE.test(name);
    if (ID.test(out) && asks) return each({ type: typeOf(out), id: out });
  } else if (Array.isArray(out) && s.items !== undefined) out = out.map((v) => go(s.items as JsonSchema, v));
  else if (out !== null && typeof out === "object" && !Array.isArray(out)) {
    const props = (s.properties ?? {}) as Record<string, JsonSchema>;
    const rest = typeof s.additionalProperties === "object" && s.additionalProperties !== null ? (s.additionalProperties as JsonSchema) : undefined;
    const was = out as Record<string, unknown>;
    out = Object.fromEntries(Object.entries(was).map(([k, v]) => [k, go(Object.hasOwn(props, k) ? props[k] : rest, v, k)]));
    const kind = was["type"] ?? was["kind"];
    if (props["id"] !== undefined && typeof kind === "string" && typeof was["id"] === "string" && ID.test(was["id"]) && (out as { id: unknown }).id === was["id"])
      (out as { id: unknown }).id = each({ type: typeOf(was["id"]), id: was["id"] });
  }
  // each branch of a choice sees what the ones before it left; an id that was changed is not an id of anything, so it is never changed twice (each hands it back)
  for (const k of ["anyOf", "oneOf", "allOf"]) for (const b of (s[k] ?? []) as JsonSchema[]) out = go(b, out);
  return out;
}

/** open: there, and the caller may know of it. shut: there, and closed to them. gone: nothing has this id. */
export type Sight = "open" | "shut" | "gone";

export interface Unseen {
  input: unknown;
  /** What the call names and is not there for this caller. An action that changes something is refused on it (invoke.ts), else it would save something about nothing. */
  gone: Named[];
  /** The ids the caller gave, put back wherever the answer has the ones that stand for them. */
  back<T>(v: T): T;
}

/** These only take something away or tidy up, so there is no harm in asking twice: a thing that is gone is no reason to say no, and they save nothing about it. */
const TAKES_AWAY = new Set([
  "access.unshare",
  "channels.erase",
  "chat.transcript.purge",
  "engine.lease.release",
  "hooks.remove",
  "memory.source_removed",
  "notifications.mute.clear",
  "runs.erase",
  "threads.erase",
]);
/** Console lists every connected app of the Space to an owner or admin, also the ones they may not open, so what it does to a listed one answers for itself (modules/mcp/handlers/oauth.ts): a listed app is known, and for anybody else it says the same about an app that is not theirs and one that never was. */
export const ANSWERS_ITSELF: ReadonlySet<string> = new Set(["mcp.connected.remove", "mcp.setup.set"]);
export const mayNameNothing = (c: { name: string; effects: string }): boolean => c.effects === "read" || TAKES_AWAY.has(c.name);

/** What stands for a closed id: new in every call, so nothing can ever be found or saved under it twice. */
const standIn = (n: Named): string => `${PREFIX[n.type]}_${mintUuid().replaceAll("-", "")}`;

/** The call as it goes on for this caller, or null when all it names is open to them. */
export async function hideUnseen(schema: JsonSchema | undefined, input: unknown, look: (n: Named) => Promise<Sight>, defs?: Defs): Promise<Unseen | null> {
  if (!mentions(input)) return null;
  const named = new Map<string, Named>();
  mapIds(schema, input, (n) => (named.set(n.id, n), n.id), defs);
  const swapped = new Map<string, string>();
  const gone: Named[] = [];
  for (const n of named.values()) {
    const sight = await look(n);
    if (sight === "open") continue;
    // a reply or message nobody has is answered by each action in its own words, so a closed one goes on to the same words
    if (n.type !== "turn" && n.type !== "message") gone.push(n);
    if (sight === "shut") swapped.set(n.id, standIn(n));
  }
  if (gone.length === 0 && swapped.size === 0) return null;
  const given = new Map([...swapped].map(([id, stand]) => [stand, id]));
  const back = (v: unknown): unknown => {
    if (typeof v === "string") {
      let s = v;
      for (const [stand, id] of given) if (s.includes(stand)) s = s.replaceAll(stand, id);
      return s;
    }
    if (Array.isArray(v)) return v.map(back);
    if (v === null || typeof v !== "object" || Object.getPrototypeOf(v) !== Object.prototype) return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [back(k) as string, back(x)]));
  };
  return { input: mapIds(schema, input, (n) => swapped.get(n.id) ?? n.id, defs), gone, back: back as Unseen["back"] };
}
