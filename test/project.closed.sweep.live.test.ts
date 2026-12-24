// Every call that takes a project: someone outside a closed one gets exactly what a project that does not exist gets. Read from the registry, so a new call is covered the day it is added.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { assistantReady, bootHour, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, a: Any, b: Any, P: Any;
const MISSING = "prj_00000000000000000000000000";
const registry = JSON.parse(fs.readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")) as { capabilities: Any[] };
const CALLS = registry.capabilities.filter((c) => c.input?.properties?.projectId);

const sample = (s: Any): unknown => {
  if (!s) return "x";
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  const any = s.anyOf ?? s.oneOf;
  if (any) return sample(any[0]);
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === "integer" || type === "number") return s.minimum ?? 1;
  if (type === "boolean") return false;
  if (type === "array") return s.minItems ? [sample(s.items)] : [];
  if (type === "object" || s.properties) return Object.fromEntries((s.required ?? []).map((n: string) => [n, sample(s.properties?.[n])]));
  return `x${++k}`;
};
// ids, counters and clock readings differ between any two calls
const same = (t: string): string => t.replace(/[a-z]{3}_[0-9a-f]{26,}/g, "ID").replace(/"(traceId|requestId|at|since|tookMs|validFrom|learnedAt|createdAt|updatedAt)":[^,}\]]+/g, "").replace(/\bx\d+\b/g, "x");
const ask = async (c: Any, projectId: string): Promise<string> => {
  const input = { ...(sample(c.input) as object), projectId, ...(c.effects === "read" ? {} : { idempotencyKey: `sweep-${++k}` }) };
  const r = await b.attempt(c.name, input);
  return JSON.stringify(r.ok ? { data: r.data } : { code: r.error.code, message: r.error.message });
};

before(async () => {
  h = await bootHour("project-closed-sweep");
  ({ a, b } = await twoMembers(h));
  await assistantReady(a);
  await assistantReady(b);
  P = await a.call("projects.create", { type: "project", title: "Fire Carl", idempotencyKey: `sweep-${++k}` });
  await h.d.hooks!.pump();
  await a.call("access.audience_set", { resource: { type: "record", id: P.recordId }, audience: "added", idempotencyKey: `sweep-${++k}` });
  await h.d.hooks!.pump();
}, { timeout: 300_000 });
after(async () => { await h.stop(); });

const differences = async (calls = CALLS): Promise<string[]> => {
  const differs: string[] = [];
  for (const c of calls) {
    const closed = same((await ask(c, P.projectId)).replaceAll(P.projectId, MISSING));
    const missing = same(await ask(c, MISSING));
    if (closed !== missing) differs.push(`${c.name}: closed ${closed.slice(0, 200)} / missing ${missing.slice(0, 200)}`);
  }
  return differs;
};

test("no call that takes a project tells an outsider a closed one is there", { timeout: 250_000 }, async () => {
  assert.ok(CALLS.length > 40, `only ${CALLS.length} calls found`);
  assert.deepEqual(await differences(), []);
});

// What is already stored in the project: the owner fills it, the outsider asks every read that needs nothing, with and without the project.
test("nothing stored in a closed project shows to an outsider", { timeout: 250_000 }, async () => {
  const WORD = "Zanzibar";
  const made: string[] = [];
  const put = async (name: string, input: object) => {
    const r = await a.attempt(name, { ...input, idempotencyKey: `seed-${++k}` });
    made.push(`${name} ${r.ok ? "ok" : JSON.stringify(r.error).slice(0, 400)}`);
    return r.data;
  };
  const projectId = P.projectId;
  const agent = (await put("agents.create", { name: `${WORD} helper`, projectId })) as Any;
  const owner = ((await a.call("projects.get", { projectId })) as Any).project.lead;
  await put("tasks.create", { title: `${WORD} task`, assigned: { kind: "person", id: owner }, recordId: P.recordId });
  await put("memory.remember", { text: `${WORD} fact`, projectId });
  const main = (await a.attempt("projects.get", { projectId })).data as Any;
  const threadId: string | undefined = main?.project?.mainThreadId ?? main?.project?.threadId ?? main?.mainThreadId ?? main?.threadId;
  if (threadId) await put("chat.post", { threadId, body: `${WORD} message` });
  await put("forum.post", { body: `${WORD} post`, place: "project", projectId });
  await put("files.folder.create", { name: `${WORD} folder`, parentId: main?.project?.folderId });
  await put("goals.create", { title: `${WORD} goal`, finish: { kind: "number", line: "Zanzibar number", target: 10, source: { kind: "records", type: "contact" } }, deadline: 1999999999000, leadAgentId: agent?.agent?.agentId, projectId });
  const kept = agent?.agent?.folderId as string;
  assert.ok(kept, "the agent has a folder of its own");
  await put("files.create", { folderId: kept, name: `${WORD} notes.md`, content: { text: "kept" } });
  await h.d.hooks!.pump();
  assert.deepEqual(made.filter((m) => !m.endsWith(" ok")), [], "everything was stored");
  const shows: string[] = [];
  // an agent's name is in the company's own list of agents and folders wherever it was made; a web search only repeats the words asked for
  const NAMES_ONLY = ["access.principals.list", "files.folder.search", "computers.chrome.search"];
  for (const c of registry.capabilities.filter((x) => x.effects === "read" && !NAMES_ONLY.includes(x.name))) {
    const need: string[] = c.input?.required ?? [];
    for (const input of [{}, { projectId }, { threadId }, { query: WORD }, { query: WORD, projectId }, { q: WORD }]) {
      const keys = Object.keys(input);
      if (need.some((n) => !keys.includes(n)) || keys.some((n) => !c.input?.properties?.[n])) continue;
      const r = await b.attempt(c.name, input);
      const text = r.ok ? JSON.stringify(r.data) : "";
      const at = text.replaceAll(`"query":"${WORD}"`, "").indexOf(WORD);
      if (at >= 0) shows.push(`${c.name} ${keys.join(",")}: ${text.slice(Math.max(0, at - 150), at + 80)}`);
    }
  }
  assert.match(JSON.stringify(await a.call("files.list", { folder: kept })), /Zanzibar notes/, "whoever made the agent sees its file");
  const inside = (await b.attempt("files.list", { folder: kept })).data as Any;
  assert.deepEqual([...(inside?.files ?? []), ...(inside?.folders ?? [])], [], "the files of an agent made in a closed project stay shut");
  assert.deepEqual(shows, []);
});

// last, for the project stays archived: the no that an archived project gives is only for who may know of it
test("an archived closed project does not tell an outsider that it is there either", { timeout: 250_000 }, async () => {
  await a.call("projects.archive", { projectId: P.projectId, idempotencyKey: `sweep-${++k}` });
  await h.d.hooks!.pump();
  // only a call that changes something is asked about archived projects
  assert.deepEqual(await differences(CALLS.filter((c) => c.effects !== "read")), []);
});
