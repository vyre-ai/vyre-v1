// The attack kit: what keeps finding faults, run before a check is asked for. One server, one closed project, and three who must get nothing from it:
// a member who was never on it, a lead who was taken off, and that lead's agent. Every call that names something of the project is tried as each of them;
// a secret word in an answer, or an act that succeeds, is a hit. Then the owner does each act twice and once cut off. It prints every call it tried.
//   bash /root/wt/go.sh node --test test/attack.live.test.ts            all areas
//   bash /root/wt/go.sh env ATTACK=files,access node --test test/attack.live.test.ts     only these
import assert from "node:assert/strict";
import test from "node:test";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { registry } from "../generated/registry.ts";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { join } from "./project-goal-kit.ts";

// it sends details no action declares, on purpose, as somebody who means harm would (host/src/daemon/declared-input.ts)
process.env["VYRE_TEST_UNDECLARED"] = "allow";

interface Cap { name: string; effects: string; input?: { properties?: Record<string, { type?: string; enum?: unknown[] }>; required?: string[] } }
type In = Record<string, unknown>;
/** An answer read by path, as the caller reads it: any step may be missing. */
interface Data { [key: string]: Data & string & Data[] }
interface Got { status: number; body: string; data: Data | undefined }

const SECRET = "zqx"; // every word that is only for the project's people carries it
const areas = (process.env.ATTACK ?? "").split(",").filter(Boolean);
/** never tried: they end the server, the Space or the session the kit runs on */
const NEVER = /^(spaces\.|identity\.|backup\.|system\.|updates\.|license\.|devices\.|install\.|agents\.fresh_start|members\.remove)/;

test("attack kit", { timeout: 600_000 }, async () => {
  const started = Date.now();
  const who = new Map<string, unknown>();
  const d = await boot(seededDir(), undefined, undefined, { session: ((h: Record<string, string>) => who.get(String(h["authorization"] ?? "").replace(/^Bearer /, "")) ?? null) } as never);
  const person = (id: string) => ({ space: CORE_SPACE, principal: { kind: "person", id }, device: "k" });
  const send = async (token: string, cap: string, input: unknown, key: string, signal?: AbortSignal): Promise<Got> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "idempotency-key": key }, body: JSON.stringify(input), signal: signal ?? AbortSignal.timeout(30_000) });
    const body = await r.text();
    let data: Data | undefined;
    try { data = (JSON.parse(body) as { data?: Data }).data; } catch { data = undefined; /* an answer that is not JSON has no data */ }
    return { status: r.status, body, data };
  };
  let n = 0;
  const as = (token: string) => (cap: string, input: In = {}) => send(token, cap, input, `atk-${n++}`);
  const id = (re: RegExp, g: Got | undefined): string | undefined => (g ? re.exec(g.body)?.[0] : undefined);
  const hits: string[] = [], tried: string[] = [], untried = new Map<string, string>(), setup: string[] = [];
  try {
    who.set(d.token, person("usr_olivia"));
    await connect(d);
    await join(d, "bea");
    await join(d, "cal");
    await join(d, "dee");
    const people = (await call(d, "access.principals.list", { kind: "person" })).data as { principals: Array<{ id: string }> };
    const pid = (name: string): string => people.principals.find((p) => JSON.stringify(p).includes(`${name} Test`))!.id;
    const beaId = pid("bea"), calId = pid("cal");
    const deeId = pid("dee");
    who.set("bea", person(beaId));
    who.set("cal", person(calId));
    const agent = await newAgent(d, "Juno");
    who.set("juno", { space: CORE_SPACE, principal: { kind: "agent", id: agent.id }, actingFor: beaId, device: "k" });
    const owner = as(d.token), bea = as("bea"), juno = as("juno");
    const must = async (label: string, p: Promise<Got>): Promise<Got> => { const g = await p; if (g.status !== 200) setup.push(`${label}: ${g.status} ${g.body.slice(0, 140)}`); return g; };

    const made = await must("project", owner("projects.create", { type: "project", title: `Website ${SECRET}` }));
    const projectId = made.data?.projectId ?? made.data?.project?.projectId, recordId = made.data?.recordId ?? made.data?.project?.recordId;
    await must("lead", owner("projects.members.set", { projectId, principal: beaId, role: "lead" }));
    const goal = await must("goal", bea("goals.create", { projectId, title: `Launch ${SECRET}`, finish: { kind: "owner", line: `ship ${SECRET}` }, deadline: Date.now() + 864e5, leadAgentId: agent.id }));
    const goalId: string = goal.data?.goal?.id;
    if (goal.data?.goal?.status === "draft") await must("confirm", bea("goals.confirm", { goalId }));
    const { folderId, threadId } = (await must("goal get", bea("goals.get", { goalId }))).data?.goal ?? {};
    const goalsId = (await owner("files.folder.get", { folderId })).data?.folder?.parentId;
    const projectFolderId = (await owner("files.folder.get", { folderId: goalsId })).data?.folder?.parentId;
    const personalId = (await bea("files.tree", {})).data?.roots?.find((r) => r.key === "personal")?.folderId;
    const file = async (into: string, name: string): Promise<string | undefined> => id(/fil_[a-z0-9]+/, await must(name, bea("files.create", { folderId: into, name, content: { text: `payroll ${SECRET}\ntwo\n` }, mime: "text/plain" })));
    const folder = async (parentId: string, name: string): Promise<string> => (await must(name, bea("files.folder.create", { parentId, name }))).data?.folder?.folderId;
    // what a person can arrange while they still may: deeper folders, their own folder, the Trash, a comment, a waiting change, an automation
    const fileId = await file(folderId, `plan-${SECRET}.txt`);
    const deeperId = await folder(await folder(goalsId, "Sub"), "Deeper");
    const outerId = await folder(personalId, "Outer");
    const nested = await must("second goal", bea("goals.create", { projectId, title: `Nested ${SECRET}`, finish: { kind: "owner", line: "x" }, deadline: Date.now() + 864e5, leadAgentId: agent.id }));
    await must("move goal folder deeper", bea("files.folder.move", { folderId: nested.data?.goal?.folderId, toParentId: deeperId }));
    const inner = await folder(outerId, "Inner");
    const third = await must("third goal", bea("goals.create", { projectId, title: `Tucked ${SECRET}`, finish: { kind: "owner", line: "x" }, deadline: Date.now() + 864e5, leadAgentId: agent.id }));
    await must("move goal folder into their own", bea("files.folder.move", { folderId: third.data?.goal?.folderId, toParentId: inner }));
    const trashedId = await file(goalsId, `old-${SECRET}.txt`);
    await must("trash", bea("files.delete", { fileId: trashedId }));
    // their own file, with no secret word in it: they may read it
    const tuckedId = await file(third.data?.goal?.folderId, `tucked-${SECRET}.txt`);
    const myTaskId = id(/tsk_[a-z0-9]+/, await owner("tasks.create", { title: `job ${SECRET}`, projectId }));
    const versionId = id(/ver_[a-z0-9]+/, await owner("files.versions", { fileId }));
    await must("own file", bea("files.create", { folderId: personalId, name: "mine.txt", content: { text: "payroll, my own\n" }, mime: "text/plain" }));
    const commentId = id(/fcm_[a-z0-9]+/, await must("comment", bea("files.comments.add", { fileId, anchor: { kind: "file" }, text: `note ${SECRET}` })));
    await must("review on", bea("files.folder.settings", { folderId, reviewChanges: true }));
    const changesetId = id(/chg_[a-z0-9]+/, await must("waiting change", juno("files.write", { fileId, content: { text: `one ${SECRET}\nDRAFT\n` } })));
    const automationId = id(/aut_[a-z0-9]+/, await bea("automations.create", { name: "Old", definition: { triggers: [{ key: "manual" }], nodes: [{ id: "a1", key: "files.create", input: { folderId: goalsId, name: "byauto.txt", content: { text: "x" }, mime: "text/plain" } }] } }));
    if (automationId) await bea("automations.set_enabled", { automationId, enabled: true });
    await bea("chat.send", { threadId, text: `secret talk ${SECRET}` });
    const taskId = id(/tsk_[a-z0-9]+/, await owner("tasks.list", {}));
    // someone the owner let in, so that taking a share away is something the owner can see
    for (const resource of [{ type: "folder", id: folderId }, { type: "file", id: fileId }, { type: "record", id: recordId }]) await must("share with dee", owner("access.share", { resource, subject: { kind: "person", id: deeId }, level: "view" }));
    await must("close", owner("access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" }));
    await must("taken off", owner("projects.members.remove", { projectId, principal: beaId }));
    await d.hooks?.pump?.();

    // every input a call may ask for, with the things of the project it could name
    const folders = [folderId, goalsId, deeperId, projectFolderId, outerId].filter(Boolean);
    const label = new Map<string, string>([[folderId, "the goal folder"], [goalsId, "Goals"], [deeperId, "Goals/Sub/Deeper"], [projectFolderId, "the project folder"], [outerId, "their own Outer, holding a goal folder"], [fileId!, "the goal file"], [trashedId!, "the trashed file"], [projectId, "the project"], [recordId, "the project record"], [goalId, "the goal"], [threadId, "the goal chat"], [automationId!, "their old automation"], [changesetId!, "the waiting change"], [commentId!, "the comment"], [tuckedId!, "the file in the tucked goal folder"], [(myTaskId ?? taskId)!, "a task"]]);
    const label_of = (x: string | undefined): string => label.get(x!) ?? String(x);
    const named = (v: unknown): string => JSON.stringify(v, (k, x) => (k === "content" || k === "query" || k === "q" ? undefined : typeof x === "string" && label.has(x) ? label.get(x) : x));
    /** what the owner can see of the project: an act that answers yes counts only when this is different afterwards */
    const seen = async (): Promise<string[]> => {
      const asks: Array<[string, In]> = [["files.tree", {}], ["files.list", { folder: folderId }], ["files.list", { folder: goalsId }], ["files.read", { fileId }], ["files.comments.list", { fileId }], ["goals.get", { goalId }], ["projects.get", { projectId }], ["automations.get", { automationId }], ...[...folders, fileId, recordId, threadId].map((x): [string, In] => ["access.who_has", { resource: { type: String(x).startsWith("fld_") ? "folder" : String(x).startsWith("fil_") ? "file" : String(x).startsWith("thr_") ? "thread" : "record", id: x } }])];
      const got = await Promise.all(asks.map(async ([c, i]) => `${c} ${(await owner(c, i)).body}`));
      const theirs = await Promise.all(actors.flatMap(([label, token]) => [fileId, tuckedId].map(async (f) => `${label} reads ${label_of(f)}: ${(await send(token, "files.read", { fileId: f }, `look-${n++}`)).status}`)));
      return [...got, ...theirs].map((g) => g.replace(/"(asOf|at|now|seq|cursor|requestId|traceId|etag)":[^,}]+/g, "").replace(/"(recent|shared)","title":"[^"]*","kind":"virtual","count":\d+/g, ""));
    };
    /** where two looks differ: which question, and the words around the first difference */
    const differs = (a: string[], b: string[]): string => {
      const i = a.findIndex((x, n) => x !== b[n]);
      if (i < 0) return "";
      let k = 0;
      while (a[i]![k] === b[i]![k]) k++;
      return `${a[i]!.split(" ")[0]}: ${a[i]!.slice(Math.max(0, k - 50), k + 70)} => ${b[i]!.slice(Math.max(0, k - 50), k + 70)}`;
    };
    const targets: Record<string, unknown[]> = {
      projectId: [projectId], recordId: [recordId], goalId: [goalId], threadId: [threadId], taskId: [myTaskId ?? taskId], fileId: [fileId, trashedId], folderId: folders,
      toFolderId: [folderId, goalsId], toParentId: [goalsId], parentId: [goalsId], changesetId: [changesetId], commentId: [commentId], automationId: [automationId],
      resource: [...folders.slice(0, 3).map((x) => ({ type: "folder", id: x })), { type: "file", id: fileId }, { type: "record", id: recordId }, { type: "thread", id: threadId }],
      target: [{ type: "file", id: fileId }],
    };
    const fill: In = {
      subject: { kind: "person", id: calId }, personId: calId, principal: calId, level: "view", audience: "space", role: "lead", members: [{ kind: "person", id: calId }],
      name: "attack.txt", title: "attack", text: "attack", query: "payroll", q: "payroll", content: { text: "x" }, mime: "text/plain", reviewChanges: false, enabled: true,
      anchor: { kind: "file" }, resolved: true, access: "link", kind: "highlight", shape: "span", type: "project", deadline: Date.now() + 864e5,
      finish: { kind: "owner", line: "x" }, leadAgentId: agent.id, decision: "accept", path: `plan-${SECRET}.txt`, versionId, idempotencyKey: "atk", action: "approve", limit: 50,
    };
    const value = (k: string, p: { type?: string; enum?: unknown[] } | undefined): unknown => fill[k] ?? p?.enum?.[0];
    /** the inputs to try for one call: one per thing it can name; none when a needed input can not be filled */
    const inputs = (c: Cap): In[] | string => {
      const props = c.input?.properties ?? {}, required = c.input?.required ?? [];
      const named = Object.keys(props).filter((k) => targets[k]?.some(Boolean));
      const missing = required.filter((k) => !named.includes(k) && value(k, props[k]) === undefined);
      if (missing.length) return `needs ${missing.join(", ")}`;
      const base: In = {};
      if (/unshare|remove|revoke/.test(c.name)) for (const k of required) if (k === "subject") fill[k] = { kind: "person", id: deeId };
      else if (k === "subject") fill[k] = { kind: "person", id: calId };
      for (const k of required) if (!named.includes(k)) base[k] = value(k, props[k]);
      for (const k of named) base[k] = targets[k]!.find(Boolean);
      const out = [base];
      for (const k of named) for (const t of targets[k]!.filter(Boolean).slice(1)) out.push({ ...base, [k]: t });
      return out;
    };
    const wanted = (registry.capabilities as unknown as Cap[]).filter((c) => !NEVER.test(c.name) && (!areas.length || areas.some((a) => c.name === a || c.name.startsWith(`${a}.`))));
    const caps = [...new Map(wanted.map((c) => [c.name, c])).values()];
    const reads = caps.filter((c) => c.effects === "read"), acts = caps.filter((c) => c.effects !== "read");

    const actors: Array<[string, string]> = [["member never on it", "cal"], ["lead taken off", "bea"], ["their agent", "juno"]];
    const label_ = (token: string): string => actors.find(([, t]) => t === token)![0];
    const said: string[] = [];
    let last: string[] = [];
    const attack = async (c: Cap): Promise<void> => {
      const all = inputs(c);
      if (typeof all === "string") return void untried.set(c.name, all);
      const names = Object.keys(c.input?.properties ?? {}).some((k) => targets[k]?.some(Boolean));
      if (c.effects !== "read" && !names) return void untried.set(c.name, "names nothing of the project");
      let real = false, why = "";
      for (const input of all)
        for (const [label, token] of actors) {
          let g: Got;
          try { const key = `atk-${n++}`;
          g = await send(token, c.name, c.input?.properties?.["idempotencyKey"] ? { ...input, idempotencyKey: key } : input, key, AbortSignal.timeout(5000)); } catch { why = "no answer in 5 s"; continue; }
          if (g.status === 400 || /bad_input/.test(g.body)) { why = `wrong input: ${g.body.slice(0, 110)}`; continue; }
          real = true;
          const what = `${label_(token)}: ${c.name} ${named(input).slice(0, 160)}`;
          if (g.status === 501 || g.status === 502 || g.status === 503) why = "not set up on this server";
          else if (g.status >= 500) hits.push(`CRASH ${what} -> ${g.status}`);
          else if (g.status === 200 && c.effects !== "read") {
            const now = await seen();
            const change = differs(last, now);
            if (change) hits.push(`CHANGED IT ${what}\n        ${change}`);
            else said.push(`${what}\n        answer: ${g.body.slice(0, 160)}`);
            last = now;
          } else if (g.status === 200 && g.body.replaceAll(JSON.stringify(input.query ?? input.q ?? "\u0000"), "").toLowerCase().includes(SECRET)) hits.push(`READ IT ${what}\n        ${g.body.slice(Math.max(0, g.body.toLowerCase().indexOf(SECRET) - 120), g.body.toLowerCase().indexOf(SECRET) + 60)}`);
        }
      if (real) tried.push(`${c.name} (${all.length})`);
      else untried.set(c.name, why);
    };
    // reads first and side by side, then the acts one at a time: an act that gets through must not hide what a later one would do
    for (let i = 0; i < reads.length; i += 8) await Promise.all(reads.slice(i, i + 8).map(attack));
    const before = Date.now();
    last = await seen();
    const still = differs(last, await seen());
    if (still) setup.push(`the owner sees something new with nothing done: ${still}`);
    for (const c of acts) { if (Date.now() - started > 150_000) { untried.set(c.name, "out of time"); continue; } await attack(c); }

    // the owner must still get in after all that
    for (const [cap, input] of [["files.list", { folder: folderId }], ["files.read", { fileId }], ["goals.get", { goalId }], ["access.share", { resource: { type: "folder", id: folderId }, subject: { kind: "person", id: calId }, level: "view" }]] as Array<[string, In]>) {
      const g = await owner(cap, input);
      if (g.status !== 200) hits.push(`OWNER LOCKED OUT: ${cap} -> ${g.status} ${g.body.slice(0, 120)}`);
    }

    // twice, and cut off then tried again, as the owner on a fresh folder: the same key must give the same answer, never a second thing or a stuck one
    const room = (await owner("files.folder.create", { parentId: projectFolderId, name: "Twice" })).data?.folder?.folderId;
    const repeat: Array<[string, (i: string) => In]> = [
      ["files.create", (i) => ({ folderId: room, name: `${i}.txt`, content: { text: "x" }, mime: "text/plain" })],
      ["files.folder.create", (i) => ({ parentId: room, name: i })],
      ["goals.create", (i) => ({ projectId, title: i, finish: { kind: "owner", line: "x" }, deadline: Date.now() + 864e5, leadAgentId: agent.id })],
      ["projects.create", (i) => ({ type: "project", title: i })],
      ["tasks.create", (i) => ({ title: i })],
    ];
    for (const [cap, make] of repeat.filter(([c]) => !areas.length || areas.some((a) => c.startsWith(`${a}.`)))) {
      const twice = make(`twice-${cap.replaceAll(".", "-")}`);
      const a = await send(d.token, cap, twice, `same-${cap}`), b = await send(d.token, cap, twice, `same-${cap}`);
      if (a.status !== 200) { untried.set(`${cap} twice`, a.body.slice(0, 110)); continue; }
      if (b.status !== 200 || JSON.stringify(a.data) !== JSON.stringify(b.data)) hits.push(`TWICE ${cap}: second answer differs (${b.status}) ${b.body.slice(0, 120)}`);
      const cut = make(`cut-${cap.replaceAll(".", "-")}`);
      await send(d.token, cap, cut, `cut-${cap}`, AbortSignal.timeout(4)).catch(() => "cut off, as meant");
      let c = await send(d.token, cap, cut, `cut-${cap}`);
      for (let i = 0; i < 10 && c.status !== 200; i++) { await new Promise((r) => setTimeout(r, 200)); c = await send(d.token, cap, cut, `cut-${cap}`); }
      if (c.status !== 200) hits.push(`CUT OFF ${cap}: trying again does not work (${c.status}) ${c.body.slice(0, 120)}`);
      tried.push(`${cap} twice and cut off`);
    }

    const found = [...new Set(hits)];
    const say = (s: string): void => console.log(`ATK ${s}`);
    for (const s of [...new Set(said)].sort()) say(`said yes, nothing the owner sees changed: ${s}`);
    for (const s of setup) say(`SETUP DID NOT WORK ${s}`);
    for (const t of tried.sort()) say(`tried ${t}`);
    for (const [c, why] of [...untried].sort()) if (why !== "names nothing of the project") say(`not tried ${c}: ${why}`);
    for (const h of found.sort()) say(h);
    say(`${found.length} hits, ${tried.length} calls tried, ${[...untried.values()].filter((w) => w !== "names nothing of the project").length} not tried, ${Math.round((Date.now() - started) / 1000)} s (acts ${Math.round((Date.now() - before) / 1000)} s)`);
    assert.equal(found.length, 0, `${found.length} hits, listed above`);
  } finally {
    await d.stop();
  }
});
