// The card of an agent that stopped, pressed in a real browser on the computer and on the phone: its title opens the chat, and each button gives its own answer.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { maps } from "../phone/live.ts";
import { closeOwn, withHome } from "../phone/tests/phone-kit.ts";
import type { Ev } from "../phone/tests/phone-kit.ts";
import { asksOf } from "./live.ts";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const skip = (await haveBrowser()) ? false : "no Chromium on this machine";
after(async () => {
  await closeBrowser();
  await closeOwn();
});

const raw = {
  items: [{ task: { id: "t1", kind: "unblock", title: "Nova stopped before \"Send the invoices\" was finished.", createdBy: "svc_engine", createdAt: 1, actions: [{ key: "resolved", label: "Start again" }, { key: "cannot", label: "Leave it" }], workingNotes: { thread: "thr_7", "baton.stopped_at": "1" } } }],
  total: 1,
};

async function computer(press: string): Promise<{ answers: Array<{ a: string }>; panes: string[]; errors: string[] }> {
  const h = await open({ reads: { "shell.asks": asksOf(raw) } });
  try {
    await h.page.click(".sg-need");
    await h.page.click(`.sg-tray .dcard[data-id="t1"] ${press}`);
    await h.page.waitForTimeout(100);
    return {
      answers: (await h.page.evaluate(() => window.__shell.acts)).filter((x) => /approve|reject/.test(x.a)),
      panes: await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"] ?? "")),
      errors: h.errors,
    };
  } finally {
    await h.close();
  }
}

async function phone(press: string): Promise<{ acts: Array<{ name: string; input: unknown }>; ev: Ev[] }> {
  const p = await withHome(() => {}, { "phone.asks": await maps.get!["phone.asks"]!.out!(raw, {}) }, "ask");
  try {
    await p.click(press);
    await p.waitForTimeout(100);
    return { acts: await p.evaluate(() => window.__acts), ev: await p.evaluate(() => window.__ev) };
  } finally {
    await p.close();
  }
}

test("computer: the title of a stopped agent opens its chat and answers nothing", { skip }, async () => {
  const r = await computer(".x7-see");
  assert.ok(r.panes.some((k) => k.includes("thr_7")), "the chat is open: " + r.panes.join());
  assert.deepEqual(r.answers, []);
  assert.deepEqual(r.errors, []);
});

test("computer: Start again and Leave it each give their own answer", { skip }, async () => {
  const start = (await computer("[data-act=approve]")).answers;
  const leave = (await computer("[data-act=reject]")).answers;
  assert.deepEqual(start.map((x) => x.a), ["shell.approve"]);
  assert.deepEqual(leave.map((x) => x.a), ["shell.reject"]);
  assert.match(JSON.stringify(leave[0]), /"t1".*"cannot"/);
});

test("phone: the title opens the chat and answers nothing", { skip }, async () => {
  const r = await phone(".ak-see");
  assert.deepEqual(r.ev.flatMap((e) => (e.open ? [e.open] : [])), [{ kind: "chat", id: "thr_7" }]);
  assert.deepEqual(r.acts, []);
});

test("phone: Start again and Leave it each give their own answer at the first press", { skip }, async () => {
  const start = (await phone(".ak-go")).acts;
  const leave = (await phone(".ak-else")).acts;
  assert.deepEqual(start.map((x) => x.name), ["phone.approve"]);
  assert.deepEqual(leave.map((x) => x.name), ["phone.reject"]);
  assert.equal((leave[0]!.input as { id?: string }).id, "t1");
});
