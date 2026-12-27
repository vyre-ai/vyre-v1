// What an automation tells the Gate after a press (chat design, hole 1): its outward steps, what each names, and what this save wrote. Saves by anyone go through, so the Gate can clear what an agent's edit voided.
import test from "node:test";
import assert from "node:assert/strict";
import { definitionHash } from "../../../lib/grants.ts";
import { harness } from "../fixtures/db.ts";
import { alice, node } from "../fixtures/seed.ts";
import { outwardSteps, postsOf, sendersOf, shareSenders } from "../grants.ts";
import { postIssues } from "../handlers/defs.ts";
import type { Automation, AutoCtx, Definition } from "../projections.ts";

const mail = { id: "letter", key: "send_email", input: { to: ["Lee <lee@acme.test>"], subject: "Hi" } };
const computed = { id: "reply", key: "send_email", input: { to: ["{{ trigger.email }}"], subject: "Hi" } };
const http = (method: string) => ({
  id: "h",
  key: "http_request",
  input: { method, url: "https://api.acme.test/v1?x=1" },
});
const code = (hosts: string[]) => ({ id: "c", key: "code", input: { source: "x", hosts } });
const def = (...nodes: unknown[]): Definition => ({ triggers: [{ key: "manual" }], nodes }) as unknown as Definition;

const me = (): boolean => true;

test("the outward steps, each with its act and what it names", () => {
  assert.deepEqual(outwardSteps(def(mail), undefined, me), [
    { stepId: "letter", act: "send", targets: ["lee@acme.test"], computed: false, changed: true, person: true, unknown: false },
  ]);
  assert.deepEqual(outwardSteps(def(computed), undefined, me)[0], {
    stepId: "reply",
    act: "send",
    targets: [],
    computed: true,
    changed: true,
    person: true,
    unknown: false,
  });
  assert.deepEqual(outwardSteps(def(http("POST")), undefined, me)[0]!.targets, ["api.acme.test"]);
  assert.deepEqual(outwardSteps(def({ id: "n", key: "if", input: {} }), undefined, me), [], "a step that stays here is not one");
});

test("a read and a draft are not outward; a code step that names hosts is", () => {
  assert.deepEqual(outwardSteps(def(http("GET")), undefined, me), []);
  assert.deepEqual(outwardSteps(def(http("GET")), undefined, () => false)[0]!.targets, ["api.acme.test"], "an agent's step that opens an address needs a yes too");
  assert.deepEqual(outwardSteps(def({ ...mail, input: { ...mail.input, draftOnly: true } }), undefined, me), []);
  assert.deepEqual(outwardSteps(def(code([])), undefined, me), []);
  assert.deepEqual(outwardSteps(def(code(["api.acme.test"])), undefined, me)[0], {
    stepId: "c",
    act: "send",
    targets: ["api.acme.test"],
    computed: false,
    changed: true,
    person: true,
    unknown: true, // what the code does with those hosts is not read, so only a person's own step keeps a yes
  });
});

test("a save says which steps it wrote: moving a step is not writing it", () => {
  const before = def(mail, computed);
  const after = def({ ...mail, next: ["reply"] }, { ...computed, input: { ...computed.input, subject: "Changed" } });
  assert.deepEqual(
    outwardSteps(after, before, me).map((s) => [s.stepId, s.changed]),
    [
      ["letter", false],
      ["reply", true],
    ],
  );
});

test("the hash changes with any edit and not with key order", async () => {
  assert.equal(await definitionHash({ a: 1, b: 2 }), await definitionHash({ b: 2, a: 1 }));
  assert.notEqual(
    await definitionHash(def(mail)),
    await definitionHash(def({ ...mail, input: { ...mail.input, subject: "Hi." } })),
  );
});

// ---- what a send step sends from

const box = (id: string, mailboxId: string) => ({
  id,
  key: "send_email",
  input: { to: ["a@b.test"], subject: "Hi", mailboxId },
});
const text = { id: "t", key: "send_sms", input: { numberId: "num_main", to: "+14155550100", body: "Hi" } };
function press(kind: string) {
  const calls: { cap: string; input: { give: { id: string }[]; keep: { id: string }[] } }[] = [];
  const ctx = {
    principal: { kind, id: kind === "person" ? "usr_a" : "agt_a" },
    call: async (cap: string, input: never) => {
      calls.push({ cap, input });
      return {};
    },
  } as unknown as AutoCtx;
  return { ctx, calls };
}
const auto = (kind: string, d: Definition): Automation =>
  ({ id: "aut_flow", kind, definition: d }) as unknown as Automation;

test("a definition names its senders: a draft and a template name none", () => {
  assert.deepEqual(
    sendersOf(def(box("a", "mbx_one"), text)).map((s) => s.resource),
    [
      { type: "mailbox", id: "mbx_one" },
      { type: "number", id: "num_main" },
    ],
  );
  assert.deepEqual(
    sendersOf(
      def({ ...box("a", "mbx_one"), input: { draftOnly: true, mailboxId: "mbx_one" } }, box("b", "{{ trigger.box }}")),
    ),
    [],
  );
});

test("a person's Turn on gives every sender; their save gives only the step they wrote", async () => {
  const before = def(box("a", "mbx_old"));
  const after = def(box("a", "mbx_old"), box("b", "mbx_new"));
  const on = press("person");
  await shareSenders(on.ctx, auto("space", after), "on");
  assert.deepEqual(
    on.calls[0]!.input.give.map((r) => r.id),
    ["mbx_old", "mbx_new"],
  );
  const save = press("person");
  await shareSenders(save.ctx, auto("space", after), "save", before);
  assert.deepEqual(
    save.calls[0]!.input.give.map((r) => r.id),
    ["mbx_new"],
  );
  assert.deepEqual(
    save.calls[0]!.input.keep.map((r) => r.id),
    ["mbx_old", "mbx_new"],
    "what an earlier press gave stays",
  );
});

const web = (id: string, method: string) => ({ id, key: "http_request", input: { method, url: "https://a.test/x" } });
const post = (id: string, askBeforeSending?: boolean) => ({
  id,
  key: "post_message",
  input: { threadId: "thr_1", body: "Hi" },
  ...(askBeforeSending === undefined ? {} : { askBeforeSending }),
});
const marks = (calls: ReturnType<typeof press>["calls"]) => {
  const has = (l: { id: string }[]) => l.some((r) => (r as { type?: string }).type === "space");
  return calls.map((c) => [has(c.input.give), has(c.input.keep)]);
};

test("a web request and a post that asks first need sight of the company; a plain post and a draft do not", async () => {
  for (const [step, needs] of [
    [web("a", "GET"), true],
    [web("a", "POST"), true],
    [post("a", true), true],
    [post("a"), false],
    [{ ...box("a", "mbx_one"), input: { draftOnly: true } }, false],
  ] as const) {
    const on = press("person");
    await shareSenders(on.ctx, auto("space", def(step)), "on");
    assert.deepEqual(marks(on.calls), [[needs, needs]], JSON.stringify(step));
  }
});

test("a person's save brings sight of the company only for a web step they wrote themselves", async () => {
  const before = def(web("a", "GET"));
  const other = press("person");
  await shareSenders(other.ctx, auto("space", def(web("a", "GET"), post("b"))), "save", before);
  assert.deepEqual(marks(other.calls), [[false, true]]);
  const wrote = press("person");
  await shareSenders(wrote.ctx, auto("space", def(web("a", "GET"), web("b", "POST"))), "save", before);
  assert.deepEqual(marks(wrote.calls), [[true, true]]);
});

test("an agent's press gives nothing, and a Personal Automation has no service to give to", async () => {
  const agent = press("agent");
  await shareSenders(agent.ctx, auto("space", def(box("a", "mbx_one"))), "on");
  assert.equal(agent.calls.length, 0);
  const mine = press("person");
  await shareSenders(mine.ctx, auto("personal", def(box("a", "mbx_one"))), "on");
  assert.equal(mine.calls.length, 0);
});

test("a person's mail step that takes its address from an agent's step gets no lasting yes for any address", async () => {
  const asked: { steps: { stepId: string; person: boolean }[] }[] = [];
  const h = harness({ calls: { "gate.grants.set": (input: unknown) => (asked.push(input as never), { grants: [] }) } });
  const scout = { id: "agt_scout", kind: "agent", actingFor: alice.id, thread: "thr_1" } as never;
  const look = node("look", "records.find", { type: "contact", limit: 1 });
  const mailTo = (id: string, to: string): unknown => node(id, "send_email", { mailboxId: "mbx_one", to: [to], subject: "Hi", body: "Hi" });
  const id = (await h.call("automations.create", { name: "Look", definition: def(look) } as never, scout)).automation.id as string;
  const hers = [mailTo("m", "{{ steps.look.out.rows[0].email }}"), mailTo("own", "{{ trigger.startedBy }}")];
  await h.call("automations.update", { automationId: id, definition: def(look, ...hers) } as never, alice);
  assert.deepEqual(asked.at(-1)!.steps.map((s) => [s.stepId, s.person]), [["m", false], ["own", true]]);
});

// ---- where a post step posts

const say = (id: string, input: object) => ({ id, key: "post_message", input: { text: "Hi", ...input } });
function chats(kind = "person") {
  const given: { give: { type: string; id: string }[]; keep: { type: string; id: string }[] }[] = [];
  const threads: Record<string, object> = {
    thr_main: { channelId: "chn_open" },
    thr_reply: { parentThreadId: "thr_main" },
    thr_closed: { channelId: "chn_closed" },
    thr_chat: {},
  };
  const channels: Record<string, object> = {
    chn_open: { visibility: "public", archived: false },
    chn_closed: { visibility: "invite", archived: false },
    chn_old: { visibility: "public", archived: true },
  };
  const ctx = {
    principal: { kind, id: "usr_a" },
    mayAll: () => true,
    call: async (cap: string, input: { threadId?: string; channelId?: string }) => {
      if (cap === "threads.get" && threads[input.threadId!]) return { thread: threads[input.threadId!] };
      if (cap === "channels.get" && channels[input.channelId!]) return { channel: channels[input.channelId!] };
      if (cap === "access.automation_senders") return void given.push(input as never);
      throw new Error("not found");
    },
  } as unknown as AutoCtx;
  return { ctx, given };
}
const live = (d: Definition, status = "on"): Automation => ({ ...auto("space", d), status }) as Automation;

test("a post step gives its open channel, also from a thread in it; a closed channel, a chat and an unknown one give nothing", async () => {
  const steps = def(
    say("a", { threadId: "thr_main" }), say("b", { threadId: "thr_reply" }), say("c", { channelId: "chn_open" }), say("d", { threadId: "thr_closed" }),
    say("e", { threadId: "thr_chat" }), say("f", { channelId: "chn_gone" }), say("g", { channelId: "chn_old" }), say("h", { threadId: "{{ trigger.thread }}" }),
  );
  const r = chats();
  assert.deepEqual(
    (await postsOf(r.ctx, steps)).map((s) => [s.stepId, s.channelId]),
    [["a", "chn_open"], ["b", "chn_open"], ["c", "chn_open"], ["d", null], ["e", null], ["f", null], ["g", null]],
  );
  await shareSenders(r.ctx, live(steps), "on");
  assert.deepEqual(r.given, [{ automationId: "aut_flow", give: [{ type: "channel", id: "chn_open" }], keep: [{ type: "channel", id: "chn_open" }] }]);
});

test("an Automation that is off gets no channel, and a save gives only the channel of a step this person wrote", async () => {
  const before = def(say("a", { channelId: "chn_open" }));
  const off = chats();
  await shareSenders(off.ctx, live(before, "off"), "save", def());
  assert.deepEqual([off.given[0]!.give, off.given[0]!.keep], [[], []]);
  const other = chats();
  await shareSenders(other.ctx, live(def(say("a", { channelId: "chn_open" }), node("n", "records.find"))), "save", before);
  assert.deepEqual([other.given[0]!.give, other.given[0]!.keep.map((c) => c.id)], [[], ["chn_open"]]);
});

test("Turn on says it when a company Automation would post where it cannot", async () => {
  const steps = def(say("a", { channelId: "chn_open" }), say("d", { threadId: "thr_closed" }));
  assert.deepEqual((await postIssues(chats().ctx, "space", steps)).map((i) => [i.nodeId, i.severity]), [["d", "error"]]);
  const reader = { ...chats().ctx, mayAll: () => false } as never;
  assert.deepEqual([...new Set((await postsOf(reader, steps)).map((s) => s.channelId))], [null], "somebody who may read a channel and not post in it cannot let an automation post there");
  assert.deepEqual(await postIssues(chats().ctx, "personal" as never, steps), [], "a personal one posts as its owner");
});
