// The read gate where a file is opened by an action on its way (Redaction for AI): an agent asks for one thing, and that thing opens a file. The agent's limit counts there as it does at the door.
// An action that reads gets the blacked-out text; one that writes or sends is refused, so [REDACTED] never lands in somebody's data and a hidden word never leaves. Previews and git keep the whole
// file: people need it, and what they hand an agent is gated on its own way out. The files half is the real module over sqlite.
// @reads /host/src/seams/agent-read.ts
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createInvoke, indexCapabilities } from "../host/src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../host/src/invoke.ts";
import { createAgentGate } from "../host/src/seams/agent-read.ts";
import type { CapabilityDef } from "../packages/contracts/src/types.ts";
import { agentGate } from "../modules/files/handlers/redact.ts";
import { redactWorld, INTAKE, SECRETS } from "../modules/files/fixtures/redact-world.ts";

type Effects = "read" | "write" | "outward";
const cap = (name: string, effects: Effects, module: string): CapabilityDef =>
  ({
    v: 1, name, module, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects,
    emits: [], idempotency: "natural", surfaces: {}, examples: [], ...(effects === "outward" ? { gate: { act: "none", why: "test", reason: "test" } } : {}),
  }) as unknown as CapabilityDef;

/** What each action got when it opened the file for itself. */
async function world() {
  const w = redactWorld(new DatabaseSync(":memory:"));
  const r = await w.roots();
  const root = r["projects"]!;
  const make = async (name: string, access: "on" | "redact" | "off") => {
    const folder = await w.folder(root, name);
    const id = await w.file(folder, `${name}.txt`, INTAKE);
    if (access !== "on") await w.call(w.ilian, "files.agent_access.set", { target: { type: "folder", id: folder }, value: access });
    return { folder, id };
  };
  const hidden = await make("hidden", "on"), unreviewed = await make("unreviewed", "redact"), closed = await make("closed", "off"), open = await make("open", "on");
  for (const s of SECRETS)
    await w.call(w.ilian, "files.marks.add", { target: { type: "file", id: hidden.id }, kind: "redact", shape: "span", text: s });
  await w.call(w.ilian, "files.review", { fileId: hidden.id });
  const host = w.ctxFor({ kind: "service", id: "svc_host" });
  const got: Record<string, unknown> = {};
  const caps: [string, Effects, string, string][] = [
    ["import.parse_csv", "read", "import", "files.read"],
    ["contacts.suppression.import", "write", "contacts", "files.read"],
    ["esign.send", "outward", "esign", "files.read"],
    ["mail.send", "outward", "mail", "files.get"],
    ["previews.render", "write", "previews", "files.read"],
    ["git.commit", "write", "git", "files.read"],
    ["inbox.match_new", "write", "inbox", "files.copy"],
    ["documents.look", "read", "documents", "files.get"],
    ["steps.run", "write", "steps-core", "files.read"],
  ];
  // the held request a yes lets run: it runs as the person, and only this row still knows which agent asked
  const held = { principal: { kind: "person", id: "usr_ilian" }, askedBy: undefined as string | undefined };
  const deps: InvokeDeps = {
    gate: { applies: () => null, park: async () => ({ taskId: "apr_1" }), verify: () => true, resume: async () => held } as unknown as InvokeDeps["gate"],
    caps: indexCapabilities([
      cap("files.read", "read", "files"), cap("files.get", "read", "files"), cap("files.copy", "write", "files"), cap("git.push", "outward", "git"), cap("gate.release", "write", "gate"),
      ...caps.map(([n, e, m]) => cap(n, e, m)),
    ]),
    validateInput: () => [],
    authorize: () => ({ effect: "allow", reason: "ok", decisionId: "dec_1", steps: [], obligations: [] }) as never,
    handler: (name) => {
      if (name === "files.read" || name === "files.get") return async (_c, input) => w.call(w.ilian, name, input as never);
      if (name === "files.copy") return async () => { got["copied"] = true; return {}; };
      if (name === "gate.release") return async (c, i) => c.call("steps.run" as never, i as never, { approvalToken: "yes_1", onBehalfOf: "usr_ilian" } as never);
      if (name === "git.push") return async () => { got["pushed"] = true; return {}; };
      const inner = caps.find(([n]) => n === name)![3];
      return async (ctx, input) => {
        const o = (await ctx.call(inner as never, { ...(input as object), ...(inner === "files.read" ? { as: "text" } : {}) })) as unknown;
        got[name] = o;
        return { done: true };
      };
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    agentGate: createAgentGate({ call: async (n, i) => (n === "files.agent_gate" ? agentGate(host, i) : { fileId: null, folderId: null }) }),
  };
  const invoke = createInvoke(deps);
  const agent: Omit<CtxSeed, "space"> = { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ilian", origin: "agent" };
  /** Runs it and says how it ended: what the action got, or why it was refused. */
  const go = async (name: string, input: object, seed: Omit<CtxSeed, "space"> = agent): Promise<string> => {
    delete got[name];
    try {
      await invoke(name, input, { space: "spc_1", ...seed } as CtxSeed);
      return JSON.stringify(got[name] ?? got["copied"] ?? got["pushed"] ?? null);
    } catch (e) {
      const x = (e as { error?: { code?: string; details?: { reason?: string } } }).error;
      if (!x) throw e;
      return `refused ${x.details?.reason ?? x.code ?? ""}`;
    }
  };
  return { w, go, hidden, unreviewed, closed, open, got, held };
}
const secretIn = (s: string): boolean => SECRETS.some((x) => s.includes(x));
const agentSeed = { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ilian", origin: "agent" };
const person: Omit<CtxSeed, "space"> = { principal: { kind: "person", id: "usr_ilian" }, origin: "api" };

test("an action that reads a file for an agent gets the blacked-out text, or nothing", async () => {
  const x = await world();
  const seen = await x.go("import.parse_csv", { fileId: x.hidden.id });
  assert.ok(!secretIn(seen), seen.slice(0, 200));
  assert.match(seen, /\[REDACTED\]/);
  assert.equal(await x.go("import.parse_csv", { fileId: x.unreviewed.id }), "refused needs_review");
  assert.equal(await x.go("import.parse_csv", { fileId: x.closed.id }), "refused agent_access_off");
  assert.ok(secretIn(await x.go("import.parse_csv", { fileId: x.open.id })), "a file with nothing hidden is read as it is");
  x.w.done();
});

test("an action that writes or sends is refused a file with hidden parts, so neither the word nor [REDACTED] goes anywhere", async () => {
  const x = await world();
  for (const name of ["contacts.suppression.import", "esign.send", "mail.send"])
    for (const f of [x.hidden, x.unreviewed, x.closed]) assert.match(await x.go(name, { fileId: f.id }), /^refused /, name);
  for (const name of ["contacts.suppression.import", "esign.send", "mail.send"])
    assert.doesNotMatch(await x.go(name, { fileId: x.open.id }), /^refused /, `${name} still works on a clear file`);
  x.w.done();
});

test("a file named in something an agent sends out is checked even when nobody looks it up", async () => {
  const x = await world();
  for (const f of [x.hidden, x.unreviewed, x.closed]) assert.match(await x.go("mail.send", { fileId: x.open.id, attachments: [f.id] }), /^refused /);
  assert.doesNotMatch(await x.go("mail.send", { fileId: x.open.id, attachments: [x.open.id] }), /^refused /);
  x.w.done();
});

test("a copy made on the way is refused like a copy asked for", async () => {
  const x = await world();
  for (const f of [x.hidden, x.unreviewed, x.closed]) assert.match(await x.go("inbox.match_new", { fileId: f.id }), /^refused /);
  x.w.done();
});

test("previews and git keep the whole file; an agent may not push one with hidden parts", async () => {
  const x = await world();
  for (const name of ["previews.render", "git.commit"]) assert.ok(secretIn(await x.go(name, { fileId: x.hidden.id })), name);
  for (const f of [x.hidden, x.unreviewed, x.closed]) assert.match(await x.go("git.push", { folderId: f.folder }), /^refused redacted_folder/);
  assert.doesNotMatch(await x.go("git.push", { folderId: x.open.folder }), /^refused /);
  x.w.done();
});

test("an agent may not show a file with hidden parts to somebody outside, or to anyone with the link", async () => {
  const x = await world();
  const host = x.w.ctxFor({ kind: "service", id: "svc_host" });
  const gate = createAgentGate({ call: async (_n, i) => agentGate(host, i) });
  const share = (fileId: string, kind: string, seed: object = agentSeed) => gate.before("files.share", "write", { fileId, subject: { kind, id: "x_1" } }, seed as never);
  for (const kind of ["link", "actor"]) {
    for (const f of [x.hidden, x.unreviewed, x.closed]) assert.equal((await share(f.id, kind))?.details?.["reason"], "redacted_file", kind);
    assert.equal(await share(x.open.id, kind), null, "a clear file is shared as before");
    assert.equal(await share(x.hidden.id, kind, person), null, "a person shares what they like");
  }
  assert.equal(await share(x.hidden.id, "person"), null, "a teammate gets the whole file from Files anyway");
  x.w.done();
});

test("the agent counts behind a step it wrote or chose the values for, and behind an answer a person said yes to for it", async () => {
  const x = await world();
  const wrote = { ...person, step: { automationId: "aut_1", stepId: "s1", wrote: { agentId: "agt_intake" } } } as unknown as Omit<CtxSeed, "space">;
  const asked = { ...person, askedBy: "agt_intake" } as unknown as Omit<CtxSeed, "space">;
  const chose = { ...person, step: { automationId: "aut_1", stepId: "s1", chosen: { agentId: "agt_intake" } } } as unknown as Omit<CtxSeed, "space">;
  for (const seed of [wrote, chose, asked]) {
    const s = await x.go("steps.run", { fileId: x.hidden.id }, seed);
    assert.ok(!secretIn(s), s.slice(0, 200));
    assert.match(s, /\[REDACTED\]/);
    assert.match(await x.go("steps.run", { fileId: x.closed.id }, seed), /^refused agent_access_off/);
  }
  x.w.done();
});

test("a request an agent asked for still counts as the agent's when it runs after a person said yes", async () => {
  const x = await world();
  const release = async (fileId: string): Promise<string> => {
    delete x.got["steps.run"];
    const end = await x.go("gate.release", { fileId }, person);
    return end.startsWith("refused") ? end : JSON.stringify(x.got["steps.run"]);
  };
  assert.ok(secretIn(await release(x.hidden.id)), "a request the person made alone gets the whole file");
  x.held.askedBy = "agt_intake";
  const seen = await release(x.hidden.id);
  assert.ok(!secretIn(seen), seen.slice(0, 200));
  assert.match(seen, /\[REDACTED\]/);
  assert.match(await release(x.closed.id), /^refused agent_access_off/);
  x.w.done();
});

test("an agent may not see the comparison of a proposed change to a file with hidden parts: nobody reviewed the proposed words", async () => {
  const x = await world();
  const writer = x.w.ctxFor({ kind: "agent", id: "agt_intake", actingFor: "usr_ilian", thread: "thr_1" });
  const gate = createAgentGate({ call: async (_n, i) => agentGate(x.w.ctxFor({ kind: "service", id: "svc_host" }), i) });
  const NEW = "Her brother is Tomas Rivera.";
  for (const f of [x.hidden, x.open]) await x.w.call(x.w.ilian, "files.folder.settings", { folderId: f.folder, reviewChanges: true });
  const compare = async (fileId: string, seed: object) => {
    const { changesetId } = (await x.w.call(writer, "files.write", { fileId, content: { text: `${INTAKE}\n${NEW}` } })) as { changesetId: string };
    const path = String((x.w.db.all("SELECT path FROM files_changeset_file WHERE changeset_id = ? AND file_id = ?", changesetId, fileId)[0] as { path: string }).path);
    const input = { changesetId, path };
    const output = await x.w.call(x.w.ilian, "changesets.diff", input);
    assert.ok(JSON.stringify(output).includes(NEW), "the comparison really holds the proposed words");
    return gate.after("changesets.diff", "read", input, output, seed as never);
  };
  const r = await compare(x.hidden.id, agentSeed);
  assert.equal((r as { refuse?: { details?: { reason?: string } } }).refuse?.details?.reason, "redacted_earlier_version");
  assert.ok(!JSON.stringify(r).includes(NEW));
  assert.ok(JSON.stringify(await compare(x.open.id, agentSeed)).includes(NEW), "a file with nothing hidden is compared as before");
  assert.ok(JSON.stringify(await compare(x.hidden.id, person)).includes(NEW), "a person sees every comparison");
  x.w.done();
});

test("a person gets the whole file through every action", async () => {
  const x = await world();
  for (const name of ["import.parse_csv", "contacts.suppression.import", "esign.send", "previews.render", "git.commit", "steps.run"])
    assert.ok(secretIn(await x.go(name, { fileId: x.hidden.id }, person)), name);
  assert.doesNotMatch(await x.go("mail.send", { fileId: x.hidden.id, attachments: [x.closed.id] }, person), /^refused /);
  assert.doesNotMatch(await x.go("git.push", { folderId: x.closed.folder }, person), /^refused /);
  x.w.done();
});
