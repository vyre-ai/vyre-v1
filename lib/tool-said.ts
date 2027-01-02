// What a step did, in words a person reads, made from the tool's name (owner, 28 Dec 2026: "Did a step" six times says nothing). Two readers, two rules:
//   the person who asked reads what was done ("Searched your email", "Used HubSpot: list contacts");
//   everyone else in the chat reads only the kinds written here by hand ("Searched email"). A Vault key, an outside app and a tool nobody knows all read the same "Used a tool", so none of them stands out, and
//   a new tool starts closed. No word of a tool's own name ever reaches them.
import { APPS, CLOSED, KINDS, MISNAMED, NOUNS, OFTEN, PLAIN, VERBS } from "./tool-words.ts";

export interface Said {
  done: string;
  now: string;
}

const SHARED: Said = { done: "Used a tool", now: "Using a tool" };

/** A tool as the engines name it: mcp__server__tool, server.tool (Codex), or the bare name. `app` is "" for Vyre's own and for the engine's own tools. */
export function toolParts(name: string): { app: string; tool: string } {
  const m = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+)\.(.+)$/.exec(name);
  if (!m) return { app: "", tool: name };
  return { app: m[1] === "vyre" ? "" : (m[1] ?? ""), tool: m[2] ?? "" };
}

/** The tool a call really runs: Vyre's use_tool carries the name of another tool in its input. Anything that is not a plain tool name stays use_tool. */
export function calledTool(name: string, input: unknown): string {
  const by = /^(mcp__vyre__|vyre\.)?use_tool$/.exec(name);
  const inner = by && input !== null && typeof input === "object" ? (input as { name?: unknown }).name : undefined;
  return typeof inner === "string" && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(inner) && inner.length <= 64 ? `${by?.[1] ?? ""}${inner}` : name;
}

/** What that tool was given: use_tool carries the other tool's input inside its own. */
export function calledInput(name: string, input: unknown): unknown {
  if (calledTool(name, input) === name) return input;
  const o = input as { input?: unknown; arguments?: unknown };
  return o.input ?? o.arguments ?? {};
}

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** An outside app's name for the person who asked: "plugin_acme-crm" is "Acme crm". */
function appName(server: string): string {
  const w = wordsOf(server.replace(/^(plugin|claude_ai)_/i, ""));
  const known = w.length === 1 && Object.hasOwn(APPS, w[0] ?? "") ? APPS[w[0] ?? ""] : undefined;
  return known ?? cap(w.join(" ").slice(0, 40));
}

const inApp = (app: string, doing: string): Said => {
  const what = doing === "" ? "" : `: ${doing.slice(0, 60)}`;
  return { done: `Used ${app}${what}`, now: `Using ${app}${what}` };
};

/** The verb of a name and the rest of it. Ours say it last ("tasks_create") or in the middle ("calendar_list_events"). */
function verbIn(w: readonly string[]): { verb: string; rest: string[] } | null {
  for (const i of [w.length - 1, ...w.keys()]) {
    const verb = w[i] ?? "";
    if (Object.hasOwn(VERBS, verb)) return { verb, rest: w.filter((_, at) => at !== i) };
  }
  return null;
}

const one = (w: string): string =>
  /(ss|us|is|news)$/.test(w) || !w.endsWith("s") ? w : w.endsWith("ies") ? `${w.slice(0, -3)}y` : /(sh|ch|x|ss)es$/.test(w) ? w.slice(0, -2) : w.slice(0, -1);

/** The things a step was about, as they stand in a sentence. In a pair the first is one ("task comments"). */
function thing(rest: readonly string[], single: boolean): string {
  const own = rest.map((w) => (Object.hasOwn(NOUNS, w) ? (NOUNS[w] ?? w) : w)).filter((w, i, all) => w !== "" && (i === 0 || one(w) !== one(all[i - 1] ?? "")));
  if (own.length === 0) return "";
  const last = own.length - 1;
  const said = own.map((w, i) => (PLAIN.has(w) ? w : i < last || single ? one(w) : w)).join(" ");
  if (!single || PLAIN.has(own[last] ?? "")) return said;
  return `${/^[aeiou]/i.test(said) ? "an" : "a"} ${said}`;
}

function ofName(tool: string): Said {
  const w = wordsOf(tool);
  const app = Object.hasOwn(APPS, w[0] ?? "") ? APPS[w[0] ?? ""] : undefined;
  if (app !== undefined && w.length > 1) {
    const v = verbIn(w.slice(1));
    return inApp(app, v ? [v.verb, ...v.rest].join(" ") : w.slice(1).join(" "));
  }
  const v = verbIn(w);
  const [done, now, many] = (v && VERBS[v.verb]) ?? ["Used", "Using", true];
  const what = thing(v ? v.rest : w, many !== true);
  return what === "" ? SHARED : { done: `${done} ${what}`, now: `${now} ${what}` };
}

const forOthers = (s: string): string => s.replace("your calendar", "the calendar").replace(/\byour /g, "");

/** What a step did and is doing. `mine`: the reader is the person who asked. */
export function toolSaid(name: string, mine: boolean): Said {
  const { app, tool } = toolParts(name);
  if (app !== "") return mine ? inApp(appName(app) || "a connected app", wordsOf(tool).join(" ")) : SHARED;
  const often = Object.hasOwn(OFTEN, tool) ? OFTEN[tool] : undefined;
  if (often) {
    if (mine) return { done: often[0], now: often[1] };
    return CLOSED.has(tool) ? SHARED : { done: forOthers(often[0]), now: forOthers(often[1]) };
  }
  const misnamed = Object.hasOwn(MISNAMED, tool) ? MISNAMED[tool] : undefined;
  if (mine) return misnamed ? { done: misnamed[0], now: misnamed[1] } : ofName(tool);
  const w = wordsOf(tool);
  const kind = Object.hasOwn(KINDS, w[0] ?? "") && w.length > 1 ? KINDS[w[0] ?? ""] : undefined;
  const verb = verbIn(w)?.verb;
  // a name with a known first word and no known verb is nobody's tool: it reads the same as an unknown one
  if (kind === undefined || verb === undefined) return SHARED;
  if (misnamed) return { done: `Worked on ${kind}`, now: `Working on ${kind}` };
  if (verb === "search" || verb === "find") return { done: `Searched ${kind}`, now: `Searching ${kind}` };
  if (verb === "list" || verb === "get" || verb === "read") return { done: `Looked at ${kind}`, now: `Looking at ${kind}` };
  return { done: `Worked on ${kind}`, now: `Working on ${kind}` };
}

const OWN = ["steps_keep", "helper_note", "chat_ask", "chat_answer", "task_ask", "task_block", "task_decide", "task_review", "table_rows", "browser_screenshot", "computer_screenshot", "sub_task_model", "models_for_helpers"];
let old: Map<string, string> | undefined;

/** A sentence as it was kept with an old reply, without the inner name of a tool: "Used step keep" reads as it would today. */
export function plainSaid(say: string): string {
  old ??= new Map(OWN.flatMap((name) => {
    const was = ofName(name);
    const now = OFTEN[name]!;
    return [[was.done, now[0]], [was.now, now[1]]] as [string, string][];
  }));
  return old.get(say) ?? say;
}

/** The same step several times in a row as one line: "Read an email" three times is "Read 3 emails". */
export function saidTimes(say: string, n: number): string {
  if (n < 2) return say;
  const m = /^(\p{L}+) an? ([\p{L} ]+?)( (?:in|on|to|from|for|with|of) [\p{L} ]+)?$/u.exec(say);
  if (!m) return `${say}, ${n} times`;
  const noun = m[2] ?? "";
  const many = /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : /(s|x|sh|ch)$/.test(noun) ? `${noun}es` : `${noun}s`;
  return `${m[1]} ${n} ${many}${m[3] ?? ""}`;
}
