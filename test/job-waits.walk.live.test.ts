// A job typed on Home that waits for its person says "Waits for you" under their words in the main chat, by itself, and goes back to the count once they answered or said yes. The job is done in a thread
// of its own, so without the line nobody in the main chat learns that it stands still. Real server, real browser, a stand-in for the AI; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel, waitFor } from "./support/live.ts";
import { join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const JOB = "Write the text for our spring card and tell Noah when you start";
const TWICE = "Message Noah that the card is ready";
const QUESTION = "Which colour should the card have?";

const sizes = {
  computer: { size: { width: 1440, height: 900 }, home: ".x7-field", send: "[data-act=send]" },
  phone: { size: { width: 390, height: 844 }, home: "[data-in=draft]", send: "[data-a=send]" },
};

for (const [name, s] of Object.entries(sizes)) {
  test(`${name}: the main chat says that a job waits for you, for a question and for a yes, and stops saying it once you gave it`, { timeout: 170_000 }, async (t) => {
    let noah = "";
    let sent = 0;
    let asked = false;
    const model = scriptedModel(async function* (input, run) {
      const said = input.trigger?.body ?? "";
      if (said === TWICE) {
        // one order sends one message: the second one asks first
        for (const body of ["The card is ready", "It looks good too"]) yield* run("message_person", { to: noah, body, idempotencyKey: `walk-${++sent}` });
        return yield { type: "text", text: "Noah knows." };
      }
      if (asked) return yield { type: "text", text: "Green it is." };
      const r = yield* run("message_person", { to: noah, body: "I start on the card", idempotencyKey: `walk-${++sent}` });
      if (!r.ok) return;
      asked = true;
      yield* run("ask_question", { threadId: input.threadId, prompt: QUESTION, mode: "single", options: [{ key: "a", label: "Green" }, { key: "b", label: "Blue" }], idempotencyKey: "walk-ask" });
    });
    await newOwner(t, { size: s.size, model }, async ({ page, origin, ask, shot }) => {
      const owner: Caller = async (cap, input = {}) => ({ status: 200, data: await ask(cap, { idempotencyKey: `walk-${cap}`, ...input }) });
      noah = (await join({ url: origin } as Daemon, owner, "Member", "noah", "Noah")).id;
      const seen = (words: string | RegExp) => page.getByText(words).filter({ visible: true });
      const waits = page.getByRole("button", { name: "Waits for you", exact: true }).filter({ visible: true });
      const count = page.getByRole("button", { name: /^\d+ repl(y|ies) from/ }).filter({ visible: true });
      const both = async (what: string): Promise<void> => {
        for (const colorScheme of ["dark", "light"] as const) {
          await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          await page.evaluate(async () => void (await new Promise((done) => requestAnimationFrame(done)), await Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished)))); // the colours have arrived
          await shot(`jobwaits-${name}-${what}-${colorScheme}`);
        }
      };

      // a question: the line comes by itself, opens the job, and is gone after the answer
      await page.goto(`${origin}/v2`);
      await page.locator(s.home).fill(JOB);
      await page.locator(s.send).filter({ visible: true }).first().click();
      await waits.waitFor();
      assert.equal(await waits.count(), 1);
      assert.equal(await count.count(), 0, "it stands in the place of the count");
      await both("1-question");
      await waits.click();
      await seen(QUESTION).first().waitFor();
      await both("2-opened");
      // the chat beside a job is narrow: its waiting card stays whole, close button and answers included
      const cut = await page.evaluate(() => Array.from(document.querySelectorAll(".rm-asks .askc")).filter((c) => c.getBoundingClientRect().right > c.closest(".rm-asks")!.getBoundingClientRect().right).length);
      assert.equal(cut, 0, "a waiting card runs off the side of its chat");
      await page.getByRole("button", { name: /Green/ }).filter({ visible: true }).first().click();
      await seen("Green it is.").first().waitFor();
      // on a computer the job stood open beside the main chat, which never left; on a phone it took the screen, and Back returns
      if (name === "phone") await page.goBack();
      else assert.equal(await seen(JOB).count() > 0, true, "the main chat is still there beside the job");
      await count.first().waitFor();
      assert.equal(await waits.count(), 0, "nothing waits any more");
      await both("3-answered");

      // an act that waits for a yes: comes and goes while the main chat stays open
      await page.goto(`${origin}/v2`);
      await page.locator(s.home).fill(TWICE);
      await page.locator(s.send).filter({ visible: true }).first().click();
      await waits.waitFor();
      await both("4-held");
      const { holds } = await ask<{ holds: { taskId: string }[] }>("gate.holds.list", { states: ["held"] });
      assert.equal(holds.length, 1);
      await ask("tasks.act", { taskId: holds[0]!.taskId, action: "approve", idempotencyKey: "walk-yes" });
      await waits.waitFor({ state: "detached" });
      await waitFor(async () => ((await count.count()) === 2 ? true : null));
      await both("5-allowed");
    });
  });
}
