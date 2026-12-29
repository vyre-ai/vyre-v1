// On a booted server: every action that takes a chat, a run, a reply or a message is asked twice by somebody who is kept out, once with the real one in a private place and once with a made-up one. Both answers must read the same, so nobody
// can find out that private work exists; and nothing about a chat or run that is not there may be saved. The actions come from the registry, so a new one is asked too.
// It is a lot of questions for one server, so three test files ask a third each, side by side (private-answers-1, 2 and 3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boot, clock, connect, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { ok, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";

type Json = Record<string, unknown>;
interface Schema {
  $ref?: string;
  type?: string | string[];
  pattern?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  const?: unknown;
  enum?: unknown[];
  examples?: unknown[];
  required?: string[];
  minItems?: number;
  minimum?: number;
}
interface Capability {
  name: string;
  input: Schema;
  effects: string;
  examples?: { input?: unknown }[];
}
const registry = JSON.parse(readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")) as { capabilities: Capability[]; $defs: Record<string, Schema> };
const real = (s: Schema | undefined): Schema => (s?.$ref ? real(registry.$defs[String(s.$ref).split("/").pop()!]) : (s ?? {}));
const branches = (s: Schema): Schema[] => [...(s.anyOf ?? []), ...(s.oneOf ?? [])];

/** Each kind of thing an action can take: how its ids begin, the fields that hold one and say no pattern, and the word for it where an input has "type" or "kind" beside the id. */
const KINDS = {
  chat: { ids: "thr", field: /threadid$/i, words: ["thread", "chat"] },
  turn: { ids: "trn", field: /turnid$/i, words: [] },
  message: { ids: "msg", field: /messageid$/i, words: [] },
  task: { ids: "tsk", field: /(taskid|dependsOn)$/i, words: ["task"] },
  run: { ids: "run", field: /(run|node)id$/i, words: ["run"] },
  project: { ids: "prj", field: /projectids?$/i, words: ["project"] },
  record: { ids: "rec", field: /recordids?$/i, words: ["record"] },
  file: { ids: "fil", field: /(file|document)ids?$/i, words: ["file"] },
  folder: { ids: "fld", field: /(folder|parent)ids?$/i, words: ["folder"] },
  automation: { ids: "aut", field: /automationids?$/i, words: ["automation"] },
  goal: { ids: "gol", field: /goalids?$/i, words: ["goal"] },
  post: { ids: "pst", field: /postids?$/i, words: ["post"] },
  fact: { ids: "fct", field: /factids?$/i, words: ["fact"] },
  channel: { ids: "chn", field: /channelids?$/i, words: ["channel"] },
  agent: { ids: "agt", field: null, words: ["agent"] },
} as const;
type What = keyof typeof KINDS;
const EACH = Object.entries(KINDS) as [What, (typeof KINDS)[What]][];
interface Field { path: string[]; what: What }
/** Fields that can hold an agent and say no pattern. */
const AGENT_NAMES = /((agent|assignee|owner|scope|subject|resource|target|who)_?ids?|agents?|teammates)$|^(principal|lead|member|assigned|assignee|follower|owner|who|by|actor|actingFor|targets?)s?$/i;
/** Every place of an input that takes a chat, a run or an agent. */
function fields(schema: Schema, path: string[] = [], deep = 0): Field[] {
  const s = real(schema);
  if (deep > 7) return [];
  const name = path.at(-1) ?? "";
  if (s.type === "string" || (Array.isArray(s.type) && s.type.includes("string"))) {
    const own = name === "[]" ? (path.at(-2) ?? "") : name;
    for (const [what, k] of EACH)
      if (new RegExp(`^\\^\\(?${k.ids}_`).test(s.pattern ?? "") || (!s.pattern && k.field?.test(own))) return [{ path, what }];
    if (/^\^\(?(usr\|)?agt[_|]/.test(s.pattern ?? "") || (!s.pattern && AGENT_NAMES.test(own))) return [{ path, what: "agent" }];
    return [];
  }
  const out: Field[] = [];
  const p = s.properties;
  const kind = p && (p.type ?? p.kind);
  if (p && kind && p.id) {
    const values = JSON.stringify(real(kind));
    const free = !/"enum"|"const"/.test(values);
    for (const [what, k] of EACH)
      for (const word of k.words) if (values.includes(`"${word}"`) || (free && word === k.words[0])) out.push({ path: [...path, `{${word}}`], what });
  }
  for (const [k, x] of Object.entries(p ?? {})) out.push(...fields(x, [...path, k], deep + 1));
  if (s.items) out.push(...fields(s.items, [...path, "[]"], deep + 1));
  for (const b of [...branches(s), ...(s.allOf ?? [])]) out.push(...fields(b, path, deep + 1));
  return out;
}
const has = (s: Schema, path: string[]): boolean => fields(s, [], 0).some((f) => path.length > 0 && f.path.join("/") === path.join("/"));
/** The smallest input that is allowed and has the id in that place. */
function sample(schema: Schema | undefined, path: string[] | null, id: string, deep = 0): unknown {
  const s = real(schema);
  if (path?.length === 0) return id;
  if (path?.length === 1 && /^\{/.test(path[0]!) && s.properties?.id) {
    const base = sample(s, null, id, deep) as Json;
    return { ...base, [s.properties.type ? "type" : "kind"]: path[0]!.slice(1, -1), id };
  }
  const bs = branches(s);
  if (bs.length && !(path && s.properties?.[path[0]!])) return sample((path && bs.find((b) => has(b, path))) || bs[0]!, path, id, deep + 1);
  if (path === null && s.const !== undefined) return s.const;
  if (path === null && s.enum) return s.enum[0];
  if (path === null && s.examples?.length) return s.examples[0];
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === "object" || s.properties) {
    const keys = new Set<string>([...(s.required ?? []), ...(path ? [path[0]!] : [])]);
    return Object.fromEntries([...keys].map((k) => [k, sample(s.properties?.[k] ?? {}, path?.[0] === k ? path.slice(1) : null, id, deep + 1)]));
  }
  if (type === "array") return path ? [sample(s.items, path.slice(1), id, deep + 1)] : Array.from({ length: s.minItems ?? 0 }, () => sample(s.items ?? {}, null, id, deep + 1));
  if (type === "integer" || type === "number") return s.minimum ?? 1;
  if (type === "boolean") return true;
  if (type === "null") return null;
  return "example";
}
/** The example of the action with the id put in that place; null when the example has nothing there. */
function inExample(input: unknown, path: string[], id: string): Json | null {
  const copy = structuredClone(input) as Json;
  let at: Json = copy;
  for (const [i, k] of path.entries()) {
    if (/^\{/.test(k)) {
      at[at.type === undefined ? "kind" : "type"] = k.slice(1, -1);
      at.id = id;
      return copy;
    }
    const key = k === "[]" ? "0" : k;
    if (i === path.length - 1) {
      at[key] = id;
      return copy;
    }
    if (typeof at[key] !== "object" || at[key] === null) return null;
    at = at[key] as Json;
  }
  return copy;
}

export const goesOn = (async () => {
  let end = (): void => undefined;
  const over = new Promise<void>((done) => (end = done));
  return {
    warm: true,
    async *send() {
      yield { type: "text", text: "Still at it." };
      await over;
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {
      end();
    },
    async close() {
      end();
    },
  };
}) as never;
export const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, person] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor: person, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

/** A manager is told of private work by one short line, and may stop it; and a manager changes who is in an invite-only channel from outside, without reading it (load.ts). Nothing else may differ. */
const MAY_DIFFER = new Set(["usr_tess runs.node.control", "usr_tess runs.stop", "usr_tess threads.members.add", "usr_tess threads.members.remove"]);

/** What somebody is kept out of, by kind, each with a name for the report; and who asks: a person, or "agent+person" for an agent that works for one. */
export interface Place {
  targets: Partial<Record<What, [string, string][]>>;
  who: string[];
}
export const one = (d: Daemon, sql: string, ...x: string[]): Promise<string> =>
  waitFor(async () => (d.db!.all(sql, ...x)[0] as { id: string } | undefined)?.id ?? null, 30_000, () => JSON.stringify([d.db!.all("SELECT run_id, status, thread_id, kind FROM runs_node"), d.db!.all("SELECT id, name, status FROM runs_items"), hostLog(d)]).slice(0, 4000));

async function privateWork(d: Daemon): Promise<Place> {
  await ok(d, "access.roles.assign", { subject: { kind: "person", id: "usr_tess" }, roleId: "rol_admin" });
  const ch = (await ok(d, "channels.create", { name: "quiet-pay", visibility: "invite" })).channel;
  const ears = (await okAs(d, "usr_olivia", "agents.create", { name: "Ears", role: "Listens" })).agent.agentId as string;
  const helper = (await okAs(d, "usr_noah", "agents.create", { name: "Noah's helper", role: "Helps" })).agent.agentId as string;
  await okAs(d, "usr_olivia", "agents.routine.save", { agentId: ears, title: "Quiet watcher", kind: "watch", watch: { on: "message", channelId: ch.channelId }, prompt: "Say what changed" });
  const posted = await ok(d, "chat.post", { threadId: ch.mainThreadId, body: "Pay goes up" });
  const message = (posted.messageId ?? posted.message?.messageId) as string;
  const node = await one(d, "SELECT run_id AS id FROM runs_node WHERE thread_id = ? AND status = 'running'", ch.mainThreadId);
  const watcher = await one(d, "SELECT id FROM runs_items WHERE name = ?", "Quiet watcher");
  const own = (await okAs(d, "usr_olivia", "runs.start", { kind: "routine", owner: "usr_olivia", name: "Pay round", threadId: ch.mainThreadId })).runId as string;
  const diary = (await okAs(d, "usr_olivia", "agents.create", { name: "Olivia's diary", role: "Keeps a diary", sharing: "me" })).agent.agentId as string;
  const turn = await one(d, "SELECT turn_id AS id FROM engine_turns WHERE thread_id = ?", ch.mainThreadId);
  assert.match(message, /^msg_/);
  const secret = (await okAs(d, "usr_olivia", "tasks.create", { title: "Write the diary", assigned: { kind: "agent", id: diary }, idempotencyKey: "diary-task" })).task.id as string;
  const targets: Place["targets"] = { task: [["the task of the private agent", secret]], agent: [["the private agent", diary]], chat: [["the chat", ch.mainThreadId as string]], run: [["the reply in the chat", node], ["the run of the watcher", watcher], ["a run started in the chat", own]], turn: [["a reply in the chat", turn]], message: [["a message in the chat", message]] };
  return { targets, who: ["usr_noah", "usr_tess", `${helper}+usr_noah`] };
}

/** The answer from a little before the place where it stops being the same as the other one. */
function around(one: string, other: string): string {
  const at = [...one].findIndex((x, i) => x !== other[i]);
  return at < 200 ? one.slice(0, 260) : `${one.slice(0, 3)} ... ${one.slice(at - 60, at + 200)}`;
}

/** Asks one part of the actions, every third one for three parts: the parts together ask them all. */
export async function answersAlike(part: number, place: (d: Daemon) => Promise<Place> = privateWork, parts = 3, keeps = /^$/): Promise<void> {
  const d = await boot(seededDir(), goesOn, undefined, { providerFetch, session } as never);
  const pump = setInterval(() => void d.hooks?.pump?.(), 200);
  let n = 0;
  // like a real id, letters and digits mixed: one that reads as a word is answered in other words (gateway/not-there.ts)
  const madeUp = (what: Field["what"]): string => `${KINDS[what].ids}_7q3z9x4k${String(++n).padStart(6, "0")}`;
  const ask = async (who: string, cap: string, input: Json, id: string, other: string): Promise<string> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      // a new key and a new place in the chat each time: the same one again is answered as a repeat, whatever else is asked
      body: JSON.stringify({ ...input, ...(cap === "channels.create" ? { name: `sweep${++n}` } : {}), ...("idempotencyKey" in input ? { idempotencyKey: `sweep${++n}` } : {}), ...("sinceIdx" in input ? { sinceIdx: ++n } : {}), ...(cap === "tasks.plan" ? { parent: { ...(input["parent"] as Json), title: `sweep${++n}` } } : {}), ...("providerRef" in input ? { providerRef: `sweep${++n}` } : {}) }),
      signal: AbortSignal.timeout(15_000),
    }).catch((e: Error) => ({ status: 0, text: async () => e.name }));
    const text = (await r.text()).replaceAll(id, "<it>").replaceAll(other, "<it>").replace(/"traceId":"\w+"/g, "").replace(/\b1[789]\d{11}\b/g, "<time>").replace(/\b([a-z]{2,4})_[a-z0-9]{8}(-?[a-z0-9]{2,})+\b/g, "$1_<new>").replace(/sweep\d+/g, "<key>").replace(/"key":"[A-Z]+-\d+"/g, "key:<count>").replace(/"shortKey":"[A-Z]+-\d+"/g, "shortKey:<count>").replace(/"slug":"example(-\d+)?"/g, "slug:<count>").replace(/"tookMs":\d+/g, "").replace(/("rev":"\d+\.<time>\.)\d+"/g, '$1<count>"'); // tasks.rev is one count for the whole Space, and it goes up between two questions when anything at all is written
    return `${r.status} ${text}`;
  };
  try {
    await connect(d);
    const { targets, who: people } = await place(d);
    const only = process.env.SWEEP_ONLY?.split(",");
    const told: string[] = [];
    const yes: string[] = [];
    let asked = 0;
    for (const c of registry.capabilities.filter((_, i) => i % parts === part - 1)) {
      if (only && !only.some((o) => c.name.startsWith(o))) continue;
      const seen = new Set<string>();
      for (const f of fields(c.input)) {
        if (seen.has(f.path.join("/")) || (process.env.SWEEP_WHAT && process.env.SWEEP_WHAT !== f.what)) continue;
        seen.add(f.path.join("/"));
        // one made-up thing for each real one, asked just as often: "you asked already" is then said of both
        const fakes = new Map<string, string>();
        const shapes = [(id: string) => sample(c.input, f.path, id) as Json, (id: string) => inExample(c.examples?.[0]?.input ?? {}, f.path, id)];
        clock.t += 61_000; // past every limit on how often
        for (const who of people) {
          for (const [what, id] of targets[f.what] ?? [])
            for (const [i, shape] of shapes.entries()) {
              const fake = fakes.get(id) ?? madeUp(f.what);
              fakes.set(id, fake);
              if (c.name === "access.request") clock.t += 420_000; // twenty in an hour, two at a time
              const [a, b] = [shape(id), shape(fake)];
              if (a === null || b === null) continue;
              asked++;
              const [shut, none] = [await ask(who, c.name, a, id, fake), await ask(who, c.name, b, fake, id)];
              const line = `${who.startsWith("agt_") ? "agent" : who} ${c.name}`;
              if (shut !== none && !MAY_DIFFER.has(line)) told.push(`${line} ${f.path.join("/")} (${what}, ${i ? "example" : "smallest"})\n     real: ${around(shut, none)}\n     none: ${around(none, shut)}`);
              else if (none.startsWith("200") && !yes.some((y) => y.startsWith(`${line} ${f.path.join("/")} `))) yes.push(`${line} ${f.path.join("/")} ${c.effects}: ${none.slice(0, 160)}`);
            }
        }
      }
    }
    const saved: string[] = [];
    for (const t of d.db!.all("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE '%VIRTUAL%'") as { name: string }[]) {
      const cols = (d.db!.all(`SELECT name FROM pragma_table_info('${t.name}')`) as { name: string }[]).map((x) => `coalesce("${x.name}",'')`);
      if (!cols.length) continue;
      const got = d.db!.all(`SELECT count(*) AS n, max(${cols.join("||' '||")}) AS x FROM "${t.name}" WHERE ${cols.join("||' '||")} GLOB '*7q3z9x4k0*'`)[0] as { n: number; x: string };
      if (got.n) saved.push(`${t.name}: ${got.n}, such as ${got.x.slice(0, 300)}`);
    }
    if (process.env.SWEEP_SAY) console.log(`ASKED ${asked}\n\nDIFFERS ${told.length}\n${told.join("\n")}\n\nYES TO BOTH ${yes.length}\n${yes.join("\n")}\n\nSAVED ${saved.length}\n${saved.join("\n")}`);
    assert.deepEqual(told, [], "these tell a private thing from one that is not there");
    // six that keep the id a caller gave, as the caller's own words, and tell nobody anything: the log of who asked for what, the filter of a log view (gone after a day), how far memory looked in a chat,
    // a step of an agent that waits for its person's yes (kept before anything is looked up), and an ask for access (kept the same way for a thing that is not there)
    // and the mark that a message was deleted: it counts only for who asked, and goes after a week. Take memory_taken_back out again when only a real delete can write it (v2-core-forget2)
    const keepsWords = /^(audit_row|logs_stream|memory_pointer_state|gate_holds|access_requests|memory_taken_back): /;
    assert.deepEqual(saved.filter((x) => !keepsWords.test(x) && !keeps.test(x)), [], "these say yes about something that is not there, and save it");
    assert.ok(only || asked > 1000 / parts, "the actions were asked");
  } finally {
    clearInterval(pump);
    await d.stop();
  }
}
