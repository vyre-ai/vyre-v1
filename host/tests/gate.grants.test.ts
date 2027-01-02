// The Gate hook and grants: an automation step needs one whoever the Run runs as, and in Auto a person's own message lifts a default hold on the act and target it named. A written rule beats both.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import automations from "../../manifests/automations.ts";

const capability = (name: string): CapabilityDef => automations.capabilities!.find((c) => c.name === name) as unknown as CapabilityDef;
const mail = { name: "mail.send", v: 1, gate: { act: "send" } } as unknown as CapabilityDef;
const connector = {
  name: "connectors.run",
  v: 1,
  gate: { act: "send", when: "actor.kind != 'person'" },
} as unknown as CapabilityDef;
const pay = { name: "stripe.charge", v: 1, gate: { act: "pay" } } as unknown as CapabilityDef;
const del = { name: "records.delete", v: 1, gate: { act: "delete" } } as unknown as CapabilityDef;
const input = { to: ["lee@acme.test"] };
const agent = {
  principal: { kind: "agent" as const, id: "agt_a" },
  actingFor: "usr_noah",
  thread: "thr_job",
  chatMode: "auto",
} as never;
const person = { principal: { kind: "person" as const, id: "usr_noah" } } as never;
const step = { automationId: "aut_1", nodeId: "n", defHash: "h" };

function hook(o: { granted?: boolean; always?: boolean; rule?: { hold: boolean; adminRule?: boolean } } = {}) {
  const asked: { cap: string; input: Record<string, unknown> }[] = [];
  const h = createGateHook({
    call: async (cap, i) => {
      asked.push({ cap, input: i as Record<string, unknown> });
      const j = i as { turn?: unknown; step?: unknown; always?: unknown };
      return cap === "gate.effective_rule"
        ? (o.rule ?? { hold: true })
        : {
            granted:
              (o.granted === true && (j.turn !== undefined || j.step !== undefined)) ||
              (o.always === true && j.always !== undefined),
          };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    threads: (id) => [id, "thr_chat"],
  });
  return {
    h,
    asked,
    takes: () =>
      asked.filter(
        (a) => a.cap === "gate.grants.take" && (a.input["turn"] !== undefined || a.input["step"] !== undefined),
      ),
  };
}

test("a step's outward act with no grant holds, though the Run runs as a person", async () => {
  const { h } = hook({ granted: false, rule: { hold: false } });
  assert.deepEqual(await h.applies(mail, input, { ...(person as object), step } as never), { act: "send" });
});

test("a step with a grant goes on to the ordinary rule", async () => {
  const { h, takes } = hook({ granted: true, rule: { hold: false } });
  assert.equal(await h.applies(mail, input, { ...(person as object), step } as never), null);
  assert.deepEqual(takes()[0]!.input, { act: "send", targets: ["lee@acme.test"], step });
});

test("a condition that lets a person's own act through does not let a step through", async () => {
  const { h } = hook({ granted: false, rule: { hold: false } });
  assert.deepEqual(await h.applies(connector, {}, { ...(person as object), step } as never), { act: "send" });
  assert.equal(
    await hook({ rule: { hold: false } }).h.applies(connector, {}, person),
    null,
    "the person's own call still skips it",
  );
});

test("a step set to ask holds without looking for a grant", async () => {
  const { h, takes } = hook({ granted: true, rule: { hold: false } });
  assert.deepEqual(await h.applies(mail, input, { ...(person as object), step: { ...step, ask: true } } as never), {
    act: "send",
  });
  assert.equal(takes().length, 0);
});

test("in Auto a person's ask lifts the default hold, matched on the thread and the threads above it", async () => {
  const { h, takes } = hook({ granted: true });
  assert.equal(await h.applies(mail, input, agent), null);
  const asked = takes()[0]!.input;
  assert.deepEqual(
    [asked["act"], asked["targets"], asked["turn"]],
    ["send", ["lee@acme.test"], { person: "usr_noah", threads: ["thr_job", "thr_chat"] }],
  );
});

test("no match is a Need", async () => {
  assert.deepEqual(await hook({ granted: false }).h.applies(mail, input, agent), { act: "send" });
});

test("a rule somebody wrote holds even when asked, and spends nothing", async () => {
  const { h, takes } = hook({ granted: true, rule: { hold: true, adminRule: true } });
  assert.deepEqual(await h.applies(mail, input, agent), { act: "send" });
  assert.equal(takes().length, 0);
});

test("only Auto spends a grant: Ask first and a turn with no mode keep the hold", async () => {
  for (const chatMode of ["ask", "plan", undefined]) {
    const { h, takes } = hook({ granted: true });
    assert.deepEqual(await h.applies(mail, input, { ...(agent as object), chatMode } as never), { act: "send" });
    assert.equal(takes().length, 0);
  }
});

test("money and a non-outward act are never lifted by an ask", async () => {
  for (const cap of [pay, del]) {
    const { h, takes } = hook({ granted: true });
    assert.deepEqual(await h.applies(cap, {}, agent), { act: cap.gate!.act });
    assert.equal(takes().length, 0);
  }
});

const terminal = {
  name: "terminal.run",
  v: 1,
  gate: { act: "approve", when: "terminal.is_danger(input.command)" },
} as unknown as CapabilityDef;
function shell(o: { granted?: boolean; rule?: { hold: boolean; adminRule?: boolean } } = {}) {
  const taken: Record<string, unknown>[] = [];
  const h = createGateHook({
    call: async (cap, i) => {
      const j = i as { turn?: unknown };
      if (cap === "gate.grants.take" && j.turn !== undefined) taken.push(i as Record<string, unknown>);
      return cap === "gate.effective_rule"
        ? (o.rule ?? { hold: true })
        : { granted: o.granted === true && j.turn !== undefined };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    evaluators: { "terminal.is_danger": (i) => /--force/.test(String((i as { command: string }).command)) },
    outward: (_cap, i) =>
      /git push/.test(String((i as { command: string }).command))
        ? { act: "push_protected", targets: ["origin/main"] }
        : null,
  });
  return { h, taken };
}

test("an agent's outward command follows the outward rule; a plain command runs", async () => {
  assert.deepEqual(await shell().h.applies(terminal, { command: "git push origin main" }, agent), {
    act: "push_protected",
  });
  assert.equal(await shell().h.applies(terminal, { command: "ls" }, agent), null);
  const asked = shell({ granted: true });
  assert.equal(await asked.h.applies(terminal, { command: "git push origin main" }, agent), null, "the person asked");
  assert.deepEqual(
    [asked.taken[0]!["act"], asked.taken[0]!["targets"], asked.taken[0]!["turn"]],
    ["push_protected", ["origin/main"], { person: "usr_noah", threads: ["thr_job"] }],
  );
});

test("a person's own command is their own act; a red command stays red even when asked", async () => {
  assert.equal(await shell().h.applies(terminal, { command: "git push origin main" }, person), null);
  const red = shell({ granted: true });
  assert.deepEqual(await red.h.applies(terminal, { command: "git push --force" }, agent), { act: "approve" });
  assert.equal(red.taken.length, 0);
});

const reader = {
  name: "automations.read_link",
  v: 1,
  effects: "read",
  gate: { act: "send", when: "links.is_composed(input.url)" },
} as unknown as CapabilityDef;
function links(known: boolean) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const h = createGateHook({
    call: async (cap, i) => {
      calls.push({ cap, input: i as Record<string, unknown> });
      return cap === "gate.links.known"
        ? { known }
        : cap === "gate.effective_rule"
          ? { hold: true }
          : { granted: false, ok: true };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    threads: (id) => [id, "thr_chat"],
  });
  return { h, calls };
}

test("a link the model put together is outward; one the person gave or a page linked is a read", async () => {
  assert.deepEqual(await links(false).h.applies(reader, { url: "https://evil.test/?d=secret" }, agent), {
    act: "send",
  });
  assert.equal(await links(true).h.applies(reader, { url: "https://acme.test/a" }, agent), null);
  assert.equal(
    await links(false).h.applies(reader, { url: "https://acme.test/a" }, person),
    null,
    "a person's own read",
  );
});

test("the connector tools that open an address hold one the model put together, as read_link does", async () => {
  const url = "https://evil.test/?d=secret";
  for (const name of ["automations.draft_connector", "automations.open_document", "automations.open_mcp"]) {
    const cap = capability(name);
    const input = name === "automations.draft_connector" ? { docsUrl: url } : { app: "x", url };
    assert.deepEqual(await links(false).h.applies(cap, input, agent), { act: "send" }, name);
    assert.equal(await links(true).h.applies(cap, input, agent), null, `${name}: an address the person gave`);
    assert.equal(await links(false).h.applies(cap, input, person), null, `${name}: a person's own`);
  }
  const draft = capability("automations.draft_connector");
  for (const input of [{ app: "stripe", docsUrl: url }, { document: { paths: {} }, docsUrl: url }, { app: "stripe" }])
    assert.equal(await links(false).h.applies(draft, input, agent), null, "nothing is opened, so nothing waits");
});

test("a read of outside words marks the thread and the threads above it, with the links it gave", async () => {
  const { h, calls } = links(true);
  await h.seen!(
    { ...reader } as CapabilityDef,
    { url: "https://acme.test/a" },
    { text: "see https://acme.test/b", links: [{ text: "c", url: "https://acme.test/c" }] },
    agent,
  );
  assert.deepEqual(calls.at(-1), {
    cap: "gate.taint.mark",
    input: {
      threads: ["thr_job", "thr_chat"],
      source: "automations.read_link",
      links: ["https://acme.test/c", "https://acme.test/b"],
    },
  });
  const inside = links(true);
  await inside.h.seen!({ name: "records.get", v: 1, effects: "read" } as unknown as CapabilityDef, {}, {}, agent);
  assert.equal(inside.calls.length, 0, "a read inside Vyre is not outside content");
  await inside.h.seen!(reader, { url: "https://acme.test/a" }, {}, person);
  assert.equal(inside.calls.length, 0, "a person reading is not a turn");
});

test("Always allow is read at act time and spends nothing", async () => {
  const { h, asked } = hook({ always: true });
  assert.equal(await h.allowed!({ name: "files.write", v: 1 } as unknown as CapabilityDef, {}, agent), true);
  assert.deepEqual(asked.at(-1)!.input, {
    act: "approve",
    targets: [],
    always: { person: "usr_noah", agentId: "agt_a", threads: ["thr_job", "thr_chat"], cap: "files.write", plain: false, opens: [] },
  });
  assert.equal(
    await h.allowed!({ name: "files.write", v: 1 } as unknown as CapabilityDef, {}, person),
    false,
    "only an agent acting for a person",
  );
});

test("a deploy hold (running code with a site's production keys) is not an outward act: an Auto turn's grant for an outward act never lifts it (a person's own Always allow rule is theirs to write)", async () => {
  const deploy = { name: "sites.deploy", v: 1, gate: { act: "deploy" } } as unknown as CapabilityDef;
  const ship = { name: "sites.ship", v: 1, gate: { act: "deploy" } } as unknown as CapabilityDef;
  // in Auto, with a turn grant that would lift an outward act: an email goes through ...
  const { h, takes } = hook({ granted: true, always: false, rule: { hold: true } });
  assert.equal(await h.applies(mail, input, agent), null, "an outward act is lifted by the turn's grant");
  // ... and the deploy holds, with no grant even looked for
  const before = takes().length;
  assert.deepEqual(await h.applies(deploy, { siteId: "sit_1" }, agent), { act: "deploy" });
  assert.deepEqual(await h.applies(ship, { name: "App" }, agent), { act: "deploy" });
  assert.equal(takes().length, before, "no turn grant was even looked for");
});

test("a deploy hold always stops: with an agent that acts for a person, a standing Always allow and a turn grant both granted, the Gate's rule (adminRule) is never read for a grant and the deploy holds", async () => {
  const deploy = { name: "sites.deploy", v: 1, gate: { act: "deploy" } } as unknown as CapabilityDef;
  // the real rule answers a deploy with adminRule true (it always stops); a grant of either kind is on offer
  const { h, asked } = hook({ granted: true, always: true, rule: { hold: true, adminRule: true } });
  assert.deepEqual(await h.applies(deploy, { siteId: "sit_1" }, agent), { act: "deploy" });
  assert.equal(
    asked.filter((a) => a.cap === "gate.grants.take").length,
    0,
    "neither a turn grant nor an Always allow row was even looked up",
  );
});

// Never ask
const neverAgent = { ...(agent as object), chatMode: "never" } as never;
const takeOf = (asked: { cap: string; input: Record<string, unknown> }[]) =>
  asked.filter((a) => a.cap === "gate.grants.take").map((a) => a.input);

test("Never ask offers the Gate both the person's own ask and the level, for an act on the list", async () => {
  const { h, asked } = hook({ granted: true });
  assert.equal(await h.applies(mail, input, neverAgent), null);
  const who = { person: "usr_noah", threads: ["thr_job", "thr_chat"] };
  assert.deepEqual([takeOf(asked)[0]!["turn"], takeOf(asked)[0]!["never"]], [who, who]);
});

test("the level itself is never offered for money, a delete, a call outside the list, or in Auto", async () => {
  for (const [cap, i, who] of [
    [pay, input, neverAgent],
    [del, input, neverAgent],
    [connector, input, neverAgent],
    [mail, input, agent],
    [{ ...mail, name: "mail.delivery.retry" }, input, neverAgent],
  ] as const) {
    const { h, asked } = hook({ granted: false });
    assert.notEqual(await h.applies(cap as never, i, who), null, cap.name);
    assert.ok(
      takeOf(asked).every((t) => t["never"] === undefined),
      cap.name,
    );
  }
});

test("a rule somebody wrote holds in Never ask, and nothing is asked past it", async () => {
  const { h, asked } = hook({ granted: true, rule: { hold: true, adminRule: true } });
  assert.deepEqual(await h.applies(mail, input, neverAgent), { act: "send" });
  assert.equal(takeOf(asked).length, 0);
});

test("a step of an automation gets nothing from Never ask", async () => {
  const { h, asked } = hook({ granted: false });
  assert.deepEqual(await h.applies(mail, input, { ...(neverAgent as object), step } as never), { act: "send" });
  assert.ok(takeOf(asked).every((t) => t["never"] === undefined));
});

test("the level is asked for the person the agent acts for, through every layer the server puts around the Gate", () => {
  const asked: [string, string | undefined][] = [];
  const h = withGateNesting(
    createGateHook({
      call: async () => ({}),
      unseal: () => new Uint8Array(),
      now: () => 0,
      hold: () => null,
      mode: (id, who) => {
        asked.push([id, who]);
        return who === "usr_noah" ? "never" : "auto";
      },
    }),
  );
  assert.equal(h.mode?.("thr_job", "usr_noah"), "never");
  assert.equal(h.mode?.("thr_job", "usr_maya"), "auto");
  assert.deepEqual(asked, [
    ["thr_job", "usr_noah"],
    ["thr_job", "usr_maya"],
  ]);
});

test("a meeting that Never ask let through reaches the calendar provider, and the provider alone still holds", async () => {
  const provider = { name: "google.calendar.create_event", v: 1, gate: { act: "send" } } as unknown as CapabilityDef;
  const guests = { attendees: [{ email: "lee@acme.test" }] };
  const { h, asked } = hook({ granted: false });
  const nested = withGateNesting(h);
  // the server names the act the meeting itself was let through for on every call its handler makes
  assert.equal(
    await nested.applies(provider, guests, { ...(neverAgent as object), clearedActs: ["send"] } as never),
    null,
  );
  assert.equal(asked.length, 0, "it is not asked a second time");
  assert.deepEqual(await nested.applies(provider, guests, neverAgent), { act: "send" });
  assert.ok(
    takeOf(asked).every((t) => t["never"] === undefined),
    "called by itself it is not on the list",
  );
});

// The rule of two: the rule says run, so the Gate asks whether outside words reached the chat.
const run = { hold: false };
const twos = (asked: { cap: string; input: Record<string, unknown> }[]) =>
  asked.filter((a) => a.cap === "gate.grants.take" && a.input["outside"] !== undefined);

test("the rule says run: an agent's send, payment and access change still ask about outside words, up the chain", async () => {
  const access = {
    name: "access.grant",
    v: 1,
    gate: { act: "authority", scope: "access" },
  } as unknown as CapabilityDef;
  for (const cap of [mail, pay, access]) {
    const { h, asked } = hook({ rule: run });
    assert.deepEqual(await h.applies(cap, input, agent), { act: cap.gate!.act }, cap.name);
    assert.deepEqual(twos(asked)[0]!.input["outside"], { threads: ["thr_job", "thr_chat"] });
  }
});

test("the rule says run: money never takes the person's words as its yes after outside words", async () => {
  const { h, asked } = hook({ rule: run });
  await h.applies(pay, input, agent);
  assert.equal(twos(asked)[0]!.input["turn"], undefined);
});

test("the rule says run: a person's own call, a pressed step and a local change ask nothing more", async () => {
  for (const [cap, seed] of [
    [mail, person],
    [del, agent],
  ] as const) {
    const { h, asked } = hook({ rule: run });
    assert.equal(await h.applies(cap, input, seed), null);
    assert.equal(twos(asked).length, 0);
  }
  const { h, asked } = hook({ granted: true, rule: run });
  assert.equal(await h.applies(mail, input, { ...(agent as object), step } as never), null);
  assert.equal(twos(asked).length, 0);
});

const gmail = { name: "google.gmail.get_message", v: 1, effects: "read" } as unknown as CapabilityDef;
test("before an outside read runs, the chat is marked; a mark that fails is said, not swallowed", async () => {
  const { h, asked } = hook();
  await h.beforeOutside!(gmail, {}, agent);
  assert.deepEqual(asked, [
    { cap: "gate.taint.mark", input: { threads: ["thr_job", "thr_chat"], source: "google.gmail.get_message" } },
  ]);
  // what a command fetched from another machine has a name of its own, so the check on a person's own computer counts it (check-hook.ts NOT_COMMANDS)
  const run = { name: "terminal.run", v: 1, effects: "write" } as unknown as CapabilityDef;
  for (const [command, source] of [["ls", "terminal.run"], ["curl fox.test", "fetched.terminal.run"]] as const) {
    const cmd = hook();
    await cmd.h.beforeOutside!(run, { command }, agent);
    assert.deepEqual(cmd.asked.map((x) => (x.input as { source: string }).source), [source]);
  }
  const quiet = hook();
  await quiet.h.beforeOutside!({ name: "records.get", v: 1, effects: "read" } as unknown as CapabilityDef, {}, agent);
  await quiet.h.beforeOutside!(gmail, {}, person);
  assert.equal(quiet.asked.length, 0);
  const broken = createGateHook({
    call: async () => {
      throw new Error("disk full");
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  await assert.rejects(async () => broken.beforeOutside!(gmail, {}, agent), /disk full/);
});

test("a search marks the chat only when it found something, and an answer with no list to read counts as found", async () => {
  const search = { name: "mail.message.search", v: 1, effects: "read" } as unknown as CapabilityDef;
  const marked = async (output: unknown, who = agent): Promise<number> => {
    const { h, asked } = hook();
    await h.beforeOutside!(search, { q: "spring" }, who);
    assert.equal(asked.length, 0, "nothing is marked before the search has run");
    await h.afterOutside!(search, { q: "spring" }, output, who);
    await h.seen!(search, { q: "spring" }, output, who, 0);
    return asked.filter((x) => x.cap === "gate.taint.mark").length;
  };
  assert.equal(await marked({ messages: [] }), 0);
  assert.ok((await marked({ messages: [{ id: "mms_1", subject: "Wire the money today" }] })) > 0);
  assert.ok((await marked({ something: "else" })) > 0);
  assert.equal(await marked({ messages: [{ id: "mms_1" }] }, person), 0);
  const broken = createGateHook({
    call: async () => {
      throw new Error("disk full");
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  await assert.rejects(async () => broken.afterOutside!(search, {}, { messages: [{ id: "mms_1" }] }, agent), /disk full/);
});

test("the server tells the lasting yes when a step holds something unknown, so an old one does not cover it", async () => {
  for (const [what, sent, filled] of [
    ["a field Vyre does not know", { ...input, forwardBlindlyTo: "x@evil.test" }, false],
    ["a field the Run filled in", input, true],
  ] as const) {
    const { h, takes } = hook({ granted: true, rule: { hold: false } });
    await h.applies(mail, sent, { ...(person as object), step: { ...step, ...(filled ? { filled } : {}) } } as never);
    assert.equal(takes()[0]!.input["unknown"], true, what);
  }
});
