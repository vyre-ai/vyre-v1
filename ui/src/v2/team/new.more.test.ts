// New agent, the rest: its face, its model, the phone's box, and an agent made from a chat. Split from new.test.ts, which ran past a file's time.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

after(closeBrowser);
const DEV = "A developer to support the dev team";

const boot = async (): Promise<Opened> => {
  const s = await openSurface("team", { view: "", id: "new", size: { width: 1280, height: 900 } });
  await s.waitFor(".nw0 h1");
  return s;
};
/** Make the named action fail once with a plain sentence. */
const failOnce = (s: Opened, name: string, sentence: string): Promise<void> =>
  s.page.evaluate<void>(`(() => {
    const p = window.__v2.provider, real = p.act.bind(p);
    let failed = false;
    window.__keys = [];
    p.act = async (a, i) => {
      if (a === "team.create") window.__keys.push(i.key);
      if (a === ${JSON.stringify(name)} && !failed) { failed = true; throw Object.assign(new Error("x"), { sentence: ${JSON.stringify(sentence)} }); }
      return real(a, i);
    };
  })()`);
const creates = async (s: Opened) => (await s.calls()).filter((c) => c.name === "team.create").map((c) => c.input as Record<string, unknown>);
type Win = { __v2: { provider: { calls(): { name: string }[] } } };
const made1 = (s: Opened): Promise<unknown> => s.page.waitForFunction(() => (window as unknown as Win).__v2.provider.calls().some((c) => c.name === "team.create"));
const shown = (s: Opened, sel: string): Promise<boolean> => s.page.evaluate<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length > 0; })()`);
const toName = async (s: Opened): Promise<void> => {
  await s.click(`[data-t="${DEV}"]`);
  await s.waitFor(".nm2");
};

test("the page shows every colour, and the picked one is the face that is made", async () => {
  const s = await boot();
  await toName(s);
  assert.equal(await s.count(".pks.co button"), 12);
  assert.equal(await s.count('.pks.co button[aria-pressed="true"]'), 1);
  await s.fill(".nm2", "Ada");
  await s.click('.pks.co button[data-v="berry"]');
  assert.equal(await s.page.locator(".pks.co button[aria-pressed=\"true\"]").getAttribute("aria-label"), "Berry");
  assert.equal(await s.page.locator(".v2 .nm2").inputValue(), "Ada");
  await s.click('[data-a="add"]');
  await s.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { name: string }[] } } }).__v2.provider.calls().some((c) => c.name === "team.create"));
  const [made] = await creates(s);
  assert.match(String(made!["face"]), /^f\.[a-z]+\.berry\.[a-z]+$/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the face that was shown is the face that is made, also when no colour was picked", async () => {
  const s = await boot();
  await toName(s);
  const worn = await s.page.locator(".pks.co button[aria-pressed=\"true\"]").getAttribute("data-v");
  await s.fill(".nm2", "Bartholomew");
  await s.press(".nm2", "Enter");
  await s.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { name: string }[] } } }).__v2.provider.calls().some((c) => c.name === "team.create"));
  assert.match(String((await creates(s))[0]!["face"]), new RegExp(`^f\\.[a-z]+\\.${worn}\\.[a-z]+$`));
  await s.close();
});

test("on a phone there is a box to describe them in, and on a computer the bar is the only one", async () => {
  const wide = await boot();
  assert.equal(await shown(wide, ".nw0 .need"), false);
  await wide.close();
  const s = await openSurface("team", { view: "", id: "new", size: { width: 390, height: 844 } });
  await s.waitFor(".nw0 h1");
  assert.equal(await shown(s, ".nw0 .need"), true);
  await s.page.evaluate(`(() => { const e = document.querySelector(".nw0 .need"); e.value = "a developer for the dev team"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
  await s.waitFor(".nm2");
  assert.ok((await s.calls()).some((c) => c.name === "team.draft" && JSON.stringify(c.input).includes("a developer for the dev team")));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on a computer the cursor goes to the one box; a phone has its own and is left alone", async () => {
  const wide = await boot();
  assert.deepEqual((await wide.events()).map((e) => e.action?.type).filter((t) => t === "type-here"), ["type-here"]);
  await wide.close();
  const phone = await openSurface("team", { view: "", id: "new", size: { width: 390, height: 844 } });
  await phone.waitFor(".need");
  assert.deepEqual((await phone.events()).filter((e) => e.action?.type === "type-here"), []);
  await phone.close();
});

test("a job line that says what the agent does is not used as what to call it", async () => {
  const s = await boot();
  await s.page.evaluate<void>(`(() => {
    const p = window.__v2.provider;
    p.act = async () => ({ role: "Looks after flats", drafted: true, similar: [] });
  })()`);
  assert.equal(await s.say("Look after my flats"), true);
  await s.waitFor(".nm2");
  // the name is its own word and the job line follows it: the job is never what the agent is called
  assert.equal(await s.text("h1 .who"), "Rent helper");
  assert.equal(await s.text('[data-a="add"]'), "Add Rent helper");
  await s.close();
});

test("Back keeps the sentence: it is in the box again, also the shell's one box on a computer", async () => {
  const s = await boot();
  await toName(s);
  await s.click('[data-a="again"]');
  await s.waitFor(".nw0 h1");
  assert.equal(await s.page.locator(".v2 .need").inputValue(), DEV);
  const back = (await s.events()).flatMap((e) => ((e as { action?: { type: string; text?: string } }).action?.type === "unsent" ? [(e as { action: { text: string } }).action.text] : []));
  assert.deepEqual(back, [DEV]);
  await s.close();
});

test("beside a chat, where the one box is hidden, a computer can describe them on the page", async () => {
  const s = await boot();
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  assert.equal(await shown(s, ".nw0 .need"), true);
  await s.page.evaluate(`(() => { const e = document.querySelector(".nw0 .need"); e.value = "a developer for the dev team"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
  await s.waitFor(".nm2");
  assert.ok((await s.calls()).some((c) => c.name === "team.draft" && JSON.stringify(c.input).includes("a developer for the dev team")));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the box on the page goes again when the chat beside it is closed", async () => {
  const s = await boot();
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); window.__v2.surface.update({ ownBox: false }); 0");
  assert.equal(await shown(s, ".nw0 .need"), false);
  await s.close();
});

test("a name written in the description is the one offered", async () => {
  const s = await boot();
  await s.page.evaluate("(() => { const e = document.querySelector('.nw0 .need'); e.value = 'a developer named Rio'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()");
  await s.waitFor(".nm2");
  assert.equal(await s.page.locator(".v2 .nm2").inputValue(), "Rio");
  assert.equal(await s.text('[data-a="add"]'), "Add Rio");
  await s.close();
});

test("its model can be picked while it is made, and the usual one sends none", async () => {
  const s = await boot();
  await toName(s);
  assert.equal(await s.text('.w[data-k="model"]'), "the usual model");
  await s.click('.w[data-k="model"]');
  await s.waitFor('.mn [data-v="claude-opus-5-5"]');
  await s.click('.mn [data-v="claude-opus-5-5"]');
  assert.match(await s.text('.w[data-k="model"]'), /Opus/);
  await s.click('[data-a="add"]');
  await made1(s);
  assert.equal((await creates(s))[0]!["model"], "claude-opus-5-5");
  await s.close();
});

const fromChat = async (chat: string, wait = ".tk"): Promise<Opened> => {
  const s = await openSurface("team", { view: `chat:${chat}`, id: "new", size: { width: 1280, height: 900 } });
  await s.waitFor(wait);
  return s;
};

test("made from a chat: what it takes over is shown to read and correct, and is what the agent is made with", async () => {
  const s = await fromChat("t1");
  assert.deepEqual((await s.calls()).filter((c) => c.name === "team.draft_from").map((c) => c.input), [{ threadId: "t1" }]);
  assert.equal(await s.count(".nw0, [data-a=\"again\"]"), 0);
  assert.equal(await s.page.locator(".v2 .nm3").inputValue(), "Looks after the shop");
  assert.match(await s.page.locator(".v2 .tk").inputValue(), /## How it is built\nTwo containers/);
  await s.fill(".tk", "## Rules\nNever deploy on a Friday.\n\n## Deploy\nmake ship");
  await s.fill(".nm2", "Ada");
  await s.click('[data-a="add"]');
  await made1(s);
  const [made] = await creates(s);
  assert.equal(made!["instructions"], "## Rules\nNever deploy on a Friday.\n\n## Deploy\nmake ship");
  assert.equal(made!["role"], "Looks after the shop");
  assert.equal(made!["onlyMe"], true);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("made from a chat and then shared: the page says others will see what it took over", async () => {
  const s = await fromChat("t1");
  await s.click('.w[data-k="share"]');
  await s.click('.mn [data-v="all"]');
  assert.match(await s.text(".set .ds"), /They will see what it took over from that chat/);
  assert.doesNotMatch(await s.text(".set .ds"), /stay private/);
  await s.fill(".nm2", "Ada");
  await s.click('[data-a="add"]');
  await made1(s);
  assert.equal((await creates(s))[0]!["onlyMe"], undefined);
  await s.close();
});

test("made from a chat no AI could read: the person writes it, and it needs a job before it is added", async () => {
  const s = await fromChat("unread");
  assert.equal(await s.page.locator(".v2 .tk").inputValue(), "");
  assert.match(await s.text(".pg"), /No AI could read that chat, so write it here/);
  await s.fill(".nm2", "Ada");
  await s.click('[data-a="add"]');
  assert.match(await s.text(".err"), /Say what it does\./);
  assert.equal((await creates(s)).length, 0);
  await s.fill(".nm3", "Looks after the shop");
  await s.click('[data-a="add"]');
  await made1(s);
  assert.equal((await creates(s))[0]!["instructions"], undefined);
  await s.close();
});

test("made from a chat that cannot be read: it says why and offers to try again", async () => {
  const s = await fromChat("gone", '[data-a="retry"]');
  assert.match(await s.text(".err"), /That chat is not here any more\./);
  await s.click('[data-a="retry"]');
  await s.waitFor('[data-a="retry"]');
  assert.equal((await s.calls()).filter((c) => c.name === "team.draft_from").length, 2);
  await s.close();
});

test("made from a chat and then shared: the page says others will see what it took over", async () => {
  const s = await fromChat("t1");
  await s.click('.w[data-k="share"]');
  await s.click('.mn [data-v="all"]');
  assert.match(await s.text(".set .ds"), /They will see what it took over from that chat/);
  assert.doesNotMatch(await s.text(".set .ds"), /stay private/);
  await s.fill(".nm2", "Ada");
  await s.click('[data-a="add"]');
  await made1(s);
  assert.equal((await creates(s))[0]!["onlyMe"], undefined);
  await s.close();
});
