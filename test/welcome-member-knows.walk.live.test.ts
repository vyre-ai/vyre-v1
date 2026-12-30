// Somebody who is already a member and has no agent: after the face and the AI they are asked what they do, and somebody whose Memory already says it sees that instead of the question.
// Real server and browser; the AI provider that checks the key is the shared stand-in. Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST).
import assert from "node:assert/strict";
import test from "node:test";
import { joinMember, MEMBER_PASSWORD, ok } from "./support/crm-journey-kit.ts";
import { open, picture, step, toKey } from "./support/welcome-walk.ts";
import type { Page } from "./support/welcome-walk.ts";

const KEY = "sk-ant-api03-walkFIXTUREvalue0123456789abcdefghijklmnop"; // secret-scan: fake
const KNOWN = "I run the front desk of a dental clinic";
const TOLD = "I plan weddings";

/** Signs in, makes the agent and wakes it with a key. */
async function wake(page: Page, at: string, username: string, agent: string): Promise<void> {
  await page.goto(at);
  const inputs = page.locator("input:visible");
  await inputs.nth(1).waitFor();
  await inputs.nth(0).fill(username);
  await inputs.nth(1).fill(MEMBER_PASSWORD);
  await page.keyboard.press("Enter");
  await step(page, "face");
  await page.fill(".lay.on .nm", agent);
  await page.click(".lay.on .go");
  await step(page, "ai").catch(async (e) => {
    await picture(page, `member-stuck-${username}`);
    throw new Error(`${username} stayed at: ${await page.innerText("body")}`, { cause: e });
  });
  await page.click(".floor .lay.on [data-si=provider][data-k=more]");
  await page.click(".floor .lay.on [data-si=provider][data-k=key]");
  await page.fill(".lay.on input[data-k=key]", KEY);
  await page.press(".lay.on input[data-k=key]", "Enter");
}

test("a member with no agent is asked what they do, or shown what their Memory says", { timeout: 115_000 }, async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.on);
  await toKey(w.page);
  await w.page.click(`.lay.on [data-a="kept"]`);
  await step(w.page, "face");
  const at = new URL("/v2", w.page.url()).href;
  const space = { d: w.space, kind: "team" } as never;
  const lines = async (token: string): Promise<string[]> =>
    ((await ok(space, "memory.profile.get", {}, token)) as { private: { text: string }[] }).private.map((f) => f.text);

  const mina = await joinMember(space, "mina", "Mina Ode");
  const page = await w.other();
  await wake(page, at, "mina", "Pip");
  await page.waitForSelector(".lay.on input[data-k=told]", { timeout: 60_000 });
  assert.match(await page.innerText("body"), /What do you do\?/);
  await picture(page, "member-asked");
  await page.fill(".lay.on input[data-k=told]", TOLD);
  await page.click(".lay.on [data-a=send]");
  await step(page, "knows");
  await page.getByText("You plan weddings").waitFor();
  assert.match(await page.innerText("body"), /Got it\./);
  await picture(page, "member-told");
  await page.click(".lay.on [data-a=yes]");
  await page.waitForSelector(".v2-welcome", { state: "detached", timeout: 60_000 });
  assert.deepEqual(await lines(mina.token), [`${TOLD}.`], "kept as a sentence, in their own words");

  const omar = await joinMember(space, "omar", "Omar Reed");
  await ok(space, "memory.profile.add", { text: KNOWN, to: "private" }, omar.token);
  const second = await w.other();
  await second.emulateMedia({ colorScheme: "dark" });
  await wake(second, at, "omar", "Juno");
  await step(second, "knows");
  await second.getByText(KNOWN).waitFor();
  assert.match(await second.innerText("body"), /Here is what I know about you\./);
  assert.equal(await second.locator("input[data-k=told]").count(), 0, "nobody is asked what their Memory already says");
  await picture(second, "member-known-dark");
  await second.click(".lay.on [data-a=yes]");
  await second.waitForSelector(".v2-welcome", { state: "detached", timeout: 60_000 });
  assert.deepEqual(await lines(omar.token), [KNOWN], "what was there stays, once");
  assert.deepEqual(w.broke, []);
});
