// New agent and Bring your own agent, as a person meets them, on the Team sample set in a real browser.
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
const opened = async (s: Opened) => (await s.events()).flatMap((e) => (e.open ? [e.open as { kind: string; id?: string; title?: string }] : []));
const focused = (s: Opened): Promise<string> => s.page.evaluate<string>("document.activeElement.className");
const toName = async (s: Opened): Promise<void> => {
  await s.click(`[data-t="${DEV}"]`);
  await s.waitFor(".nm2");
};

test("the first screen asks who is joining and offers examples", async () => {
  const s = await boot();
  assert.match(await s.text(".nw0 h1"), /Who is joining\?\s+Describe them like a new hire\./);
  assert.equal(await s.count(".hnd button"), 4);
  assert.match(await s.text(".nw0 .qt"), /Already have one in Claude Code or Codex\?\s+Bring it here/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a short name is offered for the job, selected, and a description never becomes the name", async () => {
  const s = await boot();
  await toName(s);
  assert.equal(await s.page.locator(".v2 .nm2").inputValue(), "Developer");
  assert.equal(await s.page.evaluate<string>("document.querySelector('.v2 .nm2').value.slice(document.querySelector('.v2 .nm2').selectionStart, document.querySelector('.v2 .nm2').selectionEnd)"), "Developer");
  await s.fill(".nm2", "");
  assert.equal(await s.text('[data-a="add"]'), "Add");
  await s.click('[data-a="add"]');
  assert.match(await s.text(".err"), /Give it a name\./);
  assert.equal(await s.text('[data-a="add"]'), "Add");
  assert.equal(await focused(s), "nm2");
  assert.equal((await creates(s)).length, 0);
  await s.close();
});

test("an example leads to one page, and Enter on the name adds the agent and opens its chat", async () => {
  const s = await boot();
  await toName(s);
  assert.equal(await s.count('[data-a="add"], .set, .pks'), 3);
  assert.match(await s.text(".set"), /Team\s+Dev[\s\S]*Shared with\s+Everyone here/);
  await s.page.evaluate<void>("window.__field = document.querySelector('.v2 .nm2')");
  const face = await s.page.evaluate<string>("document.querySelector('.v2 .big').innerHTML");
  assert.equal(await s.page.locator(".v2 h1").innerText(), "Developer.", "the job is not said twice when it is the offered name");
  await s.fill(".nm2", "ada");
  assert.equal(await s.text('[data-a="add"]'), "Add ada".replace("ada", "Ada"));
  assert.match(await s.text("h1"), /^Ada, Developer\.$/);
  assert.equal(await s.page.evaluate<string>("document.querySelector('.v2 .big').innerHTML"), face, "the face stays while the name is typed");
  assert.equal(await s.page.evaluate<boolean>("window.__field === document.querySelector('.v2 .nm2')"), true, "the field being typed in is not redrawn");
  await s.press(".nm2", "Enter");
  await made1(s);
  const [made] = await creates(s);
  assert.equal(made!["name"], "Ada");
  assert.equal(made!["role"], "Developer");
  assert.equal(made!["team"], "Dev");
  assert.equal(typeof made!["key"], "string");
  await s.waitFor(".on .tabs");
  assert.deepEqual((await s.calls()).filter((c) => c.name === "team.hello").map((c) => c.input), [{ id: "new1" }]);
  assert.deepEqual(await opened(s), [{ kind: "chat", id: "t_main_new1", title: "Ada" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("when the hello fails the agent's page opens, and it is not added again", async () => {
  const s = await boot();
  await toName(s);
  await failOnce(s, "team.hello", "No answer just now.");
  await s.click('[data-a="add"]');
  await s.waitFor(".on .tabs");
  assert.equal(await s.text(".nmp"), "Developer");
  assert.equal((await creates(s)).length, 1);
  assert.deepEqual(await opened(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("Back goes to the sentence", async () => {
  const s = await boot();
  await toName(s);
  await s.click('[data-a="again"]');
  await s.waitFor(".nw0 h1");
  assert.equal(await s.count(".nm2"), 0);
  await s.close();
});

test("on a narrow window the page fits and Add is in sight", async () => {
  const s = await openSurface("team", { view: "", id: "new", size: { width: 420, height: 740 } });
  await s.waitFor(".nw0 h1");
  await s.say("Someone to look after the books");
  await s.waitFor(".nm2");
  assert.ok((await s.page.evaluate<number>("document.documentElement.scrollWidth")) <= 420);
  assert.ok((await s.page.evaluate<number>("document.querySelector('[data-a=add]').getBoundingClientRect().bottom")) <= 420);
  await s.click('[data-k="share"]');
  assert.ok((await s.page.evaluate<number>("document.querySelector('.v2 .mn').getBoundingClientRect().right")) <= 420);
  await s.close();
});

test("the composer describes on the first step and names on the next", async () => {
  const s = await boot();
  assert.equal(await s.say("Someone to look after the books"), true);
  await s.waitFor(".nm2");
  assert.equal(await s.say("call it ada."), true);
  assert.equal(await s.page.locator(".v2 .nm2").inputValue(), "Ada");
  await s.close();
});

test("a name that is taken or too long is refused in words", async () => {
  const s = await boot();
  await toName(s);
  await s.fill(".nm2", "mira");
  await s.press(".nm2", "Enter");
  assert.equal(await s.text('[role="alert"]'), "There is already a Mira here. Pick another name.");
  await s.say("Abcdefghijklmnop");
  assert.equal(await s.text('[role="alert"]'), "A name can have 14 letters.");
  assert.equal((await creates(s)).length, 0);
  await s.close();
});

test("team and sharing can be changed, and the choice is what is sent", async () => {
  const s = await boot();
  await toName(s);
  await s.click('[data-k="share"]');
  await s.click('.mn [data-v="me"]');
  await s.click('[data-k="team"]');
  await s.click('.mn [data-v="Sales"]');
  await s.click('[data-a="add"]');
  const [made] = await creates(s);
  assert.equal(made!["team"], "Sales");
  assert.equal(made!["onlyMe"], true);
  await s.close();
});

test("a failed add says why, keeps what was typed, and tries again with the same key", async () => {
  const s = await boot();
  await toName(s);
  await s.fill(".nm2", "Ada");
  await failOnce(s, "team.create", "The Space cannot be reached.");
  await s.click('[data-a="add"]');
  await s.waitFor('[role="alert"]');
  assert.equal(await s.text('[role="alert"]'), "The Space cannot be reached.");
  assert.equal(await s.page.locator(".v2 .nm2").inputValue(), "Ada");
  assert.equal(await s.text('[data-a="add"]'), "Try again");
  await s.click('[data-a="add"]');
  await s.page.waitForFunction(() => (window as unknown as { __keys: string[] }).__keys.length === 2);
  const keys = await s.page.evaluate<string[]>("window.__keys");
  assert.equal(keys[0], keys[1]);
  await s.close();
});

const shown = (s: Opened, sel: string): Promise<boolean> => s.page.evaluate<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length > 0; })()`);

test("a failed first step shows what was asked, why it failed and Try again, with no second box beside the bar", async () => {
  const s = await boot();
  await failOnce(s, "team.draft", "No answer just now.");
  await s.say("Someone to look after the books");
  await s.waitFor('[data-a="retry"]');
  assert.equal(await s.text('[role="alert"]'), "No answer just now.");
  assert.equal(await s.text(".nw0 .qte"), "Someone to look after the books");
  assert.equal(await shown(s, ".nw0 .need"), false);
  await s.click('[data-a="retry"]');
  await s.waitFor(".nm2");
  const drafts = (await s.calls()).filter((c) => c.name === "team.draft");
  assert.deepEqual(drafts.at(-1)!.input, { sentence: "Someone to look after the books" });
  await s.close();
});

test("a Space too old for this says so in plain words", async () => {
  const s = await boot();
  await s.page.evaluate<void>(`(() => { window.__v2.provider.act = async () => { throw Object.assign(new Error("x"), { code: "validation.unknown_capability", sentence: "There is no such endpoint." }); }; })()`);
  await s.say("A booker");
  await s.waitFor('[data-a="retry"]');
  assert.equal(await s.text('[role="alert"]'), "Your Space runs an older Vyre that cannot do this yet. Update the Space, then try again.");
  await s.close();
});

test("on a phone a failed sentence stays in the box, and there is a button to send it", async () => {
  const s = await openSurface("team", { view: "", id: "new", size: { width: 390, height: 844 } });
  await s.waitFor(".nw0 h1");
  assert.equal(await shown(s, ".nw0 .nf button"), true);
  await failOnce(s, "team.draft", "No answer just now.");
  await s.fill(".need", "A booker");
  await s.click(".nw0 .nf button");
  await s.waitFor('[data-a="retry"]');
  assert.equal(await s.page.locator(".v2 .need").inputValue(), "A booker");
  assert.equal(await shown(s, ".nw0 .qte"), false);
  await s.fill(".need", "A bookkeeper");
  await s.click('[data-a="retry"]');
  await s.waitFor(".nm2");
  assert.deepEqual((await s.calls()).filter((c) => c.name === "team.draft").at(-1)!.input, { sentence: "A bookkeeper" });
  await s.close();
});

test("what a person or a model wrote is only ever text", async () => {
  const s = await boot();
  await s.say("<img src=x onerror=alert(1)>");
  await s.waitFor(".nm2");
  assert.equal(await s.count("img"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("bringing your own shows the real line, copies it, and says when it has joined", async () => {
  const s = await boot();
  await s.click('[data-a="conn"]');
  await s.waitFor(".code code");
  assert.equal(await s.text(".ask h1"), "Bring your own agent");
  const line = await s.text(".code code");
  assert.match(line, /^claude mcp add --transport http vyre https:/);
  await s.page.evaluate<void>(`Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } })`);
  await s.click(".code");
  await s.page.waitForFunction(() => document.querySelector(".v2 .code span")?.textContent === "Copied");
  assert.equal(await s.page.evaluate<string>("window.__copied"), line);
  assert.equal(await s.text(".qt"), "Waiting for it to say hello");
  await s.page.evaluate<void>(`(() => {
    const p = window.__v2.provider, real = p.get.bind(p);
    p.get = async (q, i) => {
      const a = await real(q, i);
      return q === "team.list" ? { members: [...a.members, { id: "o9", name: "Terminal helper", role: "Runs outside Vyre", face: "f.o9", status: "awake", outside: true, assistant: false }] } : a;
    };
  })()`);
  await s.advance(5000);
  await s.waitFor('[data-a="done"]');
  assert.equal(await s.text(".ask h1"), "Terminal helper is here");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("an app asking to join shows on the screen where the person waits, with its code and the way to answer", async () => {
  const s = await boot();
  await s.click('[data-a="conn"]');
  await s.waitFor(".code code");
  assert.equal(await s.count(".wait"), 0);
  await s.page.evaluate<void>(`(() => {
    const p = window.__v2.provider, real = p.get.bind(p);
    p.get = async (q, i) => (q === "team.waiting" ? { asking: true } : real(q, i));
  })()`);
  await s.advance(5000);
  await s.waitFor(".wait");
  assert.match(await s.text(".wait p"), /An app wants to join\. Type the number it shows you\./);
  assert.equal(await s.page.locator(".v2 .wait a").getAttribute("href"), "/oauth/allow");
  await s.page.evaluate<void>(`(() => {
    const p = window.__v2.provider, real = p.get.bind(p);
    p.get = async (q, i) => (q === "team.waiting" ? { asking: false } : real(q, i));
  })()`);
  await s.advance(5000);
  await s.page.locator(".v2 .wait").waitFor({ state: "detached" });
  assert.deepEqual(s.errors(), []);
  await s.close();
});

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
