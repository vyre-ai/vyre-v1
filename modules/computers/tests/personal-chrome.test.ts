// An agent working in the person's own Chrome (Chrome step 2): the Chrome tools run there only when the call asks for it (inMyChrome), the person said so in this turn ("in my Chrome", "on my computer",
// the Use my Chrome choice), and the person signed in to that Chrome is the one the agent works for, in the Space they picked, with Chrome open to agents. Never by default, never for another
// person's agent. A held item and the first picture leave their cards in the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { bindPersonalChrome, ensure } from "../projections.ts";
import type { PersonalChrome } from "../projections.ts";
import { asPerson, codeOf, DANA, harness, OMAR } from "../fixtures/harness.ts";
import { tool } from "./tools.fixture.ts";
import { consumers } from "../impl.ts";
import { cardDigest } from "../../../lib/chrome-card-digest.ts";

const THUMB = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
function port(o: { person?: string; open?: boolean; answers?: Record<string, Record<string, unknown>> } = {}) {
  const calls: Array<{
    tool: string;
    args: Record<string, unknown>;
    agent: { id: string };
    space: string;
    thread?: string;
  }> = [];
  const p: PersonalChrome = {
    async available(a) {
      return o.open !== false && a.person === (o.person ?? DANA);
    },
    async call(a) {
      calls.push(a);
      return o.answers?.[a.tool] ?? { ok: true };
    },
    held: async (id) =>
      id === "hld_ab12"
        ? {
            site: "mail.test",
            kind: "send",
            summary: "send: Send on mail.test",
            card: { to: "dana@client.test", subject: "Deed", message: "Hi" },
          }
        : null,
    frame: () => ({ site: "mail.test", thumb: THUMB }),
    plan: () => ({ goal: "Draft the email", steps: ["Opened Contacts", "Drafted the email"], done: 2 }),
    drop() {},
    jobDone() {}, takeOver() {},
    watch() {},
    linkHold() {},
  };
  bindPersonalChrome(p);
  return calls;
}
/** The chat's lines as `chat.messages.list` answers them: `said` is what the person wrote last (as them unless `by` names someone else). */
const chat =
  (said: string, by = DANA) =>
  () => ({
    messages: [
      { threadSeq: 1, author: { kind: "person", id: by }, body: "an older line that asked for my Chrome" },
      { threadSeq: 2, author: { kind: "agent", id: "agt_scout" }, body: "Sure" },
      { threadSeq: 3, author: { kind: "person", id: by }, body: said },
    ],
    hasMore: false,
  });
const ASK = "Please check the inbox in my Chrome";
const agentFor = (person: string, thread: string | null = "thr_1", said = ASK, by = person, lines = chat(said, by)) => {
  const h = harness({
    principal: { kind: "agent", id: "agt_scout" },
    actingFor: person,
    respond: { "browser.cards.post": () => ({ posted: true }), "chat.messages.list": lines },
  });
  if (thread) h.ctx.thread = thread;
  return h;
};
const MINE = { inMyChrome: true } as const;

test("an agent works in its person's Chrome when asked to, and what the extension answers is what the tool answers", async () => {
  const calls = port({
    answers: { chrome_snapshot: { url: "https://mail.test/", title: "Mail", tree: "- page [e1]", truncated: false } },
  });
  try {
    const h = agentFor(DANA, "thr_first");
    const out = await tool["computers.chrome.snapshot"]!(h.ctx, { ...MINE });
    assert.equal(out.title, "Mail");
    assert.deepEqual(
      [calls[0]!.tool, calls[0]!.agent.id, calls[0]!.space],
      ["chrome_snapshot", "agt_scout", "spc_computerstest"],
    );
    assert.equal(
      (await tool["computers.chrome.snapshot"]!(h.ctx, { computerId: "my-chrome" })).title,
      "Mail",
      "or by the older name",
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("only for the person signed in to that Chrome: another person's agent, a Chrome not opened to agents, and a person calling are refused", async () => {
  try {
    port();
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(agentFor(OMAR).ctx, { computerId: "my-chrome" }),
      (e) => codeOf(e) === "provider.unavailable",
    );
    port({ open: false });
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(agentFor(DANA).ctx, { computerId: "my-chrome" }),
      (e) => codeOf(e) === "provider.unavailable",
    );
    port();
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(harness().ctx, { computerId: "my-chrome" }),
      (e) => codeOf(e) === "validation.bad_input",
      "only an agent",
    );
    const noOne = agentFor(DANA);
    delete (noOne.ctx as { actingFor?: string }).actingFor;
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(noOne.ctx, { computerId: "my-chrome" }),
      (e) => codeOf(e) === "validation.bad_input",
      "work for nobody has no Chrome",
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("a held send leaves its card in the chat with the page's own fields, once, and the first picture leaves Using your Chrome", async () => {
  const calls = port({
    answers: {
      chrome_act: { ok: false, heldId: "hld_ab12", why: "held" },
      chrome_snapshot: { url: "https://mail.test/", title: "Mail", tree: "x", truncated: false },
    },
  });
  try {
    const h = agentFor(DANA, "thr_1");
    const out = await tool["computers.chrome.act"]!(h.ctx, { ref: "e1", action: "click", ...MINE });
    assert.equal(out.heldId, "hld_ab12");
    assert.equal(calls[0]!.thread, "thr_1");
    const posts = h.calls("browser.cards.post");
    const held = posts
      .map((p) => p.input["block"] as { type: string; data: Record<string, any> })
      .find((b) => b.type === "chrome_held")!;
    assert.deepEqual(
      [held.data["heldId"], held.data["card"].to, held.data["state"]],
      ["hld_ab12", "dana@client.test", "waiting"],
    );
    const blocks = posts.map((p) => p.input["block"] as { type: string; data: Record<string, any> });
    const step = blocks.find((b) => b.type === "chrome_step" && !b.data["steps"])!;
    const plan = blocks.find((b) => b.type === "chrome_step" && b.data["steps"])!;
    assert.deepEqual(
      plan.data["steps"],
      [
        { text: "Opened Contacts", state: "done" },
        { text: "Drafted the email", state: "done" },
        { text: "Send waits for you", state: "waiting" },
      ],
      "the checklist above the held card",
    );
    assert.equal(plan.data["state"], "waiting");
    assert.deepEqual([step.data["site"], step.data["thumb"], step.data["state"]], ["mail.test", THUMB, "using"]);
    await tool["computers.chrome.snapshot"]!(h.ctx, { ...MINE });
    assert.equal(
      h
        .calls("browser.cards.post")
        .filter(
          (p) =>
            (p.input["block"] as { type: string; data: Record<string, unknown> }).type === "chrome_step" &&
            !(p.input["block"] as { data: Record<string, unknown> }).data["steps"],
        ).length,
      1,
      "one picture card for a burst",
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("a screenshot comes back as png whichever name the extension used", async () => {
  port({ answers: { chrome_screenshot: { image: "iVBORw0KGgo=", width: 800, height: 600 } } });
  try {
    const out = await tool["computers.chrome.screenshot"]!(agentFor(DANA).ctx, { ...MINE });
    assert.ok(out.fileId, "kept as a file like any screenshot");
  } finally {
    bindPersonalChrome(null);
  }
});

// ---- the gate: the person's own Chrome only when they asked in this turn

test("without the ask in this turn the person's Chrome is refused, and nothing reaches it", async () => {
  const calls = port();
  try {
    const refused = async (h: ReturnType<typeof agentFor>, input: Record<string, unknown>) => {
      await assert.rejects(
        () => tool["computers.chrome.snapshot"]!(h.ctx, input),
        (e) =>
          codeOf(e) === "validation.bad_input" &&
          /did not ask for their own Chrome/.test(String((e as { message?: string }).message ?? JSON.stringify(e))),
      );
    };
    await refused(agentFor(DANA, "thr_1", "Check the inbox and summarise it"), { ...MINE });
    await refused(agentFor(DANA, "thr_1", "Check the inbox and summarise it"), { computerId: "my-chrome" });
    await refused(agentFor(DANA, "thr_1", "Check the inbox, but not in my Chrome please"), { ...MINE });
    await refused(agentFor(DANA, "thr_1", "Please do not use my Chrome for this"), { ...MINE });
    await refused(agentFor(DANA, "thr_1", "Do it without my Chrome"), { ...MINE });
    await refused(agentFor(DANA, "thr_1", "Answered: Use the Space browser (space)"), { ...MINE });
    await refused(agentFor(DANA, "thr_1", ASK, OMAR), { ...MINE }); // someone else in the chat asked, not the person the agent works for
    await refused(agentFor(DANA, null), { ...MINE }); // no chat, no turn to have asked in
    // words an agent put into an automation go out in the person's name: they are no ask, and an older ask of the person does not count for the turn they start
    for (const said of [ASK, "Good morning"]) {
      const asked = chat(ASK)();
      const lines = [...asked.messages, { threadSeq: 4, author: { kind: "person", id: DANA }, body: said, filledBy: "agt_scout" }];
      await refused(agentFor(DANA, "thr_1", ASK, DANA, () => ({ ...asked, messages: lines })), { ...MINE });
    }
    assert.equal(calls.length, 0, "the extension was never called");
  } finally {
    bindPersonalChrome(null);
  }
});

test("no ask, no flag: an agent with no computer is not sent to the person's Chrome", async () => {
  const calls = port();
  try {
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(agentFor(DANA).ctx, {}),
      (e) => codeOf(e) === "validation.not_found",
      "the old answer: this agent has no computer",
    );
    await assert.rejects(
      () => tool["computers.chrome.open"]!(agentFor(DANA).ctx, { url: "https://mail.test/" }),
      (e) => codeOf(e) === "validation.not_found",
    );
    assert.equal(calls.length, 0);
  } finally {
    bindPersonalChrome(null);
  }
});

test("the ask is the newest line of the person: an earlier ask does not carry over, and every way of asking counts", async () => {
  const calls = port({ answers: { chrome_state: { url: "https://mail.test/", title: "Mail", loading: false } } });
  try {
    const ok = async (said: string) => {
      const n = calls.length;
      await tool["computers.chrome.state"]!(agentFor(DANA, "thr_1", said).ctx, { ...MINE });
      assert.equal(calls.length, n + 1, said);
    };
    await ok("Open the Lab 7 sheet in my Chrome");
    await ok("do it on my computer");
    await ok("Use my own Chrome and look at the invoice");
    await ok("Answered: Use my Chrome (mine)");
    await ok("go to the tab I have open for Gmail and archive the old ones");
    const n = calls.length;
    await assert.rejects(
      () => tool["computers.chrome.state"]!(agentFor(DANA, "thr_1", "Thanks. Now draft the reply").ctx, { ...MINE }),
      (e) => codeOf(e) === "validation.bad_input",
      "the line before it asked; this one did not",
    );
    assert.equal(calls.length, n);
  } finally {
    bindPersonalChrome(null);
  }
});

test("held sends, Stop and Resume need no new ask: they finish what an ask began", async () => {
  const calls = port({
    answers: {
      chrome_send: { sent: true },
      chrome_stop: { stopped: true },
      chrome_resume: { resumed: true },
      chrome_status: { connected: true, paused: false, held: [] },
    },
  });
  try {
    const h = agentFor(DANA, "thr_1", "Thanks, I approved it");
    assert.equal((await tool["computers.chrome.send"]!(h.ctx, { heldId: "hld_ab12", ...MINE })).sent, true);
    assert.equal((await tool["computers.chrome.stop"]!(h.ctx, { ...MINE })).stopped, true);
    assert.equal((await tool["computers.chrome.resume"]!(h.ctx, { ...MINE })).resumed, true);
    assert.equal((await tool["computers.chrome.status"]!(h.ctx, { ...MINE })).connected, true);
    assert.deepEqual(
      calls.map((c) => c.tool),
      ["chrome_send", "chrome_stop", "chrome_resume", "chrome_status"],
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("chrome_resume tells the extension how long ago the message that started this turn was sent: a person's own plain message that started a message turn, never a routine's, a wake's, another person's or the agent's own claim", async () => {
  const calls = port({ answers: { chrome_resume: { resumed: true } } });
  try {
    const probe = harness({ principal: { kind: "agent", id: "agt_scout" }, actingFor: DANA });
    const now = probe.ctx.now();
    const old: any[] = [];
    const lines: any[] = [
      {
        messageId: "msg_a",
        threadSeq: 1,
        author: { kind: "person", id: DANA },
        kind: "text",
        createdAt: now - 5_000,
        body: "go on",
      },
      {
        messageId: "msg_b",
        threadSeq: 2,
        author: { kind: "agent", id: "agt_scout" },
        kind: "agent",
        createdAt: now - 1_000,
        body: "ok",
      },
      {
        messageId: "msg_c",
        threadSeq: 3,
        author: { kind: "person", id: DANA },
        kind: "text",
        via: { routineOwner: DANA },
        createdAt: now - 500,
        body: "routine",
      },
      {
        messageId: "msg_d",
        threadSeq: 4,
        author: { kind: "person", id: "usr_other" },
        kind: "text",
        createdAt: now - 200,
        body: "someone else",
      },
      {
        messageId: "msg_e",
        threadSeq: 5,
        author: { kind: "person", id: DANA },
        kind: "text",
        createdAt: now - 100,
        body: "wait, don't",
      },
    ];
    const sentFor = async (turn: Record<string, unknown> | undefined) => {
      const g = harness({
        principal: { kind: "agent", id: "agt_scout" },
        actingFor: DANA,
        respond: {
          "chat.message.get": (i: any) => ({ message: [...lines, ...old].find((l) => l.messageId === i.messageId) }),
        },
      });
      g.ctx.thread = "thr_1";
      if (turn) g.ctx.turn = turn as never;
      await tool["computers.chrome.resume"]!(g.ctx, { ...MINE });
      return calls.at(-1)!.args["turnMessageAgeMs"] as number | undefined;
    };
    const person = (messageId: string, authorId = DANA) => ({
      kind: "message",
      messageId,
      authorKind: "person",
      authorId,
    });
    const sent = await sentFor(person("msg_a"));
    assert.ok(
      sent !== undefined && sent >= 4_900 && sent <= 6_000,
      `the message that started the turn, five seconds ago (${sent})`,
    );
    assert.equal(
      await sentFor({ kind: "wake" }),
      undefined,
      "a routine or wake turn after the person's later message: nothing claimed",
    );
    assert.equal(
      await sentFor({ kind: "wake", messageId: "msg_e", authorKind: "person", authorId: DANA }),
      undefined,
      "only a message turn counts",
    );
    const viaInterrupt = await sentFor({ kind: "interrupt", messageId: "msg_a", authorKind: "person", authorId: DANA });
    assert.ok(
      viaInterrupt !== undefined && viaInterrupt >= 4_900,
      "an interrupt the person started with their own words counts like a message",
    );
    old.push({
      messageId: "msg_far",
      threadSeq: 1,
      author: { kind: "person", id: DANA },
      kind: "text",
      createdAt: now - 3_600_000,
      body: "long ago",
    });
    for (let i = 0; i < 100; i++)
      old.push({
        messageId: `msg_f${i}`,
        threadSeq: 10 + i,
        author: { kind: "agent", id: "agt_scout" },
        kind: "agent",
        createdAt: now - 3_000_000 + i,
        body: "busy",
      });
    const far = await sentFor(person("msg_far"));
    assert.ok(far !== undefined && far >= 3_599_000, "found by id in a chat of 100 later lines");
    assert.equal(await sentFor({ kind: "resume" }), undefined, "a resumed turn: nothing claimed");
    assert.equal(await sentFor(undefined), undefined, "no cause known: nothing claimed");
    assert.equal(await sentFor(person("msg_b")), undefined, "an agent's line is not the person's");
    assert.equal(
      await sentFor({ kind: "message", messageId: "msg_b", authorKind: "agent", authorId: "agt_scout" }),
      undefined,
    );
    assert.equal(await sentFor(person("msg_c")), undefined, "a line a routine posted for them");
    assert.equal(await sentFor(person("msg_d", "usr_other")), undefined, "someone else's message");
    assert.equal(await sentFor(person("msg_zzz")), undefined, "a message not in the chat");
    // what the model puts in the call's own input never reaches the extension
    const g = harness({
      principal: { kind: "agent", id: "agt_scout" },
      actingFor: DANA,
      respond: {
        "chat.message.get": (i: any) => ({ message: [...lines, ...old].find((l) => l.messageId === i.messageId) }),
      },
    });
    g.ctx.thread = "thr_1";
    g.ctx.turn = { kind: "wake" };
    await Promise.resolve(tool["computers.chrome.resume"]!(g.ctx, { ...MINE, turnMessageAgeMs: 1 } as never)).catch(
      () => undefined,
    );
    assert.equal(calls.at(-1)!.args["turnMessageAgeMs"], undefined, "a claim in the input is not forwarded");
  } finally {
    bindPersonalChrome(null);
  }
});

test("when the app or the extension is not connected the answer says so plainly and offers the Space browser", async () => {
  try {
    port({ open: false });
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(agentFor(DANA).ctx, { ...MINE }),
      (e) => {
        const m = String((e as { message?: string }).message ?? "");
        return codeOf(e) === "provider.unavailable" && /not connected/.test(m) && /Space browser/.test(m);
      },
    );
    bindPersonalChrome(null); // no bridge bound at all: the daemon has no extension
    await assert.rejects(
      () => tool["computers.chrome.snapshot"]!(agentFor(DANA).ctx, { ...MINE }),
      (e) =>
        codeOf(e) === "provider.unavailable" && /Space browser/.test(String((e as { message?: string }).message ?? "")),
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("a batch runs in the person's Chrome only when asked, and each step is checked by the same gate", async () => {
  const calls = port({
    answers: { chrome_snapshot: { url: "https://mail.test/", title: "Mail", tree: "x", truncated: false } },
  });
  try {
    const out = await tool["computers.chrome.batch"]!(agentFor(DANA).ctx, {
      ...MINE,
      steps: [{ tool: "chrome_snapshot", args: { inMyChrome: false } }],
    });
    assert.equal(out.results[0].ok, true);
    assert.equal(calls.length, 1, "the step cannot step out of the batch's choice");
    const none = await tool["computers.chrome.batch"]!(agentFor(DANA, "thr_1", "just look").ctx, {
      ...MINE,
      steps: [{ tool: "chrome_snapshot", args: {} }],
    });
    assert.equal(none.results[0].ok, false);
    assert.equal(calls.length, 1);
  } finally {
    bindPersonalChrome(null);
  }
});

test("find passes its site to the extension, and needs one", async () => {
  const calls = port({
    answers: { chrome_tabs: { tabs: [{ tabId: "8", url: "https://mail.test/inbox", title: "Inbox", active: false }] } },
  });
  try {
    const h = agentFor(DANA);
    const out = await tool["computers.chrome.tabs"]!(h.ctx, { ...MINE, action: "find", site: " mail.test " });
    assert.equal(out.tabs[0].tabId, "8");
    assert.deepEqual([calls[0]!.tool, calls[0]!.args], ["chrome_tabs", { action: "find", site: "mail.test" }]);
    await assert.rejects(
      () => tool["computers.chrome.tabs"]!(h.ctx, { ...MINE, action: "find" }),
      (e) => codeOf(e) === "validation.bad_input",
    );
  } finally {
    bindPersonalChrome(null);
  }
});

test("in the person's own Chrome an act goes straight to the extension, which holds it: no free path, no probe, and a hold is released under the act the extension named", async () => {
  const calls = port({
    answers: {
      chrome_click: { ok: false, heldId: "hld_ab12", act: "pay", why: "held" },
      chrome_eval: { ok: false, heldId: "hld_cd34", act: "send", why: "held" },
      chrome_open: { ok: false, heldId: "hld_ef56", act: "send", why: "held" },
      chrome_send: { sent: true },
    },
  });
  try {
    const h = agentFor(DANA, "thr_acts");
    const click = await tool["computers.chrome.click"]!(h.ctx, { ...MINE, ref: "e2" });
    assert.deepEqual([click.ok, click.heldId, click.act], [false, "hld_ab12", "pay"], "the held answer reaches the agent with its act");
    const script = await tool["computers.chrome.eval"]!(h.ctx, { ...MINE, expression: "1" });
    assert.deepEqual([script.heldId, script.act], ["hld_cd34", "send"]);
    const open = await tool["computers.chrome.open"]!(h.ctx, { ...MINE, url: "https://mail.test/u/unsubscribe" });
    assert.equal(open.heldId, "hld_ef56");
    assert.deepEqual(
      calls.map((c) => c.tool),
      ["chrome_click", "chrome_eval", "chrome_open"],
      "only the three acts went out: no judgement call, and nothing was done by the free path",
    );
    assert.equal(h.calls("computers.act.apply").length, 0, "the free path is for an agent's own computer");
    await tool["computers.chrome.send_pay"]!(h.ctx, { ...MINE, heldId: "hld_ab12" });
    await tool["computers.chrome.send"]!(h.ctx, { ...MINE, heldId: "hld_cd34" });
    await tool["computers.chrome.send_delete"]!(h.ctx, { ...MINE, heldId: "hld_gh78" });
    assert.deepEqual(
      calls.slice(3).map((c) => [c.tool, c.args["act"]]),
      [["chrome_send", "pay"], ["chrome_send", "send"], ["chrome_send", "delete"]],
      "each release says which gate act the door cleared, so the extension can refuse a mismatch",
    );
  } finally {
    bindPersonalChrome(null);
  }
});

function heldPort(person: string, answers: Record<string, unknown>) {
  const calls: Array<{ tool: string; args: Record<string, unknown>; agent: { id: string } }> = [];
  bindPersonalChrome({
    async available(a) {
      return a.person === person;
    },
    async call(a) {
      calls.push(a);
      return answers as Record<string, unknown>;
    },
    held: async () => null,
    frame: () => null,
    plan: () => null,
    drop() {},
    jobDone() {}, takeOver() {},
    watch() {},
    linkHold() {},
  });
  return calls;
}
const CARD = {
  id: "hld_1",
  kind: "send",
  agent: { id: "agt_mira", name: "Mira" },
  site: "example.com",
  why: "The page is about to send something in script.",
  summary: "Mira's press on example.com is about to send 2 requests",
  requests: [
    { method: "POST", host: "example.com", path: "/cart", other: false },
    { method: "PUT", host: "api.other.test", path: "/x", other: true, body: "card=4242", headers: { cookie: "sid=1" } },
  ],
  expires: 1_760_000_600_000,
  body: "never passes",
};

test("the open cards in your own Chrome: a person sees all of them, an agent only its own, and nothing but what the card shows gets through", async () => {
  const calls = heldPort(DANA, { cards: [CARD, { ...CARD, id: "hld_2", kind: "weird" }, { nothing: 1 }] });
  try {
    const mine = await tool["computers.chrome.held"]!(harness({ principal: { kind: "person", id: DANA } }).ctx, {});
    assert.equal(mine.connected, true);
    assert.deepEqual(mine.cards.map((c: { id: string; kind: string }) => [c.id, c.kind]), [["hld_1", "send"], ["hld_2", "send"]], "a card with no id is dropped, an unknown kind reads as send");
    assert.deepEqual(mine.cards[0].agent, { id: "agt_mira", name: "Mira" });
    assert.deepEqual(mine.cards[0].requests[1], { method: "PUT", host: "api.other.test", path: "/x", other: true }, "method, host and path: no body, no header");
    assert.equal(mine.cards[0].digest, await cardDigest(CARD), "the card carries the fingerprint the Allow will bring back, made as the Space makes it");
    assert.equal(JSON.stringify(mine).includes("4242"), false);
    assert.equal(JSON.stringify(mine).includes("never passes"), false);
    assert.deepEqual(calls[0]!.args, { all: true }, "the Chrome's owner asks for every card in it");
    // an agent asks for its own
    await tool["computers.chrome.held"]!(agentFor(DANA).ctx, {});
    assert.deepEqual(calls[1]!.args, { all: false });
    assert.equal(calls[1]!.agent.id, "agt_scout");
  } finally {
    bindPersonalChrome(null);
  }
});

test("one person cannot read another's held cards: the Chrome that answers is the one signed in as the caller", async () => {
  const calls = heldPort(DANA, { cards: [CARD] });
  try {
    const other = await tool["computers.chrome.held"]!(harness({ principal: { kind: "person", id: OMAR } }).ctx, {});
    assert.deepEqual(other, { connected: false, cards: [] });
    const agentOfOmar = await tool["computers.chrome.held"]!(agentFor(OMAR).ctx, {});
    assert.deepEqual(agentOfOmar, { connected: false, cards: [] });
    assert.equal(calls.length, 0, "Dana's Chrome was never asked");
    bindPersonalChrome(null);
    assert.deepEqual(await tool["computers.chrome.held"]!(harness({ principal: { kind: "person", id: DANA } }).ctx, {}), { connected: false, cards: [] }, "no Chrome open at all");
  } finally {
    bindPersonalChrome(null);
  }
});

test("a card is tied to the agent's ask to send it: the task and the hold the person decides, for the person only, and none until the agent asked", async () => {
  const calls = heldPort(DANA, { cards: [CARD, { ...CARD, id: "hld_2" }] });
  const holds = [
    { id: "hld_gate1", taskId: "tsk_a1", heldId: "hld_1", capName: "computers.chrome.send", state: "held" },
    { id: "hld_gate2", taskId: "tsk_b2", heldId: "hld_other", capName: "computers.chrome.send", state: "held" },
    { id: "hld_gate3", taskId: "tsk_c3", heldId: "hld_2", capName: "mail.send", state: "held" },
  ];
  try {
    const h = harness({ principal: { kind: "person", id: DANA }, respond: { "gate.holds.list": () => ({ holds }) } });
    const mine = await tool["computers.chrome.held"]!(h.ctx, {});
    assert.deepEqual(mine.cards.map((c: { id: string; taskId?: string; holdId?: string }) => [c.id, c.taskId, c.holdId]), [["hld_1", "tsk_a1", "hld_gate1"], ["hld_2", undefined, undefined]], "only a Chrome send that names this card ties to it");
    assert.deepEqual(h.called.find((c) => c.cap === "gate.holds.list")!.input, { states: ["held"], limit: 200 });
    // an agent reading its own cards gets no decide ids
    const a = agentFor(DANA);
    a.respond["gate.holds.list"] = () => ({ holds });
    const theirs = await tool["computers.chrome.held"]!(a.ctx, {});
    assert.equal(theirs.cards.some((c: { taskId?: string }) => c.taskId !== undefined), false);
    assert.equal(calls.length, 2);
    // a Gate that cannot answer leaves the cards
    const down = harness({ principal: { kind: "person", id: DANA }, respond: { "gate.holds.list": () => { throw new Error("down"); } } });
    assert.equal((await tool["computers.chrome.held"]!(down.ctx, {})).cards.length, 2);
  } finally {
    bindPersonalChrome(null);
  }
});

test("when the person says no to the agent's ask to send, or it runs out, the card is dropped in their Chrome; a yes and any other hold touch nothing", async () => {
  const dropped: string[] = [];
  const asked: string[] = [];
  bindPersonalChrome({
    async available() {
      return true;
    },
    async call(a) {
      asked.push(a.agent.id);
      return { cards: a.agent.id === "agt_mira" ? [{ id: "hld_1" }] : [] };
    },
    held: async () => null,
    frame: () => null,
    plan: () => null,
    drop: (id: string) => void dropped.push(id),
    jobDone() {}, takeOver() {},
    watch() {},
    linkHold() {},
  });
  try {
    const hold = { id: "hld_gate1", heldId: "hld_1", capName: "computers.chrome.send", state: "denied", principal: { kind: "agent", id: "agt_mira" }, actingFor: DANA };
    const other = { ...hold, id: "hld_gate9", principal: { kind: "agent", id: "agt_other" } };
    const h = harness({ principal: { kind: "system", id: "gate" } as never, respond: { "gate.holds.get": (i) => ({ hold: i["holdId"] === "hld_gate1" ? hold : i["holdId"] === "hld_gate9" ? other : { id: i["holdId"], capName: "mail.send" } }) } });
    const run = consumers["computers.chrome_send_refused"].run;
    assert.deepEqual(await run(h.ctx, { name: "gate.denied", payload: { holdId: "hld_gate1", capName: "computers.chrome.send" } }), ["hld_1"]);
    assert.deepEqual(await run(h.ctx, { name: "gate.expired", payload: { holdId: "hld_gate1", capName: "computers.chrome.send_pay" } }), ["hld_1"]);
    assert.deepEqual(await run(h.ctx, { name: "gate.denied", payload: { holdId: "hld_x", capName: "mail.send" } }), [], "not a Chrome send");
    assert.deepEqual(await run(h.ctx, { name: "gate.denied", payload: { holdId: "hld_y", capName: "computers.chrome.send" } }), [], "a hold that names no card");
    assert.deepEqual(await run(h.ctx, { name: "gate.denied", payload: { holdId: "hld_gate9", capName: "computers.chrome.send" } }), [], "a hold of another agent does not drop this agent's card");
    assert.deepEqual(asked.slice(-1), ["agt_other"], "the card is looked for among the asking agent's own");
    assert.deepEqual(dropped, ["hld_1", "hld_1"]);
    assert.deepEqual(consumers["computers.chrome_send_refused"].on, ["gate.denied", "gate.expired"], "a yes is the approved call itself");
  } finally {
    bindPersonalChrome(null);
  }
});

test("when an agent asks to send what its person's Chrome holds, the card is sealed at that moment: only its own card, only a Chrome send", async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown>; agent: string; person?: string }> = [];
  const linked: unknown[][] = [];
  bindPersonalChrome({
    async available() {
      return true;
    },
    async call(a) {
      calls.push({ tool: a.tool, args: a.args, agent: a.agent.id, ...(a.person ? { person: a.person } : {}) });
      return { cards: a.agent.id === "agt_mira" && a.args["all"] === false ? [{ id: "hld_1" }] : [] };
    },
    held: async () => null,
    frame: () => null,
    plan: () => null,
    drop() {},
    jobDone() {}, takeOver() {},
    watch() {},
    linkHold: (...a: unknown[]) => void linked.push(a),
  });
  try {
    const hold = { id: "hld_gate1", heldId: "hld_1", capName: "computers.chrome.send", principal: { kind: "agent", id: "agt_mira" }, actingFor: DANA };
    const other = { ...hold, id: "hld_gate9", principal: { kind: "agent", id: "agt_other" } };
    const h = harness({ principal: { kind: "system", id: "gate" } as never, respond: { "gate.holds.get": (i) => ({ hold: i["holdId"] === "hld_gate9" ? other : hold }) } });
    const run = consumers["computers.chrome_send_sealed"].run;
    assert.deepEqual(await run(h.ctx, { name: "gate.requested", payload: { holdId: "hld_gate1", taskId: "tsk_1", capName: "computers.chrome.send" } }), ["hld_1"]);
    assert.deepEqual(linked, [[DANA, "hld_1", "tsk_1", "hld_gate1"]], "that person's extension is told which task and hold the card is decided with");
    assert.deepEqual(calls.at(-1), { tool: "chrome_held", args: { all: true, seal: "hld_1" }, agent: "agt_mira", person: DANA }, "sealed for that person's Chrome");
    const before = calls.length;
    assert.deepEqual(await run(h.ctx, { name: "gate.requested", payload: { holdId: "hld_gate9", capName: "computers.chrome.send" } }), [], "not the asking agent's own card");
    assert.deepEqual(await run(h.ctx, { name: "gate.requested", payload: { holdId: "hld_x", capName: "mail.send" } }), [], "not a Chrome send");
    assert.equal(calls.slice(before).some((c) => c.args["seal"] !== undefined), false, "nothing else was sealed");
    assert.deepEqual(consumers["computers.chrome_send_sealed"].on, ["gate.requested"]);
  } finally {
    bindPersonalChrome(null);
  }
});

test("a card that could not be sealed when the agent asked is said in the log, with the hold", async () => {
  bindPersonalChrome({
    async available() {
      return true;
    },
    async call() {
      throw new Error("Chrome did not answer");
    },
    held: async () => null,
    frame: () => null,
    plan: () => null,
    drop() {},
    jobDone() {}, takeOver() {},
    watch() {},
    linkHold() {},
  });
  try {
    const hold = { id: "hld_gate1", heldId: "hld_1", capName: "computers.chrome.send", principal: { kind: "agent", id: "agt_mira" }, actingFor: DANA };
    const h = harness({ principal: { kind: "system", id: "gate" } as never, respond: { "gate.holds.get": () => ({ hold }) } });
    const said: Array<{ msg: string; attrs: Record<string, unknown> }> = [];
    (h.ctx as { log: { warn(msg: string, attrs: Record<string, unknown>): void } }).log.warn = (msg, attrs) => void said.push({ msg, attrs });
    assert.deepEqual(await consumers["computers.chrome_send_sealed"].run(h.ctx, { name: "gate.requested", payload: { holdId: "hld_gate1", taskId: "tsk_1", capName: "computers.chrome.send" } }), []);
    assert.equal(said.length, 1);
    assert.equal(said[0]!.attrs["holdId"], "hld_gate1");
    assert.match(String(said[0]!.attrs["error"]), /did not answer/);
  } finally {
    bindPersonalChrome(null);
  }
});

test("the agent's Chrome tabs are due when its chat is closed, not when one answer finishes", async () => {
  const done: string[] = [];
  bindPersonalChrome({ available: async () => false, call: async () => ({}), held: async () => null, frame: () => null, plan: () => null, drop() {}, jobDone: (a: string) => void done.push(a), takeOver() {}, watch() {}, linkHold() {} });
  const run = consumers["computers.browser_turns"].run;
  const ctx = { ...harness().ctx, space: "spc_jobs", now: () => 1_000 } as never;
  const turn = (name: string, agentId: string, turnId: string, threadId: string) => run(ctx, { name, payload: { agentId, turnId, threadId } });
  const closed = (threadId: string) => run(ctx, { name: "thread.closed", payload: { threadId } });
  await turn("turn.started", "agt_mira", "trn_1", "thr_a");
  await turn("turn.completed", "agt_mira", "trn_1", "thr_a");
  assert.deepEqual(done, [], "an answer finished, the person may still come back to it");
  await turn("turn.started", "agt_mira", "trn_2", "thr_b");
  await turn("turn.completed", "agt_mira", "trn_2", "thr_b");
  await closed("thr_a");
  assert.deepEqual(done, [], "it still has an open chat");
  await closed("thr_b");
  assert.deepEqual(done, ["agt_mira"]);
  await turn("turn.started", "agt_scout", "trn_3", "thr_c");
  await closed("thr_c");
  assert.deepEqual(done, ["agt_mira"], "still mid-turn");
  await turn("turn.completed", "agt_scout", "trn_3", "thr_c");
  assert.deepEqual(done, ["agt_mira", "agt_scout"]);
});

test("a chat still open before a restart keeps the agent's Chrome tabs when another of its chats is closed", async () => {
  const done: string[] = [];
  bindPersonalChrome({ available: async () => false, call: async () => null, held: async () => null, frame: () => null, plan: () => null, drop() {}, jobDone: (a: string) => void done.push(a), takeOver() {}, watch() {}, linkHold() {} });
  try {
    const ctx = { ...harness().ctx, space: "spc_restart", now: () => 1_000 };
    // what a server that has since restarted left behind: a chat of this agent that is open and has been quiet ever since
    ensure(ctx.db);
    ctx.db.run("INSERT INTO computers_chrome_chats (agent_id, thread_id, closed) VALUES (?, ?, 0)", "agt_nia", "thr_waiting");
    const after = consumers["computers.browser_turns"].run;
    await after(ctx as never, { name: "turn.started", payload: { agentId: "agt_nia", turnId: "trn_b", threadId: "thr_b" } });
    await after(ctx as never, { name: "turn.completed", payload: { agentId: "agt_nia", turnId: "trn_b", threadId: "thr_b" } });
    await after(ctx as never, { name: "thread.closed", payload: { threadId: "thr_b" } });
    assert.deepEqual(done, [], "the first chat is still open");
    await after(ctx as never, { name: "thread.closed", payload: { threadId: "thr_waiting" } });
    assert.deepEqual(done, ["agt_nia"]);
  } finally {
    bindPersonalChrome(null);
  }
});
