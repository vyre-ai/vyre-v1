// @nocache  (reads the decisions file)
// K6. Sends, spends and the irreversible pass the gate, by a rule or a person. The gate is on the effect, not the tool. The test the design names: a second tool with the same effect meets the same gate.
// Held today by convention: every capability in the registry that leaves the Space declares a gate act (or `none` with a reason), and the Gate decides by act, so two tools with one act meet one rule.
// And now by the door (slice: the door): a capability that leaves the Space and declares nothing cannot be registered and cannot run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestClock } from "../src/clock/index.ts";
import { createGateHook, registry } from "../../testkit/src/sim/seams.ts";
import { agentSeed, AGENT, cap, createDoor, grant, OWNER, people, personSeed } from "../../testkit/src/sim/door.ts";
import { createInvoke, indexCapabilities } from "../../testkit/src/sim/seams.ts";

/** What a refused call throws: the door's error envelope, or an idempotency error's own code. */
type Err = { code?: string; error?: { code?: string; details?: { reason?: string; cap?: string } } };

function hook(ruleHolds: boolean) {
  const asked: Array<{ cap: string; input: unknown }> = [];
  const h = createGateHook({
    call: async (c: string, input: unknown) => {
      asked.push({ cap: c, input });
      return c === "gate.effective_rule" ? { hold: ruleHolds } : { granted: false };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  return { h, asked };
}
const seed = agentSeed(OWNER);

test("K6: two tools with the same effect meet the same rule", async () => {
  const { h, asked } = hook(true);
  const a = await h.applies(cap("mail.send", { effects: "outward", gate: { act: "send" } as never }), { to: "x" }, seed);
  const b = await h.applies(cap("chat.post_external", { effects: "outward", gate: { act: "send" } as never }), { to: "x" }, seed);
  assert.deepEqual(a, { act: "send" });
  assert.deepEqual(b, { act: "send" });
  const rules = asked.filter((x) => x.cap === "gate.effective_rule").map((x) => (x.input as { act: string }).act);
  assert.deepEqual(rules, ["send", "send"], "one rule, asked by the act");
});

test("K6: through the door, an agent's send that a rule holds does not run until a person says yes", async () => {
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const { h } = hook(true);
  let ran = 0;
  const door = createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("mail.send", { effects: "outward", gate: { act: "send" } as never })],
    handlers: { "mail.send": () => (ran++, { sent: true }) },
    gate: { applies: h.applies, park: async () => ({ taskId: "tsk_hold_1" }) } as never,
  });
  const r = await door.invoke("mail.send", { to: "x", idempotencyKey: "s1" }, seed);
  assert.equal(r.status, "held");
  assert.equal(ran, 0);
});

test("K6: every capability in the registry that leaves the Space declares a gate act, or `none` with a reason", () => {
  const caps = (registry as unknown as { capabilities: Array<{ name: string; effects: string; gate?: { act: string; reason?: string } }> }).capabilities;
  const outward = caps.filter((c) => c.effects === "outward");
  assert.ok(outward.length > 100, "the registry was read");
  const bare = outward.filter((c) => !c.gate || (c.gate.act === "none" && !(c.gate.reason ?? "").trim()));
  assert.deepEqual(bare.map((c) => c.name), []);
});


test("K6: a tool that leaves the Space and declares no gate cannot be registered", () => {
  assert.throws(() => indexCapabilities([cap("new.sender", { effects: "outward" })]), /gate act/);
  assert.throws(() => indexCapabilities([cap("new.sender", { effects: "outward", gate: { act: "none" } as never })]), /reason/);
  assert.doesNotThrow(() => indexCapabilities([cap("new.sender", { effects: "outward", gate: { act: "none", reason: "a reason" } as never })]));
});

test("K6: and if one reaches the door through a hand-built index, it does not run", async () => {
  const bare = cap("new.sender", { effects: "outward" });
  let ran = 0;
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const invoke = createInvoke({
    caps: { get: () => bare },
    validateInput: () => [],
    authorize: () => ({ effect: "allow", reason: "ok", obligations: [] }) as never,
    handler: () => () => (ran++, {}),
    commit: async () => [],
  } as never);
  await assert.rejects(invoke("new.sender", { idempotencyKey: "k" }, seed), (e: Err) => e.error?.details?.reason === "no_gate_declared");
  assert.equal(ran, 0);
});


// ---- authority: what changes who may do what, or how much (review of v2-door, finding 3b and pass 2 N-A)
// No pattern finds the writes that matter: every capability that is not a read is in exactly one place (kernel/conformance/authority-decisions.json): it declares a gate act of its own,
// or it is decided `none` with a reason, or it is in `unreviewed`, which may only shrink.

type RegCap = { name: string; effects: string; gate?: { act: string; when?: string } };
const regCaps = (registry as unknown as { capabilities: RegCap[] }).capabilities;
const decisions = JSON.parse(readFileSync(new URL("./authority-decisions.json", import.meta.url), "utf8")) as {
  authority: string[];
  none: Record<string, string>;
  unreviewed: string[];
};
const writes = regCaps.filter((c) => c.effects !== "read");
const ownAct = (c: RegCap): boolean => c.gate !== undefined && c.gate.act !== "none";

test("K6 authority: every capability that changes something is in exactly one place, and an unclassified one fails", () => {
  const unplaced: string[] = [];
  const twice: string[] = [];
  for (const c of writes) {
    const places = [ownAct(c), c.name in decisions.none, decisions.unreviewed.includes(c.name)].filter(Boolean).length;
    if (places === 0) unplaced.push(c.name);
    if (places > 1) twice.push(c.name);
  }
  assert.deepEqual(unplaced, [], "declare a gate act on it, or decide it none with a reason in authority-decisions.json");
  assert.deepEqual(twice, [], "in more than one place");
  const stale = [...Object.keys(decisions.none), ...decisions.unreviewed].filter((n) => !writes.some((c) => c.name === n));
  assert.deepEqual(stale, [], "an entry whose capability is gone, or is a read now");
});

test("K6 authority: every write has been decided, so nothing may be added to `unreviewed`", () => {
  assert.deepEqual(decisions.unreviewed, [], "decide the new capability: declare a gate act on it, or put it in none with a reason");
});

test("K6 authority: a none has a real reason, and the unreviewed list is not the place a decision hides", () => {
  const thin = Object.entries(decisions.none).filter(([, why]) => why.trim().length < 20).map(([n]) => n);
  assert.deepEqual(thin, []);
  const unreviewedOwnAct = decisions.unreviewed.filter((n) => ownAct(writes.find((c) => c.name === n) ?? ({ name: n, effects: "write" } as RegCap)));
  assert.deepEqual(unreviewedOwnAct, [], "it declares a gate act now: take it off the unreviewed list");
});

// One capability that does both an agent's own work and a change of authority holds only the second, by a condition on its input (tested with the evaluators in host/tests/gate.authority-split.test.ts).
const SPLIT: Record<string, string> = {
  "dashboard.answer": "gate.persons_draft(input)",
  "dashboard.discard": "gate.persons_draft(input)",
  "dashboard.save": "gate.persons_draft(input)",
  // reading a GitHub link installs nothing; the asker's own chat needs no card (guard, 1 Jan 2027; host/tests/gate.link-ask.test.ts)
  "install.from_link": "install.link_held(input)",
  "numbers.approve": "gate.after_outside(input)",
  "numbers.dismiss": "gate.after_outside(input)",
  "numbers.mine": "gate.after_outside(input)",
  "numbers.type": "gate.after_outside(input)",
  "projects.create": "gate.new_project(input)",
  "tv.add": "gate.tv_slide_shown(input)",
  "tv.change": "gate.tv_slide_shown(input)",
  "tv.move": "gate.after_outside(input)",
  "tv.remove": "gate.after_outside(input)",
  "tv.stop": "gate.after_outside(input)",
  "settings.set_space": "settings.agent_changes_held(input)",
  "settings.reset_space": "settings.agent_changes_held(input)",
  "vault.connect": "connect.own_address(input)",
  "tasks.act": "tasks.act_decides(input)",
  "goals.create": "goals.sets_budget(input)",
  "tasks.assign": "tasks.sets_approver(input)",
  "tasks.delegate": "tasks.hands_on_anothers(input)",
  "tasks.delete": "tasks.takes_off_list(input)",
  "tasks.archive": "tasks.takes_off_list(input)",
  "tasks.dependencies.add": "tasks.takes_off_list(input)",
  "tasks.snooze": "tasks.puts_off(input)",
  "tasks.update": "tasks.update_asks(input)",
  "engine.set_model": "engine.account_changes(input)",
  "engine.helpers.change_model": "engine.account_changes(input)",
  "threads.agent.configure": "engine.account_changes(input)",
  "chat.helper.restart": "engine.account_changes(input)",
  "files.move": "files.move_widens(input)",
  "files.folder.move": "files.move_widens(input)",
  "files.folder.restore": "files.folder_back_asks(input)",
  "records.restore": "records.back_asks(input)",
  "files.folder.rename": "files.folder_skill(input)",
  "folders.move": "files.move_widens(input)",
  "folders.place": "folders.place_widens(input)",
  "tasks.review": "tasks.approves_hold(input)",
  "tasks.decide": "tasks.approves_hold(input)",
  "tasks.transition": "tasks.move_asks(input)",
  "agents.instruction.append": "agents.edits_other(input)",
  "agents.instruction.remove": "agents.edits_other(input)",
  "agents.team.set": "agents.edits_other(input)",
  "agents.role_line.set": "agents.edits_other(input)",
  "agents.restore_version": "agents.restore_other(input)",
  "agents.routine.save": "agents.edits_other(input)",
  "agents.routine.run_now": "agents.edits_other(input)",
  "files.save": "files.save_other(input)",
  "goals.update": "goals.update_asks(input)",
  "goals.confirm": "gate.after_outside(input)",
  "goals.extend": "gate.after_outside(input)",
  "goals.pause": "gate.after_outside(input)",
  "goals.stop": "gate.after_outside(input)",
  "files.restore_version": "files.save_other(input)",
  "files.write": "files.policy_file(input)",
  "files.create": "files.policy_file(input)",
  "files.create_many": "files.policy_file(input)",
  "files.copy": "files.restore_asks(input)",
  "documents.fill": "files.save_widens(input)",
  "documents.make": "documents.make_widens(input)",
  "documents.make_pdf": "files.save_widens(input)",
  "mail.attachment.save": "files.save_widens(input)",
  "zoom.recordings.download": "files.save_widens(input)",
  "files.restore": "files.restore_asks(input)",
  "files.rename": "files.policy_file(input)",
  "schema.apply": "schema.destructive(input)",
  "threads.move": "threads.move_widens(input)",
  "tasks.links.add": "tasks.files_private(input)",
  "forms.fields_set": "forms.not_draft(input)",
  "channels.create": "channels.opens_access(input)",
  "hooks.set": "hooks.agent_scope_held(input)",
  "automations.set_enabled": "automations.enables_others(input)",
  "talk.configure": "talk.reroutes(input)",
  "threads.add_agent": "threads.seats_widen(input)",
  "threads.members.add": "threads.seats_widen(input)",
  "skills.save": "skills.brings_servers(input)",
  "skills.add": "skills.brings_servers(input)",
  "skills.mine.add": "skills.brings_servers(input)",
  "skills.mine.set": "skills.brings_servers(input)",
  "agents.update": "agents.update_changes(input)",
  "kits.install": "kits.brings_code(input)",
  "kits.update": "kits.brings_code(input)",
  "kits.rollback": "kits.brings_code(input)",
  "kits.restore_version": "kits.brings_code(input)",
  "templates.install": "kits.brings_code(input)",
  "records.update": "records.changes_address(input)",
  "records.update_many": "records.changes_address(input)",
  "records.bulk_upsert": "records.changes_address(input)",
  "contacts.address.add": "records.changes_address(input)",
  "contacts.address.set_primary": "records.changes_address(input)",
};
const SCOPES = ["access", "money", "rules", "keys", "agents", "public", "data", "system", "code"];

test("K6 authority: every authority capability has a scope, so a person can free one kind of change without the rest", () => {
  const bad = writes.filter((c) => c.gate?.act === "authority" && !SCOPES.includes((c.gate as { scope?: string }).scope ?? "")).map((c) => c.name);
  assert.deepEqual(bad, []);
  const stray = writes.filter((c) => c.gate?.act !== "authority" && (c.gate as { scope?: string } | undefined)?.scope !== undefined).map((c) => c.name);
  assert.deepEqual(stray, [], "only authority has a scope");
});

test("K6 authority: no two none entries share a reason, so a new capability cannot inherit its group's", () => {
  const seen = new Map<string, string>();
  const shared: string[] = [];
  for (const [n, why] of Object.entries(decisions.none)) {
    if (seen.has(why)) shared.push(`${n} and ${seen.get(why)}`);
    seen.set(why, n);
  }
  assert.deepEqual(shared, []);
});

test("K6 authority: an envelope for signature is a send, held by the send rule, and no longer decided none", () => {
  for (const n of ["documenso.create", "documenso.cancel", "docusign.create", "docusign.cancel", "dropbox_sign.create", "dropbox_sign.cancel"]) {
    assert.equal(regCaps.find((c) => c.name === n)?.gate?.act, "send", n);
    assert.ok(!(n in decisions.none), n);
  }
});

test("K6 authority: the capabilities decided as authority are exactly those that declare it, held when an agent, an outside actor or an Automation step asks", () => {
  const declared = writes.filter((c) => c.gate?.act === "authority").map((c) => c.name).sort();
  assert.deepEqual(declared, [...decisions.authority].sort());
  const wrong = writes.filter((c) => c.gate?.act === "authority" && c.gate.when !== (SPLIT[c.name] ?? "gate.by_actor(input)")).map((c) => c.name);
  assert.deepEqual(wrong, []);
  for (const n of ["engine.spend.caps.set", "plugins.install", "identity.claim_owner", "agents.role_line.set", "terminal.rules.set", "devices.register", "channels.members.add", "gate.keys.release"])
    assert.ok(decisions.authority.includes(n), `${n} is authority`);
});

function authorityRig() {
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const ran: string[] = [];
  const hook = createGateHook({
    call: async (c: string) => (c === "gate.effective_rule" ? { hold: true } : { granted: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
    evaluators: { "gate.by_actor": async (_input: unknown, seed: { principal: { kind: string } }) => seed.principal.kind !== "person" },
  } as never);
  const door = createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("engine.spend.caps.set", { gate: { act: "authority", when: "gate.by_actor(input)" } as never }), cap("notes.save")],
    handlers: { "engine.spend.caps.set": () => (ran.push("caps"), { ok: true }), "notes.save": () => (ran.push("note"), { ok: true }) },
    gate: { applies: hook.applies, park: async () => ({ taskId: "tsk_a" }) } as never,
  });
  return { door, ran };
}

test("K6 authority: through the door an agent that changes a spend cap is held for a person, and a person's own press is not", async () => {
  const { door, ran } = authorityRig();
  assert.equal((await door.invoke("engine.spend.caps.set", { idempotencyKey: "a" }, agentSeed(OWNER))).status, "held");
  assert.deepEqual(ran, []);
  assert.equal((await door.invoke("engine.spend.caps.set", { idempotencyKey: "b" }, personSeed(OWNER))).status, "ok");
  assert.equal((await door.invoke("notes.save", { idempotencyKey: "n" }, agentSeed(OWNER))).status, "ok", "a capability with no authority act is not held");
});

test("K6 authority: the license is the Space's own standing, so an agent that activates or installs one is held and a person's own press is not", async () => {
  for (const n of ["license.activate", "license.install"]) {
    const g = regCaps.find((c) => c.name === n)?.gate as { act?: string; scope?: string; when?: string } | undefined;
    assert.deepEqual([g?.act, g?.scope, g?.when], ["authority", "system", "gate.by_actor(input)"], n);
    assert.ok(decisions.authority.includes(n), n + " is decided authority");
  }
  assert.equal(regCaps.find((c) => c.name === "license.status")?.effects, "read", "license.status is a read, so it is not a write to decide");
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const ran: string[] = [];
  const hook = createGateHook({
    call: async (c: string) => (c === "gate.effective_rule" ? { hold: true } : { granted: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
    evaluators: { "gate.by_actor": async (_input: unknown, seed: { principal: { kind: string } }) => seed.principal.kind !== "person" },
  } as never);
  const gate = { act: "authority", scope: "system", when: "gate.by_actor(input)" } as never;
  const door = createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("license.activate", { gate }), cap("license.install", { gate })],
    handlers: { "license.activate": () => (ran.push("activate"), { state: "active" }), "license.install": () => (ran.push("install"), { state: "active" }) },
    gate: { applies: hook.applies, park: async () => ({ taskId: "tsk_lic" }) } as never,
  });
  for (const n of ["license.activate", "license.install"]) {
    assert.equal((await door.invoke(n, { idempotencyKey: "a-" + n }, agentSeed(OWNER))).status, "held", n + " held for an agent");
    assert.equal((await door.invoke(n, { idempotencyKey: "p-" + n }, personSeed(OWNER))).status, "ok", n + " runs for a person");
  }
  assert.deepEqual(ran, ["activate", "install"], "only the person's two calls ran");
});

// Capabilities other lanes added (engine-2, held-list): each is placed, and the reason rests on something this test can read.
test("K6 authority: the spend ledger write, the resume of a parked turn and the computer act door are decided none for reasons the registry shows", () => {
  const find = (n: string) => regCaps.find((c) => c.name === n);
  const record = find("engine.spend.record_tool");
  if (record) {
    assert.equal((record as unknown as { surfaces: { agent?: unknown } }).surfaces.agent, false, "record_tool is off the agent surface");
    assert.ok(decisions.none["engine.spend.record_tool"]?.includes("isSystemCall"));
  }
  for (const n of ["computers.act.apply", "computers.chrome.eval_net", "engine.resume_paused"]) if (find(n)) assert.ok((decisions.none[n] ?? "").length > 80, n + " has a reason of its own");
  // a gate act of their own, so they are not in none: the held sends of the person's own Chrome and the checkpoint ceiling
  for (const n of ["computers.chrome.send_pay", "computers.chrome.send_delete", "engine.checkpoint.set"]) if (find(n)) assert.ok(!(n in decisions.none) && find(n)?.gate?.act !== "none", n);
});

// Capabilities the mail undo and goals work added: placed none, with reasons that rest on what their manifests and handlers say.
test("K6 authority: undoing a waiting send and writing a goal's own Decisions or Plan are decided none for their own reasons", () => {
  const find = (n: string) => regCaps.find((c) => c.name === n);
  for (const n of ["mail.send_cancel", "goals.board.add", "goals.criteria.check", "goals.criteria.set"]) {
    if (!find(n)) continue;
    assert.ok(!decisions.authority.includes(n) && (decisions.none[n] ?? "").length > 80, n + " is none, with a reason of its own");
    assert.notEqual(find(n)?.gate?.act, "authority", n);
  }
  const cancel = find("mail.send_cancel");
  if (cancel) assert.match(decisions.none["mail.send_cancel"]!, /can only stop mail/, "the reason says what it does to a send");
});

// Capabilities the shell work added (v2-shell-caps): each is placed, and the reason rests on something the registry shows.
test("K6 authority: pressing a notification button, undoing a digest item and setting urgent words are decided none, off the agent surface, and away.set stays authority", () => {
  const find = (n: string) => regCaps.find((c) => c.name === n) as (RegCap & { surfaces?: { agent?: unknown } }) | undefined;
  for (const n of ["notifications.act", "home.undo_item", "notifications.urgent_words.set"]) {
    const c = find(n);
    if (!c) continue;
    assert.equal(c.surfaces?.agent, false, n + " is off the agent surface");
    assert.ok(!decisions.authority.includes(n) && (decisions.none[n] ?? "").length > 80, n + " is none, with a reason of its own");
  }
  // the two that press for a person say the check they rest on, and the check is in the handler: a principal that is not a person is refused
  for (const [n, file] of [["notifications.act", "modules/notifications/handlers/act.ts"], ["home.undo_item", "modules/home/handlers/undo.ts"]] as const) {
    if (!find(n)) continue;
    assert.match(decisions.none[n]!, /refuses every principal that is not a person/, n);
    assert.match(readFileSync(new URL("../../" + file, import.meta.url), "utf8"), /ctx\.principal\.kind !== "person"\) raise\(/, n + ": the handler refuses a principal that is not a person");
  }  // the two holds the first two lean on are still there: deciding another actor's request is held for an agent, and the undo's own capability decides
  if (find("notifications.act")) {
    const act = find("tasks.act")!;
    assert.deepEqual([act.gate?.act, act.gate?.when], ["authority", "tasks.act_decides(input)"]);
  }
  // an away with a delegate, or with no end, changes who answers a person's approvals or silences them: held for an agent, whatever the input
  const away = find("notifications.away.set");
  if (away) {
    assert.ok(decisions.authority.includes("notifications.away.set"));
    assert.deepEqual([away.gate?.act, away.gate?.when], ["authority", "gate.by_actor(input)"]);
  }
});

// Huddles and voice (v2 c92b3d514): each write is placed, and the two that cost money rest on checks that are in their handlers.
test("K6 authority: a huddle seat is the caller's own, and the two that spend money are bounded by the handlers' own checks", () => {
  const names = ["huddles.start", "huddles.leave", "huddles.mute", "huddles.speaking", "huddles.signal", "huddles.guest_act", "huddles.say", "talk.speak"];
  for (const n of names) {
    if (!regCaps.some((c) => c.name === n)) continue;
    assert.ok(!decisions.authority.includes(n) && (decisions.none[n] ?? "").length > 60, n + " is none, with a reason of its own");
  }
  const read = (p: string): string => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
  if (regCaps.some((c) => c.name === "huddles.say")) {
    const voice = read("modules/huddles/handlers/voice.ts");
    assert.match(voice, /me\.kind !== "agent"/, "only an agent speaks from text");
    assert.match(voice, /await voiceBudget\(ctx, h, total\)/, "the budget is checked before a voice is made");
    assert.match(voice, /budget_unreadable/, "a budget that cannot be read is not room");
  }
  if (regCaps.some((c) => c.name === "talk.speak")) assert.match(read("modules/talk/handlers/index.ts") + read("modules/talk/impl.ts"), /isSpeechCall/, "speech is asked for by a huddle only");
});

// Defining, publishing and rolling back a connector are none because the two doors that matter stay shut: a key goes only to hosts a person approved for the connection, and running an action sends under the Gate.
test("K6 authority: connector define, publish and rollback are none only while the key and the send stay held", () => {
  const find = (n: string) => regCaps.find((c) => c.name === n);
  for (const n of ["connectors.define", "connectors.publish", "connectors.rollback"]) {
    if (!find(n)) continue;
    assert.ok(!decisions.authority.includes(n) && (decisions.none[n] ?? "").length > 60, n + " is none, with a reason of its own");
  }
  if (!find("connectors.define")) return;
  // running an action is a send for any caller but a person
  assert.equal(find("connectors.run")?.gate?.act, "send");
  assert.match(String(find("connectors.run")?.gate?.when), /actor\.kind != 'person'/);
  // binding a key to domains nobody approved is held for an agent, on create and on update
  for (const n of ["connections.create", "connections.update"]) {
    const g = find(n)?.gate;
    assert.ok(g?.act === "send" || g?.act === "authority", n + " is gated");
  }
  assert.match(String(find("connections.create")?.gate?.when), /bind_hosts_unapproved/);
  // the recorded hosts of a connection are the only hosts its key reaches; publishing never widens them (modules/connectors/tests/publish-hold.test.ts)
  const hold = readFileSync(new URL("../../modules/connectors/tests/publish-hold.test.ts", import.meta.url), "utf8");
  assert.match(hold, /cannot make the key travel there/);
  assert.match(hold, /approve_hosts is a person's/);
});

// Turning an Automation on: the agent's own draft is its own work; anything else is held and an agent's turn-on never clears a person's standing approvals.
test("K6 authority: automations.set_enabled is held for an agent unless it turns on its own draft, and never clears approvals", () => {
  if (!regCaps.some((c) => c.name === "automations.set_enabled")) return;
  assert.ok(decisions.authority.includes("automations.set_enabled"));
  const read = (p: string): string => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
  assert.match(read("modules/automations/grants.ts"), /press === "on" && !isPersonPress\(ctx\) && !isHostService\(ctx\.principal\)/);
});

// github.token is none because the person's own policy decides and the hold sits at github.me.approve and github.me.policy.set.
test("K6 authority: github.token is none while github.me.approve and the policy stay held", () => {
  if (!regCaps.some((c) => c.name === "github.token")) return;
  assert.ok(!decisions.authority.includes("github.token") && (decisions.none["github.token"] ?? "").length > 60);
  assert.equal(regCaps.find((x) => x.name === "github.me.approve")?.gate?.act, "github_approval", "the push waits here, a gate act of its own");
  assert.equal(regCaps.find((x) => x.name === "github.me.policy.set")?.gate?.act, "authority", "changing the policy is held");
});

// A chat narrowed to some people lets its seated people in by a grant of their own (R-3): the one capability that writes them is decided none on the checks that are in its handler.
test("K6 authority: access.reach_grant is none because only the host or the chat module may call it, and it gives use on one thread and nothing else", () => {
  if (!regCaps.some((c) => c.name === "access.reach_grant")) return;
  assert.ok(!decisions.authority.includes("access.reach_grant") && (decisions.none["access.reach_grant"] ?? "").length > 120);
  const share = readFileSync(new URL("../../modules/access/handlers/share.ts", import.meta.url), "utf8");
  const body = share.slice(share.indexOf("export async function reachGrant"), share.indexOf("export async function reachGrant") + 3500);
  assert.match(body, /c\.callerModule === "chat"/, "the calling capability must belong to the chat module");
  assert.match(body, /isHostService\(ctx\.principal\)/, "or be the host's own service");
  assert.match(body, /level: "use"/, "it gives use");
  assert.doesNotMatch(body, /level: "(edit|manage)"/, "and nothing above use");
  assert.match(body, /res\.type !== "thread"/, "on a thread only");
  assert.match(body, /source = `reach:\$\{res\.id\}`/, "with its own source only");
  assert.match(body, /p\.status !== "active"/, "to an active person only");
});
