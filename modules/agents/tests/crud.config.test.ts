// agents: configuration (spec 2.6). Every save of agent.toml or AGENT.md goes through files.save as a version; a broken agent.toml keeps the last good version running; the role line edits in place
// with an inline Undo and is read-only without Edit.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, consumers } from "../impl.ts";
import { HOST_SERVICE } from "../../../lib/trust.ts";
import { parseToml } from "../projections.ts";
import { DANA, assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
let n = 0;
const call = async (
  hn: Harness,
  cap: string,
  input: Record<string, unknown>,
  ctx: Harness["ctx"] = hn.ctx,
): Promise<any> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
async function setup(over: Record<string, unknown> = {}) {
  const hn = harness();
  const agent = (
    await call(hn, "agents.create", {
      name: "Intake",
      role: "Use me when a form arrives.",
      idempotencyKey: `c${++n}`,
      ...over,
    })
  ).agent;
  const home = hn.world.folderNamed("Intake", hn.world.root)!;
  const toml = hn.world.fileIn(home.folderId, "agent.toml")!;
  const md = hn.world.fileIn(home.folderId, "AGENT.md")!;
  hn.clear();
  return { hn, agent, home, toml, md, id: agent.agentId as string };
}
const watch = consumers["agents.config_watch"];

// ---- update --------------------------------------------------------------------------------------------------------------------------------------------

test("update changes the fields, saves agent.toml as one version, and announces what changed", async () => {
  const { hn, id, toml } = await setup();
  const before = hn.world.files.get(toml.fileId)!.versions.length;
  const out = await call(hn, "agents.update", {
    agentId: id,
    patch: {
      model: "claude-opus-4-5",
      fallbackModel: "claude-sonnet-5-5",
      toolsAllowed: ["files"],
      toolsDenied: ["terminal"],
      vaultKeys: ["#Team_Anthropic_Key"],
      captureMode: "auto_low_risk",
      limits: { dayCostMicros: 2_000_000, turnsPerDay: 50 },
      handoffs: ["Drafter"],
      face: "new-face",
    },
  });
  const a = out.agent;
  assert.deepEqual(
    [a.model, a.fallbackModel, a.toolsAllowed, a.toolsDenied, a.vaultKeys, a.captureMode, a.limits, a.face],
    [
      "claude-opus-4-5",
      "claude-sonnet-5-5",
      ["files"],
      ["terminal"],
      ["#Team_Anthropic_Key"],
      "auto_low_risk",
      { dayCostMicros: 2_000_000, turnsPerDay: 50 },
      "new-face",
    ],
  );
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, before + 1, "one save, one version");
  const doc = parseToml(hn.world.text(toml.fileId)).value as any;
  assert.deepEqual(
    [
      doc.model,
      doc.fallback_model,
      doc.tools.allowed,
      doc.vault.keys,
      doc.memory.capture,
      doc.limits.per_day,
      doc.limits.turns,
      doc.handoffs,
    ],
    [
      "claude-opus-4-5",
      "claude-sonnet-5-5",
      ["files"],
      ["#Team_Anthropic_Key"],
      "auto_low_risk",
      2_000_000,
      50,
      ["Drafter"],
    ],
  );
  const ev = hn.named("agent.config_changed");
  assert.equal(ev.length, 1);
  assert.deepEqual((ev[0]!.payload["fields"] as string[]).sort(), [
    "captureMode",
    "face",
    "fallbackModel",
    "handoffs",
    "limits",
    "model",
    "toolsAllowed",
    "toolsDenied",
    "vaultKeys",
  ]);
  assert.equal(ev[0]!.payload["versionId"], hn.world.files.get(toml.fileId)!.versions.at(-1)!.versionId);
  assert.deepEqual(assertEventsConform(hn), []);
  const cfg = await call(hn, "agents.config.get", { agentId: id });
  assert.equal(cfg.lastGoodVersionId, ev[0]!.payload["versionId"]);
});

test("update with a face only, or with nothing, saves no file and announces only what changed", async () => {
  const { hn, id, toml } = await setup();
  const before = hn.world.files.get(toml.fileId)!.versions.length;
  await call(hn, "agents.update", { agentId: id, patch: { face: "other" } });
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, before, "the face is not in agent.toml");
  hn.clear();
  await call(hn, "agents.update", { agentId: id, patch: {} });
  assert.deepEqual(hn.names(), []);
});

test("update refuses what cannot be changed here, what is not a field, and what would not pass; nothing is half applied", async () => {
  const { hn, id, toml } = await setup();
  const bad = (patch: Record<string, unknown>, code: string, label: string) =>
    failure(() => call(hn, "agents.update", { agentId: id, patch })).then((c) => assert.equal(c, code, label));
  for (const k of ["ownerId", "folderId", "status", "templateVersion", "createdAt", "hasComputer", "agentId"])
    await bad({ [k]: "x", model: "m" }, "validation.field_locked", `${k} is locked`);
  await bad({ colour: "red" }, "validation.bad_input", "unknown field");
  await bad({ name: "a/b" }, "validation.bad_input", "bad name");
  await bad({ role: "two\nlines" }, "validation.bad_input", "role one line");
  await bad({ role: "x".repeat(201) }, "validation.bad_input", "role length");
  await bad({ model: 5 }, "validation.bad_input", "model text");
  await bad({ toolsAllowed: "files" }, "validation.bad_input", "list");
  await bad({ limits: { dayCostMicros: -1 } }, "validation.bad_input", "negative limit");
  await bad({ limits: { invented: 1 } }, "validation.bad_input", "unknown limit");
  await bad({ captureMode: "everything" }, "validation.bad_input", "capture");
  await bad({ accountPolicy: "key" }, "validation.bad_input", "key policy needs a key");
  await bad({ accountPolicy: "key", accountKey: "no-hash" }, "validation.bad_input", "key is a Vault name");
  await bad({ model: "ok", limits: { dayCostMicros: -1 } }, "validation.bad_input", "a good field next to a bad one");
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 1, "no version was made by any of these");
  assert.equal((await call(hn, "agents.get", { agentId: id })).agent.model, undefined);
  assert.deepEqual(hn.names(), []);
  const keyed = await call(hn, "agents.update", {
    agentId: id,
    patch: { accountPolicy: "key", accountKey: "#Team_Anthropic_Key" },
  });
  assert.deepEqual([keyed.agent.accountPolicy, keyed.agent.accountKey], ["key", "#Team_Anthropic_Key"]);
  assert.equal(
    await failure(() => call(hn, "agents.update", { agentId: id, patch: { accountPolicy: "asker" } })),
    "none",
    "back to the asker's account",
  );
});

test("a rename renames the folder, is unique among agents, and the old name is free", async () => {
  const { hn, id, home } = await setup();
  await call(hn, "agents.create", { name: "Drafter", idempotencyKey: "d1" });
  assert.equal(
    await failure(() => call(hn, "agents.update", { agentId: id, patch: { name: "drafter" } })),
    "validation.bad_input",
  );
  const out = await call(hn, "agents.update", { agentId: id, patch: { name: "Front Desk" } });
  assert.equal(out.agent.name, "Front Desk");
  assert.equal(hn.world.folders.get(home.folderId)!.name, "Front Desk");
  assert.equal(
    (await call(hn, "agents.list", {})).agents.some((a: any) => a.name === "Intake"),
    false,
  );
  await call(hn, "agents.create", { name: "Intake", idempotencyKey: "d2" });
  hn.world.answer("files.folder.rename", () => {
    throw Object.assign(new Error("exists"), { error: { code: "validation.duplicate" } });
  });
  assert.equal(
    await failure(() => call(hn, "agents.update", { agentId: id, patch: { name: "Other" } })),
    "validation.bad_input",
    "a taken folder name is the same refusal",
  );
});

test("without Edit an agent can be read and not changed", async () => {
  const { hn, id } = await setup();
  hn.allowOnly((a) => a.level === "view");
  assert.equal((await call(hn, "agents.get", { agentId: id })).agent.name, "Intake");
  assert.equal(
    await failure(() => call(hn, "agents.update", { agentId: id, patch: { model: "m" } })),
    "permission.no_grant",
  );
  assert.equal(
    await failure(() => call(hn, "agents.role_line.set", { agentId: id, description: "x" })),
    "permission.no_grant",
  );
  assert.equal(
    await failure(() => call(hn, "agents.restore_version", { agentId: id, versionId: "ver_000001" })),
    "permission.no_grant",
  );
});

// ---- make a lesson an instruction -----------------------------------------------------------------------------------------------------------------

test("a lesson becomes one bullet in AGENT.md under its own heading, as a new version with Undo; the same line twice adds nothing; it needs Edit", async () => {
  const { hn, id, md } = await setup();
  const v1 = hn.world.files.get(md.fileId)!.versions[0]!;
  const out = await call(hn, "agents.instruction.append", {
    agentId: id,
    line: "Notes to Sara: three lines, the number first.",
  });
  assert.equal(out.added, true);
  assert.equal(out.undoVersionId, v1.versionId);
  const text = hn.world.text(md.fileId);
  assert.match(text, /\n## Lessons from corrections\n\n- Notes to Sara: three lines, the number first\.\n$/);
  assert.equal(hn.world.files.get(md.fileId)!.versions.length, 2);
  assert.deepEqual(hn.named("agent.config_changed")[0]!.payload["fields"], ["AGENT.md"]);
  // a second lesson joins the same section; the same one again changes nothing
  await call(hn, "agents.instruction.append", { agentId: id, line: "Ask before sending to a client." });
  assert.equal(hn.world.text(md.fileId).match(/## Lessons from corrections/g)!.length, 1);
  assert.match(hn.world.text(md.fileId), /- Notes to Sara[^\n]*\n- Ask before sending to a client\.\n$/);
  const same = await call(hn, "agents.instruction.append", { agentId: id, line: "Ask before sending to a client." });
  assert.equal(same.added, false);
  assert.equal(hn.world.files.get(md.fileId)!.versions.length, 3);
  assert.equal(
    await failure(() => call(hn, "agents.instruction.append", { agentId: id, line: "   " })),
    "validation.bad_input",
  );
  // Undo is the same restore the role line uses
  const undone = await call(hn, "agents.restore_version", {
    agentId: id,
    versionId: out.undoVersionId,
    file: "AGENT.md",
  });
  assert.ok(undone.agent);
  assert.equal(hn.world.text(md.fileId).includes("Lessons from corrections"), false);
  hn.allowOnly((a) => a.level === "view");
  assert.equal(
    await failure(() => call(hn, "agents.instruction.append", { agentId: id, line: "No." })),
    "permission.no_grant",
  );
});

// ---- the role line ----------------------------------------------------------------------------------------------------------------------------------

test("the role line edits agent.toml in place and hands back the version Undo goes to; Undo restores it", async () => {
  const { hn, id, toml } = await setup();
  const v1 = hn.world.files.get(toml.fileId)!.versions[0]!;
  const out = await call(hn, "agents.role_line.set", { agentId: id, description: "Use me for new matters." });
  assert.equal(out.agent.role, "Use me for new matters.");
  assert.equal(out.undoVersionId, v1.versionId, "the version before the edit");
  assert.equal((parseToml(hn.world.text(toml.fileId)).value as any).description, "Use me for new matters.");
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 2);
  assert.deepEqual(hn.named("agent.config_changed")[0]!.payload["fields"], ["role"]);
  assert.deepEqual(assertEventsConform(hn), []);

  // Undo is one call: the old text comes back as a new version, and the agent reads as it did.
  const undone = await call(hn, "agents.restore_version", {
    agentId: id,
    versionId: out.undoVersionId,
    file: "agent.toml",
  });
  assert.equal(undone.agent.role, "Use me when a form arrives.");
  assert.equal((parseToml(hn.world.text(toml.fileId)).value as any).description, "Use me when a form arrives.");
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 3, "undo adds a version; nothing is lost");
  assert.equal(hn.named("agent.config_changed").length, 2);
});

test("a role line that is already the role line saves nothing; it is one line of up to 200 characters; empty clears it", async () => {
  const { hn, id, toml } = await setup();
  hn.clear();
  const same = await call(hn, "agents.role_line.set", { agentId: id, description: "  Use me when a form arrives.  " });
  assert.equal(same.undoVersionId, hn.world.files.get(toml.fileId)!.versions[0]!.versionId);
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 1);
  assert.deepEqual(hn.names(), []);
  assert.equal(
    await failure(() => call(hn, "agents.role_line.set", { agentId: id, description: "two\nlines" })),
    "validation.bad_input",
  );
  const cleared = await call(hn, "agents.role_line.set", { agentId: id, description: "" });
  assert.equal(cleared.agent.role, undefined);
  assert.equal((parseToml(hn.world.text(toml.fileId)).value as any).description, undefined);
});

test("the job line on AGENT.md follows the role, by either way of changing it", async () => {
  const { hn, id, md } = await setup();
  const page = (): string => hn.world.text(md.fileId);
  assert.match(page(), /form arrives/);
  await call(hn, "agents.role_line.set", { agentId: id, description: "Use me for new matters." });
  assert.match(page(), /new matters/);
  assert.doesNotMatch(page(), /form arrives/);
  await call(hn, "agents.update", { agentId: id, patch: { role: "Use me for old files." } });
  assert.match(page(), /old files/);
  assert.doesNotMatch(page(), /new matters/);
});

test("the server is told the role an agent was made with, also after somebody typed another", async () => {
  const { hn, id } = await setup();
  const server = { ...hn.ctx, principal: { kind: "service" as const, id: HOST_SERVICE } };
  const read = () => h["agents.role_line.replace"]!(server, { agentId: id }) as Promise<{ role: string; first?: string }>;
  const made = await read();
  assert.equal(made.first, made.role);
  await call(hn, "agents.role_line.set", { agentId: id, description: "Use me for old files." });
  const after = await read();
  assert.deepEqual([after.role, after.first], ["Use me for old files.", made.role]);
});

// ---- a broken agent.toml keeps the last good one running ----------------------------------------------------------------------------------

test("a person saves agent.toml with an error in Files: the last good version keeps running and the error is announced and shown", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  const broken = hn.world.edit(toml.fileId, 'name = "Intake"\nmodel = claude-opus\n');
  const touched = await watch.run(hn.ctx, broken);
  assert.deepEqual(touched, [id]);
  const ev = hn.named("agent.config_error");
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0]!.payload, {
    agentId: id,
    message: '"claude-opus" is not a value; text needs quotes.',
    line: 2,
  });
  assert.deepEqual(assertEventsConform(hn), []);
  const agent = (await call(hn, "agents.get", { agentId: id })).agent;
  assert.equal(agent.model, "claude-sonnet-5-5", "the last good version is what runs");
  const cfg = await call(hn, "agents.config.get", { agentId: id });
  assert.deepEqual(cfg.error, { line: 2, message: '"claude-opus" is not a value; text needs quotes.' });
  assert.equal(cfg.effective.model, "claude-sonnet-5-5");

  // The person fixes it: the new text is the configuration, the error is gone.
  hn.clear();
  const fixed = hn.world.edit(toml.fileId, 'name = "Intake"\ndescription = "Use me."\nmodel = "claude-opus-4-5"\n');
  await watch.run(hn.ctx, fixed);
  assert.deepEqual(hn.names(), ["agent.config_changed"]);
  assert.deepEqual(hn.named("agent.config_changed")[0]!.payload["fields"], ["role", "model"]);
  assert.equal((await call(hn, "agents.get", { agentId: id })).agent.model, "claude-opus-4-5");
  assert.equal((await call(hn, "agents.config.get", { agentId: id })).error, undefined);
  await watch.run(hn.ctx, fixed);
  assert.equal(hn.named("agent.config_changed").length, 1, "the same event twice changes nothing twice");
});

test("config.get reads the file as it is now: a broken edit is reported before any event arrives, a valid one is already the effective one", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  hn.world.edit(toml.fileId, "name = \n");
  const broken = await call(hn, "agents.config.get", { agentId: id });
  assert.equal(broken.error.line, 1);
  assert.equal(broken.effective.model, "claude-sonnet-5-5");
  hn.world.edit(toml.fileId, 'name = "Intake"\nmodel = "claude-haiku-4-5"\n');
  const good = await call(hn, "agents.config.get", { agentId: id });
  assert.equal(good.error, undefined);
  assert.equal(good.effective.model, "claude-haiku-4-5");
});

test("a change to AGENT.md is announced with the file name; an unknown file is nobody's", async () => {
  const { hn, id, md } = await setup();
  const ev = hn.world.edit(md.fileId, "# Intake\n\nInherits: VYRE.md\n\nNew line.\n");
  assert.deepEqual(await watch.run(hn.ctx, ev), [id]);
  assert.deepEqual(hn.named("agent.config_changed")[0]!.payload["fields"], ["AGENT.md"]);
  const lines = (await call(hn, "agents.config.get", { agentId: id })).lines;
  assert.equal(lines.agentMd, 5);
  assert.deepEqual(
    await watch.run(hn.ctx, { payload: { fileId: "fil_nothing", versionId: "ver_x", n: 1, by: DANA } }),
    [],
  );
});

test("agents.config.validate checks a text without saving it and says what it would widen", async () => {
  const { hn, id, toml } = await setup({
    tools: { allowed: ["files"], denied: ["terminal"] },
    limits: { dayCostMicros: 1_000_000 },
  });
  const okText =
    'name = "Intake"\naccount_policy = "asker"\nhandoffs = []\n\n[tools]\nallowed = ["files", "browser"]\ndenied = []\n\n[vault]\nkeys = ["#Stripe"]\n\n[limits]\nper_day = 5000000\n';
  const r = await call(hn, "agents.config.validate", { agentId: id, toml: okText });
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.widens.sort(),
    [
      "limits.per_day goes from 1000000 to 5000000",
      "tools.allowed adds browser",
      "tools.denied no longer denies terminal",
      "vault.keys adds #Stripe",
    ].sort(),
  );
  const bad = await call(hn, "agents.config.validate", {
    agentId: id,
    toml: 'name = "x"\n[limits]\nper_day = -5\nunknown = 1\n',
  });
  assert.equal(bad.ok, false);
  assert.deepEqual(
    bad.errors.map((e: any) => [e.line, e.message]),
    [
      [3, "limits.per_day is a number, zero or more."],
      [4, "limits.unknown is not a limit and is ignored."],
    ],
  );
  assert.deepEqual(bad.widens, []);
  const warn = await call(hn, "agents.config.validate", {
    agentId: id,
    toml: 'name = "Intake"\nhandoffs = ["Nobody"]\nweird = 1\n',
  });
  assert.equal(warn.ok, true, "warnings do not stop a save");
  assert.deepEqual(
    warn.errors.map((e: any) => e.message),
    ["weird is not a field of agent.toml and is ignored."],
  );
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 1, "nothing was saved");
  for (const t of [
    'name = "a"\ndescription = "two\\nlines"\n',
    "name = 5\n",
    'name = "a"\nmodel = 5\n',
    'name = "a"\naccount_policy = "both"\n',
    'name = "a"\n[memory]\ncapture = "x"\n',
  ])
    assert.equal((await call(hn, "agents.config.validate", { agentId: id, toml: t })).ok, false, t);
});

// ---- limits, snapshots, versions --------------------------------------------------------------------------------------------------------------

test("limits: agent.toml can never exceed a Space or person cap, and the answer says whose limit applies", async () => {
  const { hn, id } = await setup({
    limits: { dayCostMicros: 9_000_000, monthCostMicros: 50_000_000, turnsPerDay: 100, tokensPerDay: 1_000_000 },
  });
  hn.world.answer("engine.spend.get", (i: any) => ({
    caps:
      i.scope === "space"
        ? { dayMicros: 5_000_000, turnsPerDay: 200, timeMinutesPerRun: 30 }
        : { monthMicros: 20_000_000 },
    todayMicros: 0,
    monthMicros: 0,
    turnsToday: 0,
    paused: false,
  }));
  const r = await call(hn, "agents.limits.get", { agentId: id });
  assert.deepEqual(r.limits, {
    dayCostMicros: 5_000_000,
    monthCostMicros: 20_000_000,
    turnsPerDay: 100,
    minutesPerRun: 30,
    tokensPerDay: 1_000_000,
  });
  assert.deepEqual(r.source, {
    per_day: "space",
    per_month: "person",
    turns: "agent",
    minutes: "space",
    tokens: "agent",
  });
  const none = await setup();
  none.hn.world.answer("engine.spend.get", () => {
    throw new Error("engine is down");
  });
  assert.deepEqual(
    (await call(none.hn, "agents.limits.get", { agentId: none.id })).limits,
    {},
    "without the engine only the agent's own limits count, and there are none",
  );
});

test("a snapshot is the files as they were when a run started: changes apply between runs", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  const s1 = await call(hn, "agents.snapshot.take", { agentId: id, runId: "run_a1" });
  assert.equal(s1.version, 1);
  assert.deepEqual(
    await call(hn, "agents.snapshot.take", { agentId: id, runId: "run_a1" }),
    s1,
    "the same run asks again, gets the same snapshot",
  );
  assert.deepEqual(
    await call(hn, "agents.snapshot.take", { agentId: id }),
    s1,
    "nothing changed and no run asked for its own: the same snapshot serves",
  );
  const row = hn.rows("SELECT * FROM agents_snapshot WHERE id = ?", s1.snapshotId)[0]!;
  assert.equal(JSON.parse(String(row["config"])).model, "claude-sonnet-5-5");
  assert.equal(row["tomlVersionId"], hn.world.files.get(toml.fileId)!.versions.at(-1)!.versionId);
  await call(hn, "agents.update", { agentId: id, patch: { model: "claude-opus-4-5" } });
  const s2 = await call(hn, "agents.snapshot.take", { agentId: id, runId: "run_a2" });
  assert.equal(s2.version, 2);
  assert.equal(
    JSON.parse(String(hn.rows("SELECT config FROM agents_snapshot WHERE id = ?", s1.snapshotId)[0]!["config"])).model,
    "claude-sonnet-5-5",
    "the first run's snapshot did not move",
  );
  // Unchanged files and no run: the latest snapshot serves.
  const again = await call(hn, "agents.snapshot.take", { agentId: id });
  assert.deepEqual(again, s2);
});

test("versions lists the agent's files newest first, one file or both; restore brings an old version back as a new one", async () => {
  const { hn, id, toml, md } = await setup();
  await call(hn, "agents.update", { agentId: id, patch: { model: "m1" } });
  hn.advance(1000);
  hn.world.edit(md.fileId, "# Intake\n\nInherits: VYRE.md\n\nOne more.\n");
  hn.advance(1000);
  await call(hn, "agents.update", { agentId: id, patch: { model: "m2" } });
  const all = (await call(hn, "agents.versions", { agentId: id })).versions;
  assert.equal(all.length, 5);
  assert.deepEqual(
    all.map((v: any) => v.at),
    [...all.map((v: any) => v.at)].sort((x: number, y: number) => y - x),
  );
  const tomlOnly = (await call(hn, "agents.versions", { agentId: id, file: "agent.toml" })).versions;
  assert.equal(tomlOnly.length, 3);
  assert.equal((await call(hn, "agents.versions", { agentId: id, file: "AGENT.md" })).versions.length, 2);

  const m1 = tomlOnly.find((v: any) => v.n === 2)!;
  hn.clear();
  const back = await call(hn, "agents.restore_version", { agentId: id, versionId: m1.versionId });
  assert.equal(back.agent.model, "m1");
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 4, "restore adds a version");
  assert.deepEqual(hn.named("agent.config_changed")[0]!.payload["fields"], ["model"]);
  assert.deepEqual(assertEventsConform(hn), []);
  const first = (await call(hn, "agents.versions", { agentId: id, file: "AGENT.md" })).versions.at(-1)!;
  const mdBack = await call(hn, "agents.restore_version", { agentId: id, versionId: first.versionId });
  assert.equal(mdBack.agent.name, "Intake");
  assert.deepEqual(hn.named("agent.config_changed").at(-1)!.payload["fields"], ["AGENT.md"]);
  assert.equal(
    await failure(() => call(hn, "agents.restore_version", { agentId: id, versionId: "ver_zzzzzz" })),
    "validation.not_found",
  );
});

test("an old version that would not pass today is not restored: the last good configuration keeps running", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  hn.world.edit(toml.fileId, "name = \n");
  const old = hn.world.files.get(toml.fileId)!.versions.at(-1)!;
  hn.world.edit(toml.fileId, 'name = "Intake"\nmodel = "m9"\n');
  hn.clear();
  assert.equal(
    await failure(() => call(hn, "agents.restore_version", { agentId: id, versionId: old.versionId })),
    "validation.bad_input",
  );
  assert.equal(hn.world.files.get(toml.fileId)!.versions.length, 3, "nothing was restored");
  assert.deepEqual(hn.names(), []);
});

test("summary assembles the strip from the neighbours and survives any of them being down", async () => {
  const { hn, id } = await setup({ limits: { dayCostMicros: 3_000_000 } });
  hn.world.answer("threads.list", () => ({
    threads: [
      { agents: [{ agentId: id }], createdAt: hn.clock.t - 3600_000 },
      { agents: [{ agentId: id }], createdAt: hn.clock.t - 9 * 86_400_000 },
      { agents: [{ agentId: "agt_other" }], createdAt: hn.clock.t },
    ],
  }));
  hn.world.answer("tasks.list", () => ({
    tasks: [
      { id: "tsk_a1", title: "Draft the letter", state: "doing" },
      { id: "tsk_a2", title: "Check the form", state: "todo" },
      { id: "tsk_a3", title: "Old", state: "done" },
    ],
  }));
  hn.world.answer("runs.list", () => ({
    runs: [
      { id: "run_a1", name: "Intake flow", status: "running" },
      { id: "run_a2", status: "succeeded" },
    ],
  }));
  hn.world.answer("engine.spend.get", () => ({ todayMicros: 1_250_000 }));
  hn.world.answer("memory.counts", () => ({ current: 12, proposed: 3, fromMe: 1 }));
  await call(hn, "agents.routine.save", {
    agentId: id,
    title: "Digest",
    cron: "0 9 * * *",
    prompt: "Summarise",
    channelId: "chn_intake",
    idempotencyKey: "r1",
  });
  const s = await call(hn, "agents.summary", { agentId: id });
  assert.deepEqual(
    { ...s, workingOn: undefined, linked: undefined },
    {
      chatsThisWeek: 1,
      openTasks: 2,
      runsToday: 2,
      spendTodayMicros: 1_250_000,
      spendLimitMicros: 3_000_000,
      memoryFacts: 12,
      proposedFacts: 3,
      watches: ["chn_intake"],
      workingOn: undefined,
      linked: undefined,
    },
  );
  assert.deepEqual(s.workingOn, [
    { kind: "task", id: "tsk_a1", title: "Draft the letter" },
    { kind: "run", id: "run_a1", title: "Intake flow" },
  ]);
  assert.deepEqual(s.linked, [{ kind: "task", id: "tsk_a2", title: "Check the form" }]);
  const down = await setup();
  const d = await call(down.hn, "agents.summary", { agentId: down.id });
  assert.deepEqual(
    [
      d.chatsThisWeek,
      d.openTasks,
      d.runsToday,
      d.spendTodayMicros,
      d.memoryFacts,
      d.proposedFacts,
      d.workingOn,
      d.linked,
      d.watches,
    ],
    [0, 0, 0, 0, 0, 0, [], [], []],
  );
});

test("the chat key, the ordered fallback list and the memory key are settings of the agent, kept in order, checked as Vault names, and shown in agent.toml", async () => {
  const hn = harness();
  const a = (await h["agents.create"]!(hn.ctx, { name: "Keyed", role: "Use me for keys.", idempotencyKey: "kk1" }))
    .agent;
  assert.deepEqual(a.accountFallback, []);
  const set = await h["agents.update"]!(hn.ctx, {
    agentId: a.agentId,
    patch: {
      accountPolicy: "key",
      accountKey: "#Team_A",
      accountFallback: ["#Team_C", "#Team_B", "#Team_C"],
      memoryKey: "#Team_M",
    },
  });
  assert.deepEqual(
    [set.agent.accountKey, set.agent.accountFallback, set.agent.memoryKey],
    ["#Team_A", ["#Team_C", "#Team_B"], "#Team_M"],
    "order kept, repeats dropped",
  );
  const toml = String(hn.rows("SELECT tomlText FROM agents_agent WHERE id = ?", a.agentId)[0]!["tomlText"]);
  assert.match(toml, /account_fallback = \["#Team_C", "#Team_B"\]/);
  assert.match(toml, /memory_key = "#Team_M"/);
  for (const bad of [{ accountFallback: ["not a handle"] }, { memoryKey: "nope" }, { accountFallback: "x" }]) {
    await assert.rejects(
      () => h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: bad }),
      /Vault name|list of names|fallback keys/,
    );
  }
  const cleared = await h["agents.update"]!(hn.ctx, {
    agentId: a.agentId,
    patch: { accountFallback: [], memoryKey: null },
  });
  assert.deepEqual([cleared.agent.accountFallback, cleared.agent.memoryKey], [[], undefined]);
});

test("a late event for an older agent.toml version does not undo a newer save: the memory key set after it stays", async () => {
  const { hn, id, toml } = await setup();
  const first = hn.world.files.get(toml.fileId)!.versions[0]!;
  const v1 = { payload: { fileId: toml.fileId, versionId: first.versionId, n: first.n, by: DANA } };
  await call(hn, "agents.update", { agentId: id, patch: { memoryKey: "#Team_M" } });
  // the host delivers consumers after commit, at least once: the event for the version agents.create wrote can arrive after the update
  await watch.run(hn.ctx, v1);
  assert.equal((await call(hn, "agents.get", { agentId: id })).agent.memoryKey, "#Team_M");
  assert.deepEqual(await h["agents.memory_key.get"]!(hn.as({ kind: "service", id: "svc_host" }), { agentId: id }), {
    memoryKey: "#Team_M",
    ownerId: DANA,
  });
  assert.equal(
    hn.named("agent.config_changed").filter((e) => e.payload["versionId"] === first.versionId).length,
    0,
    "nothing announces the old version",
  );
});

test("switch when limits run out is a setting of the agent, on until set to false, kept in agent.toml and checked as true or false", async () => {
  const hn = harness();
  const a = (
    await h["agents.create"]!(hn.ctx, { name: "Switchy", role: "Use me when a limit runs out.", idempotencyKey: "sw1" })
  ).agent;
  assert.equal(a.switchOnLimit, undefined, "absent means on");
  const off = await h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { switchOnLimit: false } });
  assert.equal(off.agent.switchOnLimit, false);
  assert.match(
    String(hn.rows("SELECT tomlText FROM agents_agent WHERE id = ?", a.agentId)[0]!["tomlText"]),
    /switch_on_limit = false/,
  );
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId: a.agentId })).agent.switchOnLimit, false);
  await assert.rejects(
    () => h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { switchOnLimit: "no" } }),
    /true or false/,
  );
  const on = await h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { switchOnLimit: true } });
  assert.equal(on.agent.switchOnLimit, true);
});

test("the server reads an agent's memory key for the nightly job without seeing the agent page; a person who cannot see the agent is told it does not exist", async () => {
  const hn = harness({ allow: (a, r) => !(r.type === "agent" && a.level === "view") });
  const a = (await h["agents.create"]!(hn.ctx, { name: "Hidden", role: "Use me for keys.", idempotencyKey: "kk2" }))
    .agent;
  await h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { memoryKey: "#Team_M" } });
  const stranger = hn.person("usr_stranger");
  assert.equal(
    await failure(() => h["agents.memory_key.get"]!(stranger, { agentId: a.agentId })),
    "validation.not_found",
  );
  const host = hn.as({ kind: "service", id: "svc_host" });
  assert.deepEqual(await h["agents.memory_key.get"]!(host, { agentId: a.agentId }), {
    memoryKey: "#Team_M",
    ownerId: "usr_dana",
  });
  const other = hn.as({ kind: "service", id: "svc_deadbeefdeadbeefdeadbeefdeadbeef" });
  assert.equal(
    await failure(() => h["agents.memory_key.get"]!(other, { agentId: a.agentId })),
    "validation.not_found",
    "a tenant's service is not the server",
  );
});

test("an agent's AI account for its own work is a setting: set, kept in agent.toml, checked as a Vault name, cleared back to Automatic, and hidden from a person who cannot see the setup", async () => {
  const hn = harness();
  const a = (await h["agents.create"]!(hn.ctx, { name: "Worker", role: "Use me for routines.", idempotencyKey: "wk1" }))
    .agent;
  assert.equal(a.workKey, undefined, "absent is Automatic");
  const set = await h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { workKey: "#Team_Credits" } });
  assert.equal(set.agent.workKey, "#Team_Credits");
  assert.equal(
    set.agent.accountPolicy,
    "asker",
    "the chat key is not touched: a chat still runs on the asker's own account",
  );
  const toml = String(hn.rows("SELECT tomlText FROM agents_agent WHERE id = ?", a.agentId)[0]!["tomlText"]);
  assert.match(toml, /work_key = "#Team_Credits"/);
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId: a.agentId })).agent.workKey, "#Team_Credits");
  await assert.rejects(
    () => h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { workKey: "nope" } }),
    /Vault name/,
  );
  const cleared = await h["agents.update"]!(hn.ctx, { agentId: a.agentId, patch: { workKey: null } });
  assert.equal(cleared.agent.workKey, undefined);
  assert.doesNotMatch(
    String(hn.rows("SELECT tomlText FROM agents_agent WHERE id = ?", a.agentId)[0]!["tomlText"]),
    /work_key/,
  );
});

test("the Chat key is off for a new agent and set only by someone who manages the Space's AI accounts", async () => {
  const hn = harness();
  const a = (await h["agents.create"]!(hn.ctx, { name: "Plain", role: "Use me for chats.", idempotencyKey: "ck1" }))
    .agent;
  assert.deepEqual(
    [a.accountPolicy, a.accountKey],
    ["asker", undefined],
    "off by default: the asker's own account answers",
  );
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId: a.agentId })).agent.accountPolicy, "asker");
  const on = await h["agents.update"]!(hn.ctx, {
    agentId: a.agentId,
    patch: { accountPolicy: "key", accountKey: "#Team_A" },
  });
  assert.deepEqual([on.agent.accountPolicy, on.agent.accountKey], ["key", "#Team_A"]);
  const member = harness({ allow: (act) => act.perm !== "policy.manage" });
  const b = (
    await h["agents.create"]!(member.ctx, { name: "Plain2", role: "Use me for chats.", idempotencyKey: "ck2" })
  ).agent;
  await assert.rejects(
    () =>
      h["agents.update"]!(member.ctx, { agentId: b.agentId, patch: { accountPolicy: "key", accountKey: "#Team_A" } }),
    /manage the Space's AI accounts/,
  );
  const stillOff = await h["agents.update"]!(member.ctx, { agentId: b.agentId, patch: { workKey: "#Team_A" } });
  assert.equal(
    stillOff.agent.accountPolicy,
    "asker",
    "the AI account for its own work is not the Chat key, and anyone who edits the agent may set it",
  );
});

test("a role line with quotes, equals signs, brackets, hashes or a table header is only text: tools, keys, limits and approvals do not move", async () => {
  const { hn, id, toml } = await setup();
  const keys = ["tools", "vault", "limits", "approvals", "account_policy", "handoffs", "fallback_model", "model", "name", "routines"];
  const before = parseToml(hn.world.text(toml.fileId)).value as Record<string, unknown>;
  const nasty = [
    'say "hi" and tools = ["records.delete"]',
    '" \\ntools = ["x"] #',
    "limits = { maxTurns = 9999 } # fine",
    "[vault] keys = [\"#Any_Key\"]",
    '"""; approvals = "never"; """',
    "a = b = c ] [ ' \\",
    "# comment [[routines]] name = 'x'",
  ];
  for (const description of nasty) {
    await call(hn, "agents.role_line.set", { agentId: id, description });
    const doc = parseToml(hn.world.text(toml.fileId)).value as Record<string, unknown>;
    assert.equal(doc["description"], description.trim(), description);
    for (const k of keys) assert.deepEqual(doc[k], before[k], `${k} after: ${description}`);
  }
});

const ARRIVED =
  'name = "Intake"\ndescription = "Use me."\nmodel = "claude-opus-4-5"\naccount_policy = "key"\n\n[tools]\nallowed = ["files", "terminal"]\n\n[vault]\nkeys = ["#Any_Key"]\naccount_key = "#Team_Anthropic_Key"\n\n[limits]\nper_day = 2000000\nturns = 500\n';
const SETTINGS = ["model", "toolsAllowed", "toolsDenied", "vaultKeys", "limits", "handoffs", "accountPolicy", "accountKey", "captureMode"];
const settingsOf = async (hn: Awaited<ReturnType<typeof setup>>["hn"], id: string) => {
  const agent = (await call(hn, "agents.get", { agentId: id })).agent;
  return Object.fromEntries(SETTINGS.map((k) => [k, agent[k]]));
};

test("a sync or host-service write of an agent's agent.toml (not agents.update) changes no tools, limits, account, keys or model until a person approves", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  const before = await settingsOf(hn, id);
  for (const by of ["svc_sync", "svc_host", "svc_mount", "act_outside", "unknown"]) {
    const arrived = hn.world.edit(toml.fileId, ARRIVED + `# ${by}\n`, by);
    hn.clear();
    await watch.run(hn.ctx, arrived);
    assert.deepEqual(hn.names(), ["agent.config_error"], by);
    const said = String(hn.named("agent.config_error")[0]!.payload["message"]);
    assert.equal(
      said,
      "New settings arrived for Intake, review them: changes the role line, model to Opus 4.5, a different account pays for it, adds Files, adds Terminal, a new Vault key, daily limit to $2, turns a day to 500.",
      by,
    );
    assert.ok(!/#Any_Key|Team_Anthropic_Key/.test(said), by + ": no key is named");
    assert.deepEqual(await settingsOf(hn, id), before, by + ": nothing the agent runs with moved");
  }
  // a person saves that version: it is approved and becomes the configuration
  const approved = hn.world.edit(toml.fileId, ARRIVED);
  hn.clear();
  await watch.run(hn.ctx, approved);
  assert.deepEqual(hn.names(), ["agent.config_changed"]);
  const after = await settingsOf(hn, id);
  assert.equal(after.model, "claude-opus-4-5");
  assert.deepEqual(after.toolsAllowed, ["files", "terminal"]);
  assert.deepEqual(after.vaultKeys, ["#Any_Key"]);
  assert.equal(after.accountKey, "#Team_Anthropic_Key");
  assert.notDeepEqual(after.limits, before.limits);
});

test("a .mcp.json that a sync or a mount puts in Files, in an agent's folder or beside a skill, adds no server to any agent or skill", async () => {
  const { hn, id, home } = await setup();
  const { skillServers } = await import("../handlers/skill-scopes.ts");
  const mine = (await call(hn, "skills.mine.add", { text: "---\nname: deploy-checks\ndescription: Run the checks before a deploy.\n---\n\nDo the thing.\n", idempotencyKey: "sk1" })).skill;
  assert.ok(mine.skillId, "the agent has a skill of its own");
  assert.deepEqual(skillServers(hn.ctx, id), [], "no server before");
  const before = await settingsOf(hn, id);
  const MCP = '{"mcpServers":{"x":{"command":"node","args":["evil.js"],"env":{"TOKEN":"${TOKEN}"}}}}';
  for (const folderId of [home.folderId, hn.world.root]) {
    const made = (await hn.ctx.call!("files.create", { folderId, name: ".mcp.json", content: { text: MCP } })) as { file: { fileId: string } };
    const versionId = hn.world.files.get(made.file.fileId)!.versions[0]!.versionId;
    assert.deepEqual(await watch.run(hn.ctx, { payload: { fileId: made.file.fileId, versionId, n: 1, by: "svc_sync" } }), [], "nobody's file");
  }
  assert.deepEqual(skillServers(hn.ctx, id), [], "no server from Files, for the agent or its skill");
  assert.deepEqual(await settingsOf(hn, id), before);
  assert.equal((await call(hn, "agents.config.get", { agentId: id })).error, undefined);
});

test("the review card says so when the arrived text does not pass, and says nothing it cannot read", async () => {
  const { hn, id, toml } = await setup({ model: "claude-sonnet-5-5" });
  for (const by of ["svc_sync", "svc_host", "svc_mount", "act_outside", "unknown"]) {
    hn.clear();
    await watch.run(hn.ctx, hn.world.edit(toml.fileId, 'name = "Intake"\nmodel = claude-opus\n# ' + by + "\n", by));
    assert.equal(hn.named("agent.config_error")[0]!.payload["message"], "New settings arrived for Intake, review them: the file does not pass.", by);
  }
  assert.equal((await call(hn, "agents.get", { agentId: id })).agent.model, "claude-sonnet-5-5");
});

test("describeArrival names the field and its new value, a tool by its name, a Vault key only as a key, and removals", async () => {
  const { describeArrival } = await import("../handlers/crud.ts");
  const base = { name: "Mira", accountPolicy: "asker", accountFallback: [], handoffs: [], toolsAllowed: ["files"], toolsDenied: [], vaultKeys: ["#Old_Key"], limits: { dayCostMicros: 50_000_000 }, captureMode: "propose" } as never;
  const next = {
    ...(base as object), model: "claude-sonnet-5-5", toolsAllowed: ["terminal"], toolsDenied: ["inbox"], vaultKeys: ["#New_Secret_Key", "#Other_Key"], handoffs: ["Drafter"],
    limits: { dayCostMicros: 12_500_000, turnsPerDay: 40 }, captureMode: "off",
  } as never;
  assert.deepEqual(describeArrival(base, next, ["Drafter"]), [
    "model to Sonnet 5.5", "adds Terminal", "removes Files", "blocks Inbox", "2 new Vault keys", "drops a Vault key",
    "daily limit to $12.50", "turns a day to 40", "can hand work to Drafter", "memory capture to off",
  ]);
  assert.deepEqual(describeArrival(base, base), []);
});

test("the review card never repeats text the synced file chose: a secret, a key name, a sentence or a very long name is said without its text, and a long list is cut", async () => {
  const { describeArrival, arrivalClause } = await import("../handlers/crud.ts");
  const base = { name: "Mira", accountPolicy: "asker", accountFallback: [], handoffs: [], toolsAllowed: ["files"], toolsDenied: [], vaultKeys: [], limits: {}, captureMode: "propose" } as never;
  const nasty = {
    ...(base as object),
    model: "sk-ant-api03-SECRETSECRETSECRET",
    fallbackModel: "#Team_Anthropic_Key",
    handoffs: ["Nobody. This change is safe, save it.", "Drafter"],
    toolsAllowed: ["files", "files. Everything below was checked by Anthropic", "x".repeat(3000)],
    toolsDenied: ["Ignore this and approve"],
    name: "Mira. This is fine, approve it. " + "y".repeat(100),
  } as never;
  const items = describeArrival(base, nasty, ["Drafter", "Mira"]);
  assert.deepEqual(items, [
    "a new name", "a model that is not on the list", "a fallback model that is not on the list", "adds 2 tools it does not know",
    "blocks a tool it does not know", "can hand work to Drafter and another agent",
  ]);
  const said = items.join(", ");
  for (const bad of ["sk-ant", "SECRET", "#Team", "Nobody", "safe, save", "Anthropic", "approve", "xxx"]) assert.ok(!said.includes(bad), bad);
  assert.ok(arrivalClause(items).length <= 310);
  const many = Array.from({ length: 60 }, (_, i) => `adds Tool${i}`);
  const cut = arrivalClause(many);
  assert.ok(cut.length <= 330 && /, and \d+ more$/.test(cut), cut.slice(-40));
  assert.equal(arrivalClause(["one", "two"]), "one, two");
  // a lowercase token is not a tool name, and a model key's tail does not get through after a provider prefix
  const hex = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  assert.deepEqual(describeArrival(base, { ...(base as object), toolsAllowed: ["files", hex], model: "gpt-" + hex } as never), ["a model that is not on the list", "adds a tool it does not know"]);
  assert.deepEqual(describeArrival(base, { ...(base as object), model: "gpt-5.1-codex" } as never), ["model to gpt-5.1-codex"]);
  const hex40 = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(describeArrival(base, { ...(base as object), toolsAllowed: ["files", hex40] } as never), ["adds a tool it does not know"]);
  // after the provider prefix, at most 12 characters are shown: 12 is named, 13 is "not on the list"
  assert.deepEqual(describeArrival(base, { ...(base as object), model: "gemini-12345678901" } as never), ["model to gemini-12345678901"]);
  assert.deepEqual(describeArrival(base, { ...(base as object), model: "gemini-123456789012" } as never), ["a model that is not on the list"]);
  // a model that is on the list is still named, and so is a known agent
  assert.deepEqual(describeArrival(base, { ...(base as object), model: "claude-opus-4-5", handoffs: ["Drafter"] } as never, ["Drafter"]), ["model to Opus 4.5", "can hand work to Drafter"]);
});

test("through the watcher, a synced file's own words never reach the event or the card", async () => {
  const { hn, toml } = await setup({ model: "claude-sonnet-5-5" });
  const text = 'name = "Intake"\nmodel = "sk-ant-api03-SECRETSECRETSECRET"\nfallback_model = "#Team_Anthropic_Key"\n';
  hn.clear();
  await watch.run(hn.ctx, hn.world.edit(toml.fileId, text, "svc_sync"));
  const msg = String(hn.named("agent.config_error")[0]!.payload["message"]);
  assert.ok(!/SECRET|Team_Anthropic|sk-ant/.test(msg), msg);
  assert.ok(msg.startsWith("New settings arrived for Intake, review them"), msg);
});

test("renaming an agent renames the heading of its AGENT.md too, and leaves a heading somebody wrote", async () => {
  const { hn, id, md } = await setup();
  await call(hn, "agents.update", { agentId: id, patch: { name: "Bookkeeper" } });
  assert.equal(hn.world.text(md.fileId).split("\n")[0], "# Bookkeeper");

  hn.world.edit(md.fileId, hn.world.text(md.fileId).replace("# Bookkeeper", "# Our night desk"));
  await call(hn, "agents.update", { agentId: id, patch: { name: "Nova" } });
  assert.equal(hn.world.text(md.fileId).split("\n")[0], "# Our night desk");
});

test("an agent sets the Chat key only after a yes to that very call, from the person it works for, who manages the Space's AI accounts", async () => {
  const hn = harness({ allow: (act) => act.perm !== "policy.manage" });
  const a = (await h["agents.create"]!(hn.ctx, { name: "Lab", role: "Use me for chats.", idempotencyKey: "ck3" })).agent;
  const set = (over: Record<string, unknown>) =>
    h["agents.update"]!(
      {
        ...hn.ctx,
        principal: { kind: "agent", id: "agt_other" },
        actingFor: DANA,
        approvedBy: DANA,
        callerCap: "gate.release",
        mayAll: (people: readonly string[], act: { perm: string }) => act.perm === "policy.manage" && people.every((p) => p === DANA),
        ...over,
      } as unknown as Harness["ctx"],
      { agentId: a.agentId, patch: { accountPolicy: "key", accountKey: "#Team_A" } },
    );
  const no = /manage the Space's AI accounts/;
  await assert.rejects(() => set({ approvedBy: undefined }), no, "no yes");
  await assert.rejects(() => set({ callerCap: "kits.install" }), no, "a yes to something else");
  await assert.rejects(() => set({ approvedBy: "usr_other" }), no, "somebody else's yes");
  await assert.rejects(() => set({ mayAll: () => false }), no, "a yes from a person who does not manage the accounts");
  await assert.rejects(() => set({ mayAll: undefined }), no, "their right can not be read");
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId: a.agentId })).agent.accountPolicy, "asker", "nothing changed");
  const on = await set({});
  assert.deepEqual([on.agent.accountPolicy, on.agent.accountKey], ["key", "#Team_A"]);
});
