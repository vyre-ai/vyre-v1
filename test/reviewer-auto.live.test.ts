// The reviewer a person switched on starts by itself when a plan waits, on a booted daemon. Its own file: together with reviewer-call.live.test.ts it ran past the 120 s cap of one file.
import test from "node:test";
import assert from "node:assert/strict";
import { join, connectClaude } from "./member-key-kit.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";
import { boot, call, connect, hostLog, makeAgent, post, scriptedModel, seededDir, waitFor } from "./support/live.ts";

test("switched on by the person\x27s words, a reviewer starts by itself when a plan waits, once per plan, until switched off", async () => {
  const turns: TurnInput[] = [];
  let planned = "";
  const model = scriptedModel(async function* (input, run) {
    turns.push(input);
    const body = input.trigger?.body ?? "";
    if (body.startsWith("PLAN")) {
      yield* run("tool_search", { query: "plan_propose" });
      planned = JSON.stringify(yield* run("plan_propose", { threadId: input.threadId, title: body, steps: [{ text: "write to Ann" }], idempotencyKey: body }));
    }
    yield { type: "text", text: "done" };
  });
  const d = await boot(seededDir(), model);
  const checks = (): number => turns.filter((t) => t.trigger?.body.includes("You are called to check")).length;
  const settle = async (until: () => boolean): Promise<void> => {
    await waitFor(
      async () => {
        await d.hooks?.pump?.();
        return until() ? true : null;
      },
      40_000,
      () => hostLog(d) + planned,
    );
  };
  try {
    await connect(d);
    const lead = await makeAgent(d, "Drafter", "You draft.");
    const started = await call(d, "chat.start", { kind: "chat", agentIds: [lead], idempotencyKey: "ra-start" });
    const threadId = started.data.thread.threadId as string;
    const notes = async (): Promise<string> => {
      const read = await call(d, "chat.messages.list", { threadId });
      return (read.data.messages as Array<{ kind: string; body: string }>).filter((m) => m.kind === "system").map((m) => m.body).join("\\n");
    };
    await post(d, threadId, lead, "have a reviewer check plans and anything going out", "ra-on");
    assert.match(await notes(), /now checks each plan/);
    assert.equal(checks(), 0, "switching it on starts nobody");
    await post(d, threadId, lead, "PLAN one", "ra-one");
    await settle(() => checks() === 1);
    assert.match(turns.find((t) => t.trigger?.body.includes("You are called to check"))?.trigger?.body ?? "", /waiting for the person\x27s yes right now/);
    // the plan still waits: another answer starts no second reviewer
    await post(d, threadId, lead, "thanks", "ra-thanks");
    for (let i = 0; i < 20; i++) await d.hooks?.pump?.();
    assert.equal(checks(), 1);
    await post(d, threadId, lead, "stop the reviewer", "ra-off");
    assert.match(await notes(), /no longer starts by itself/);
    await post(d, threadId, lead, "PLAN two", "ra-two");
    for (let i = 0; i < 20; i++) await d.hooks?.pump?.();
    assert.equal(checks(), 1, "switched off");
  } finally {
    await d.stop();
  }
});

test("a waiting plan the automatic reviewer finds wrong is sent back by itself in a channel, twice, and then it is the person\x27s", async () => {
  const turns: TurnInput[] = [];
  let verdict = "Ann is the wrong person.\nSend it back.";
  let plans = 0;
  const model = scriptedModel(async function* (input, run) {
    turns.push(input);
    const body = input.trigger?.body ?? "";
    if (body.includes("You are called to check")) {
      yield { type: "text", text: verdict };
      return;
    }
    if (body.startsWith("@Drafter PLAN") || body.includes("sent this plan back")) {
      yield* run("tool_search", { query: "plan_propose" });
      const n = ++plans;
      yield* run("plan_propose", { threadId: input.threadId, title: `plan ${n}`, steps: [{ text: "write to Ann" }], idempotencyKey: `plan-${n}` });
    }
    yield { type: "text", text: "done" };
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const lead = await makeAgent(d, "Drafter", "You draft.");
    const made = await call(d, "channels.create", { name: "sendback", visibility: "invite", memberIds: [], agentIds: [lead], idempotencyKey: "sb-start" });
    const threadId = made.data.channel.mainThreadId as string;
    // each ask in a channel is answered in its own reply thread: the cards and the lines are there
    const replyOf = (said: string): string => turns.find((t) => t.trigger?.body === said)!.threadId;
    const cards = async (said: string): Promise<string[]> => {
      const read = await call(d, "chat.messages.list", { threadId: replyOf(said), limit: 100 });
      return (read.data.messages as Array<{ blocks?: Array<{ type: string; state?: string; data?: { state?: string } }> }>).flatMap((m) => (m.blocks ?? []).filter((b) => b.type === "plan").map((b) => b.data?.state ?? b.state ?? ""));
    };
    const checks = (): number => turns.filter((t) => t.trigger?.body.includes("You are called to check")).length;
    const pumpUntil = async (until: () => Promise<boolean>): Promise<void> => {
      await waitFor(
        async () => {
          await d.hooks?.pump?.();
          return (await until()) ? true : null;
        },
        60_000,
        () => hostLog(d),
      );
    };
    // a channel answers in reply threads, so post() would wait here for ever
    const say = async (body: string, key: string): Promise<void> => {
      const r = await call(d, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }], idempotencyKey: key });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    };
    await say("have a reviewer check plans and anything going out", "sb-on");
    await pumpUntil(async () => turns.length >= 1);
    for (let i = 0; i < 30; i++) await d.hooks?.pump?.();
    await say("@Drafter PLAN one", "sb-one");
    await pumpUntil(async () => checks() === 3);
    for (let i = 0; i < 30; i++) await d.hooks?.pump?.();
    assert.deepEqual(await cards("@Drafter PLAN one"), ["rejected", "rejected", "proposed"], hostLog(d));
    assert.equal(plans, 3, "sent back twice, the third stays for the person");
    const lines = ((await call(d, "chat.messages.list", { threadId: replyOf("@Drafter PLAN one"), limit: 100 })).data.messages as Array<{ body?: string }>).map((m) => m.body ?? "");
    assert.equal(lines.filter((b) => b.startsWith("The reviewer sent this back")).length, 2, "the chat says so each time");
    assert.equal(lines.filter((b) => b.startsWith("The reviewer still finds a problem")).length, 1, "and says when it is the person\x27s");
    // a verdict that does not say it changes nothing
    verdict = "All fine.";
    await say("@Drafter PLAN two", "sb-two");
    await pumpUntil(async () => checks() === 4);
    for (let i = 0; i < 30; i++) await d.hooks?.pump?.();
    assert.deepEqual(await cards("@Drafter PLAN two"), ["proposed"]);
  } finally {
    await d.stop();
  }
});

for (const shape of ["chat", "channel"] as const)
  test(`in a shared ${shape} the automatic reviewer runs for the person who switched it on, and never bills the other one`, async () => {
    const turns: TurnInput[] = [];
    const model = scriptedModel(async function* (input, run) {
      turns.push(input);
      const body = input.trigger?.body ?? "";
      if (body.includes("PLAN") && !body.includes("You are called to check")) {
        yield* run("tool_search", { query: "plan_propose" });
        yield* run("plan_propose", { threadId: input.threadId, title: body, steps: [{ text: "write to Ann" }], idempotencyKey: body.slice(-20) });
      }
      yield { type: "text", text: "done" };
    });
    const d = await boot(seededDir(), model);
    const settle = async (n = 60): Promise<void> => {
      for (let i = 0; i < n; i++) {
        await d.hooks?.pump?.();
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const checks = (): number => turns.filter((t) => t.trigger?.body.includes("You are called to check")).length;
    try {
      await connect(d);
      const lead = await makeAgent(d, "Drafter", "You draft.");
      const omar = await join(d, "omar");
      await connectClaude(d, omar.token, "omar-claude", { spaceUse: false });
      const made =
        shape === "channel"
          ? await call(d, "channels.create", { name: "launch", visibility: "invite", memberIds: [omar.personId], agentIds: [lead], idempotencyKey: "sh-make" })
          : await call(d, "chat.start", { kind: "chat", agentIds: [lead], personId: omar.personId, idempotencyKey: "sh-make" });
      const threadId = (made.data.channel?.mainThreadId ?? made.data.thread?.threadId) as string;
      const say = async (token: string, body: string, key: string): Promise<void> => {
        const r = await fetch(`${d.url}/v1/chat/post`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ threadId, body, mentions: [{ kind: "agent", id: lead }], idempotencyKey: key }),
        });
        assert.equal(r.status, 200);
      };
      const picked = await makeAgent(d, "Checker", "You check facts.");
      const set = await call(d, "settings.set", { key: "chat.reviewer_agent", value: picked });
      assert.equal(set.status, 200, JSON.stringify(set.data));
      await say(d.token, "have a reviewer check plans and anything going out", "sh-on");
      await settle(30);
      await say(omar.token, "@Drafter PLAN from omar", "sh-omar");
      await settle();
      assert.equal(checks(), 0, "the other person did not switch it on and is not billed");
      await say(d.token, "@Drafter looks interesting, thanks", "sh-under");
      await settle(40);
      assert.equal(checks(), 0, "their card still waits: the switcher\x27s next line does not pay for it");
      await say(omar.token, "stop the reviewer", "sh-stop");
      await say(omar.token, "have a reviewer check plans and anything going out", "sh-take");
      await settle(30);
      const taken = await fetch(`${d.url}/v1/engine/reviewer/set`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${omar.token}` },
        body: JSON.stringify({ threadId, reviewer: null }),
      });
      assert.equal(taken.status, 403, "only the person who switched it on stops it");
      const read = await call(d, "chat.messages.list", { threadId });
      assert.match(JSON.stringify(read.data), /switched the reviewer on here\. Only they can stop it or change it\./);
      await say(d.token, "@Drafter PLAN from the owner", "sh-owner");
      await waitFor(
        async () => {
          await d.hooks?.pump?.();
          return checks() === 1 ? true : null;
        },
        40_000,
        () => hostLog(d),
      );
      const review = turns.find((t) => t.trigger?.body.includes("You are called to check"))!;
      assert.doesNotMatch(JSON.stringify((review as { agent?: unknown }).agent), new RegExp(picked), "the owner\x27s own agent does not review where another can read");
      // a channel answers in a reply thread, so the line is read where the reviewed turn ran
      const asked = turns.find((t) => t.trigger?.body.includes("PLAN from the owner"))!.threadId;
      assert.match(JSON.stringify((await call(d, "chat.messages.list", { threadId: asked })).data), /Other people can read this chat/);
    } finally {
      await d.stop();
    }
  });
