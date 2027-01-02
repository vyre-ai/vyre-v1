// Allow for good, the whole path, as a person does it: an agent wants to send, the card\x27s "..." offers "Always allow", the next send goes with no card and says so under it, "Ask me again" takes it back,
// and the send after that asks. Real server, real browser, a stand-in for the AI and the mail service; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel, waitFor } from "./support/live.ts";
import { mailService } from "./support/send-kit.ts";
import { setDefaultDns } from "../modules/mail/handlers/extra/dns.ts";

const DOMAIN = "acme.test";
const sizes = {
  computer: { size: { width: 1440, height: 900 }, chat: "#rm-field", send: "[data-act=send]" },
  phone: { size: { width: 390, height: 844 }, chat: "[data-in=draft]", send: "[data-a=send]" },
};

for (const [name, s] of Object.entries(sizes)) {
  test(`${name}: Always allow on the card, the next send does not ask, and Ask me again makes it ask`, { timeout: 240_000 }, async (t) => {
    let box = "";
    let n = 0;
    const model = scriptedModel(async function* (input, run) {
      const said = /Send Dana: (.*)/.exec(input.trigger?.body ?? "")?.[1];
      if (!said) return yield { type: "text", text: "All right." };
      const r = yield* run("mail_send", { mailboxId: box, to: [{ address: "dana@fox.test" }], subject: "Update", text: said, idempotencyKey: `walk-mail-${++n}` });
      yield { type: "text", text: r.ok ? `Done: ${said}` : `Not sent: ${said}` };
    });
    await newOwner(t, { size: s.size, model, outside: mailService, http: mailService }, async ({ page, origin, ask, shot }) => {
      const miss = (): never => {
        throw Object.assign(new Error("no data"), { code: "ENODATA" });
      };
      const zone: Record<string, string[]> = { [DOMAIN]: ["v=spf1 include:amazonses.com ~all"], [`resend._domainkey.${DOMAIN}`]: ["p=fake"], [`_dmarc.${DOMAIN}`]: ["v=DMARC1; p=none"] };
      setDefaultDns({ txt: (x) => Promise.resolve(zone[x.toLowerCase()] ?? miss()), cname: () => Promise.resolve(miss()), mx: () => Promise.resolve(miss()) });
      const key = (what: string): Record<string, unknown> => ({ idempotencyKey: `walk-${what}` });
      const domain = await ask<{ id?: string; domainId?: string; domain?: { id?: string } }>("mail.domain.add", { name: DOMAIN, provider: "resend", ...key("domain") });
      await ask("mail.domain.check", { domainId: domain.domain?.id ?? domain.domainId ?? domain.id, ...key("check") });
      const agent = (await ask<{ agent: { agentId: string } }>("agents.create", { name: "Drafter", role: "You send short updates.", ...key("agent") })).agent.agentId;
      box = (await ask<{ mailbox: { id: string } }>("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space", ...key("box") })).mailbox.id;
      const chat = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [agent], ...key("chat") })).thread.threadId;
      await ask("threads.set_mode", { threadId: chat, mode: "auto", ...key("mode") });

      const sent = async (): Promise<number> => (await ask<{ messages: { direction: string }[] }>("mail.message.list", { mailboxId: box })).messages.filter((m) => m.direction === "out").length;
      const seen = (words: string | RegExp) => page.getByText(words).filter({ visible: true });
      const card = page.locator("[data-askcard], .rm-asks .askc").filter({ visible: true });
      const both = async (what: string): Promise<void> => {
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          await page.evaluate(async () => void (await new Promise((done) => requestAnimationFrame(done)), await Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished))));
          await shot(`always-${name}-${what}-${colorScheme}`);
        }
      };
      const say = async (words: string): Promise<void> => {
        await page.locator(s.chat).filter({ visible: true }).first().fill(words);
        await page.locator(s.send).filter({ visible: true }).first().click();
      };

      await page.goto(`${origin}/v2/c/${chat}`);
      await say("Send Dana: first.");
      await card.first().waitFor();
      await both("1-card");
      const read = page.getByRole("button", { name: "Read to the end" }).filter({ visible: true });
      // a short email is read whole: Send stands there without a scroll, on a phone too
      await card.first().getByRole("button", { name: "Send", exact: true }).filter({ visible: true }).first().waitFor();
      assert.equal(await read.count(), 0, "a short email asks for no scroll");
      await page.locator(".askmore summary").filter({ visible: true }).first().click();
      const always = page.getByRole("button", { name: /^Always allow Drafter to/ }).filter({ visible: true });
      await always.waitFor();
      await both("2-more");
      await always.click();
      await seen(/Allowed: Email/).first().waitFor();
      await waitFor(async () => ((await sent()) === 1 ? true : null));
      const rules = async (): Promise<unknown[]> => (await ask<{ rules: unknown[] }>("gate.allow.list", {})).rules;
      await waitFor(async () => ((await rules()).length === 1 ? true : null));

      await say("Send Dana: second.");
      await seen("Done: second.").first().waitFor();
      assert.equal(await sent(), 2, "the second went by itself");
      assert.equal(await card.count(), 0, "and asked nothing");
      const again = page.getByRole("button", { name: /Ask me again/ }).filter({ visible: true });
      await again.first().waitFor();
      await both("3-went");

      await page.goto(`${origin}/v2/settings/permissions`);
      await seen("What agents ask first").first().click();
      await seen("Always allowed").first().waitFor();
      await seen(/Drafter/).first().waitFor();
      // the rules sit under the list of what waits: bring them into the picture
      // the page redraws while its parts load, so the line can be replaced under the scroll: try again on the new one
      await waitFor(() => seen(/Drafter can /).first().scrollIntoViewIfNeeded({ timeout: 2_000 }).then(() => true, () => null));
      await both("4-settings");

      await page.goto(`${origin}/v2/c/${chat}`);
      await again.first().click();
      await waitFor(async () => ((await rules()).length === 0 ? true : null));
      await page.waitForTimeout(800);
      await both("5-asked-again");
      await say("Send Dana: third.");
      await card.first().waitFor();
      assert.equal(await sent(), 2, "the third waits");
      await both("6-third-asks");
    });
  });
}
