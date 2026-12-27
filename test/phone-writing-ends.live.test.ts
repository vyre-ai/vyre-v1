// The phone, a real server and a real browser, with an AI that takes a few seconds: once the answer is there, nothing says it is still being written.
import test from "node:test";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

test("on the phone the writing line goes when the answer has arrived", { timeout: 110_000 }, async (t) => {
  const model = scriptedModel(async function* (input) {
    await new Promise((r) => setTimeout(r, input.trigger?.body === "start" ? 1_200 : 6_000));
    yield { type: "text", text: `Seen ${input.trigger?.body ?? ""}.` };
  });
  await newOwner(t, { size: { width: 390, height: 844 }, model }, async ({ page, origin }) => {
    await page.goto(`${origin}/v2`);
    const box = page.locator("[data-in=draft]").filter({ visible: true }).first();
    for (const word of ["start", "again"]) {
      await box.fill(word);
      await page.locator("[data-a=send]").filter({ visible: true }).first().click();
      await page.getByText(`Seen ${word}.`).filter({ visible: true }).first().waitFor();
      await page.locator(".ms.live").waitFor({ state: "detached", timeout: 10_000 });
    }
  });
});
