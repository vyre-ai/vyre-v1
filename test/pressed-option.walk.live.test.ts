// An option an agent offers, pressed on the 2.0 page: the words go out as the person's message and the agent answers them, but they are the agent's words, so what they would set going still waits for a yes.
// The same request typed by the person goes through with no card, which shows that it was the press and nothing else that held it. Real server, real browser, a stand-in for the AI; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel, waitFor } from "./support/live.ts";
import { join } from "./support/people.ts";
import { WAITING_LINE } from "../ui/src/v2/send-why.ts";
import type { Caller } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const FENCE = "```";
const OFFER = "Message Noah that the figures are ready";
const TYPED = "Message Noah that the lights are on";
const LATE = "Message Noah that the line is back";
const HELLO = "How do the figures look?";
const AGAIN = "And what else?";
const HALF = "half a thought";
const RULED = "Counted over two years.";

const sizes = {
  computer: { size: { width: 1440, height: 900 }, home: ".x7-field", chat: "#rm-field", send: "[data-act=send]" },
  phone: { size: { width: 390, height: 844 }, home: "[data-in=draft]", chat: "[data-in=draft]", send: "[data-a=send]" },
};

for (const [name, s] of Object.entries(sizes)) {
  test(`${name}: a pressed option is answered but still waits for a yes, and the same request typed goes through`, { timeout: 170_000 }, async (t) => {
    let noah = "";
    let sent = 0;
    const model = scriptedModel(async function* (input, run) {
      const said = input.trigger?.body ?? "";
      if (said === HELLO) yield { type: "text", text: `${RULED}\n\n${FENCE}choices\n${OFFER}\nCount one year instead\n${FENCE}` };
      else if (said === AGAIN) yield { type: "text", text: `Two ways are left.\n\n${FENCE}choices\n${LATE}\nLeave it\n${FENCE}` };
      else if (said === OFFER || said === TYPED || said.includes(LATE)) {
        const r = yield* run("message_person", { to: noah, body: said === OFFER ? "The figures are ready" : said === TYPED ? "The lights are on" : "The line is back", idempotencyKey: `walk-${++sent}` });
        yield { type: "text", text: r.ok ? "Noah has it." : "Noah did not get it." };
      }
    });
    await newOwner(t, { size: s.size, model }, async ({ page, origin, ask, shot }) => {
      const owner: Caller = async (cap, input = {}) => ({ status: 200, data: await ask(cap, { idempotencyKey: `walk-${cap}`, ...input }) });
      const them = await join({ url: origin } as Daemon, owner, "Member", "noah", "Noah");
      noah = them.id;
      const noahHas = async (words: string): Promise<boolean> => {
        const get = async (cap: string, input: unknown): Promise<string> =>
          (await fetch(`${origin}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${them.token}` }, body: JSON.stringify(input) })).text();
        const { threads } = (JSON.parse(await get("threads.list", { kind: ["chat"], limit: 50 })) as { data: { threads: { threadId: string }[] } }).data;
        return (await Promise.all(threads.map((x) => get("chat.messages.list", { threadId: x.threadId })))).some((x) => x.includes(words));
      };
      const waiting = async (): Promise<number> => ((await ask<{ holds: unknown[] }>("gate.holds.list", { states: ["held"] })).holds ?? []).length;
      const option = page.getByRole("button", { name: OFFER, exact: true }).filter({ visible: true });
      const box = page.locator(s.chat).filter({ visible: true });
      const write = async (words: string): Promise<void> => {
        await box.fill(words);
        await box.press("Enter");
        await waitFor(async () => ((await box.inputValue()) === "" ? true : null)); // sent words leave the box, so they cannot go out twice
      };

      // typed by the person: it goes out, no card
      await page.goto(`${origin}/v2`);
      await page.locator(s.home).fill(TYPED);
      await page.locator(s.send).filter({ visible: true }).first().click();
      await page.getByText("Noah has it.").filter({ visible: true }).first().waitFor();
      assert.ok(await noahHas("The lights are on"));
      assert.equal(await waiting(), 0, "no card for what the person asked themselves");

      // offered by the agent and pressed: the half-written words stay in the box, the press is sent, the options go, and the act waits
      await write(HELLO);
      await option.waitFor();
      await shot(`${name}-1-offered`);
      await box.fill(HALF);
      await option.click();
      await waitFor(async () => ((await waiting()) === 1 ? true : null));
      assert.equal(await box.inputValue(), HALF, "what was half-written is still there");
      assert.equal(await option.count(), 0, "a pressed option can not be pressed again");
      assert.equal(await noahHas("The figures are ready"), false, "Noah hears nothing before the yes");
      await page.getByRole("button", { name: /^(Allow|Yes|Send|Approve)/ }).filter({ visible: true }).first().waitFor();
      await shot(`${name}-2-waits`);

      // pressed while the line is down: they are still the agent's words when they go out later. The computer puts them back beside the half-written ones; the phone keeps the message and sends it by itself
      const late = page.getByRole("button", { name: LATE, exact: true }).filter({ visible: true });
      await write(AGAIN);
      await late.waitFor();
      await box.fill(HALF);
      await page.context().setOffline(true);
      await late.click();
      if (name === "phone") await page.getByText(WAITING_LINE).filter({ visible: true }).first().waitFor();
      else await waitFor(async () => ((await box.inputValue()).includes(LATE) ? true : null));
      assert.ok((await box.inputValue()).includes(HALF), "the half-written words are still there");
      await page.context().setOffline(false);
      if (name !== "phone") await box.press("Enter");
      await waitFor(async () => ((await waiting()) === 2 ? true : null));
      assert.equal(await noahHas("The line is back"), false, "Noah hears nothing before the yes");
      await shot(`${name}-3-line-back`);
    });
  });
}
