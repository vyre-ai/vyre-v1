// Voice on AI accounts: whether Talk has a key, and one hidden field that gives it one. ElevenLabs is a stub here: nothing leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { DataError } from "../provider/types.ts";

const KEY = "el-SECRET0123456789abcdefghij";
const OPEN = "ElevenLabs keyTalk is off. Add a key to talk by voice.";

async function open(g: { source?: string; admin?: boolean; team?: boolean; refuse?: string } = {}) {
  const el = fakeEl();
  const server = { source: g.source ?? "none" };
  const status = () => ({ provider: "elevenlabs", source: server.source, spaceOn: server.source === "space", mayManage: g.admin === true, on: server.source !== "none" });
  const k = fakeCtx({ "sys.load": makeSysLoad(), "session.space": { kind: g.team ? "team" : "person" }, "sys.talk": status }, { view: "ai", start: ["still"] });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    if (g.refuse) throw new DataError(g.refuse);
    server.source = a === "sys.talk-key-everyone" ? "space" : "own";
    return undefined as never;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, acts: () => k.acts.filter((a) => a.a.startsWith("sys.talk")) };
}

test("with no key, the key goes once to the Vault call and Talk reads as on", async () => {
  const { el, acts } = await open();
  assert.ok(words(el).includes("Talk is off"), words(el));
  press(el, OPEN);
  assert.match(el.innerHTML, /type="password" data-in="voicekey"/);
  type(el, "voicekey", KEY);
  assert.ok(!el.innerHTML.includes("SECRET"), "the key is not in the page");
  press(el, "Turn on Talk");
  await flush();
  assert.deepEqual(acts().map((a) => a.a), ["sys.talk-key"]);
  assert.equal((acts()[0]!.input as { key: string }).key, KEY);
  assert.ok(words(el).includes("Talk is on for you."), words(el));
  assert.ok(!el.innerHTML.includes("SECRET"));
});

test("a press with nothing pasted says so and calls nothing", async () => {
  const { el, acts } = await open();
  press(el, OPEN);
  press(el, "Turn on Talk");
  assert.ok(words(el).includes("Paste the key first."));
  assert.equal(acts().length, 0);
});

test("an admin of a company says who the key is for before it is saved", async () => {
  const { el, acts } = await open({ team: true, admin: true });
  press(el, OPEN);
  type(el, "voicekey", KEY);
  press(el, "Turn on Talk");
  assert.ok(words(el).includes("Choose who this key is for first."));
  assert.equal(acts().length, 0);
  press(el, "Everyone in the company");
  press(el, "Turn on Talk");
  await flush();
  assert.deepEqual(acts().map((a) => a.a), ["sys.talk-key-everyone"]);
  assert.ok(words(el).includes("Talk is on for everyone here."), words(el));
});

test("somebody who is not an admin is never asked about the company", async () => {
  const { el, acts } = await open({ team: true });
  press(el, OPEN);
  assert.ok(!words(el).includes("Everyone in the company"));
  type(el, "voicekey", KEY);
  press(el, "Turn on Talk");
  await flush();
  assert.deepEqual(acts().map((a) => a.a), ["sys.talk-key"]);
});

test("a refused key is said in the server's words and the field stays open", async () => {
  const said = "ElevenLabs did not accept that key. Check it and try again.";
  const { el } = await open({ refuse: said });
  press(el, OPEN);
  type(el, "voicekey", KEY);
  press(el, "Turn on Talk");
  await flush();
  assert.ok(words(el).includes(said), words(el));
  assert.match(el.innerHTML, /data-in="voicekey"/);
  assert.ok(!el.innerHTML.includes("SECRET"));
});

test("a key the field no longer shows is not saved", async () => {
  const { el, acts } = await open();
  press(el, OPEN);
  type(el, "voicekey", KEY);
  el.querySelector = () => ({ value: "", focus() {} }); // another press redrew the page: the field is empty
  press(el, "Turn on Talk");
  await flush();
  assert.equal(acts().length, 0);
  assert.ok(words(el).includes("Paste the key first."), words(el));
});
