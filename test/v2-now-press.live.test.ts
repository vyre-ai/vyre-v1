// "Now" under a waiting message in the real app, pressed with the mouse: two agents write in one chat, the message waits for one of them, and only that one is cut. The other writes to its end.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import { cli, connectSubscription } from "./support/cli-world.ts";

// see chat.queued.journeys: the process ends after the walk with the exit code of its result
let passed = false;
let ran = false;
after(() => {
  if (ran) setTimeout(() => process.exit(passed ? 0 : 1), 1_500);
});

test("Now, pressed in the app, cuts the agent the message waits for and lets the other one finish", { timeout: 110_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") return t.skip(env);
  ran = true;
  const s = await bootScreens({ kind: "personal", engineCli: cli }, env);
  try {
    const { owner } = s.world;
    await connectSubscription(s.world);
    const make = async (name: string): Promise<string> =>
      (await owner.ok("agents.create", { name, role: "You answer briefly.", idempotencyKey: `np-${name}` })).agent.agentId as string;
    const [spark, nova] = [await make("Spark"), await make("Nova")];
    await owner.ok("agents.set_chief", { agentId: spark, idempotencyKey: "np-chief" }); // a person without a Chief of Staff is shown the welcome, not the chat
    const threadId = (await owner.ok("chat.start", { kind: "chat", agentIds: [spark, nova], idempotencyKey: "np-chat" })).thread.threadId as string;
    await owner.ok("threads.set_mode", { threadId, mode: "auto", idempotencyKey: "np-auto" });
    const ask = (key: string, body: string, id: string): Promise<unknown> =>
      owner.ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id }], idempotencyKey: key });

    const me = await seat(s, owner, "Owner");
    await me.page.goto(`${s.web.origin}/v2/c/${threadId}`);
    await ask("np-1", "slow 45 600", spark);
    await ask("np-2", "slow 90 600", nova);
    await me.page.waitForFunction(() => (document.body.innerText.match(/word2\b/g) ?? []).length >= 2, null, { timeout: 30_000 });
    // typed in this window: only the window that sent a message offers Now under it
    await me.page.locator("#rm-field").click();
    await me.page.keyboard.type("@Nova hello there");
    await me.page.keyboard.press("Enter");
    const now = me.page.locator("[data-act=queued-now]");
    await now.waitFor({ timeout: 10_000 });
    const seen = (re: RegExp): Promise<boolean> => me.page.evaluate((r) => new RegExp(r).test(document.body.innerText), re.source);
    assert.equal(await seen(/word45\b/), false, "Spark still writes when Now is pressed");
    await now.click();
    await now.waitFor({ state: "detached", timeout: 15_000 });
    await me.page.waitForFunction(() => /word45\b/.test(document.body.innerText), null, { timeout: 60_000 });
    // nobody works any more: every Stop is gone from the screen, and what was written is kept
    await me.page.waitForFunction(() => document.querySelector("[data-act=stop]") === null, null, { timeout: 30_000 });
    const said = (await owner.ok("chat.messages.list", { threadId })).messages as Array<{ body: string; author: { id: string } }>;
    const by = (id: string): string[] => said.filter((m) => m.author.id === id).map((m) => m.body);
    assert.ok(by(spark).some((b) => /word45\b/.test(b)), `Spark wrote to its end: ${JSON.stringify(said.map((m) => [m.author.id, m.body.slice(-60)]))}`);
    assert.equal(by(nova).some((b) => /word90\b/.test(b)), false, "Nova was cut");
    assert.equal(by(nova).filter((b) => b.includes("hello there")).length, 1, `Nova answered the message once: ${JSON.stringify(by(nova))}`);
    await me.page.screenshot({ path: "/tmp/now-press.png" });
    assert.deepEqual(me.errors, []);
    passed = true;
  } catch (e) {
    await s.debug("/tmp/now-press");
    throw e;
  } finally {
    await s.close();
  }
});
