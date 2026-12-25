// Pasting a key on AI accounts: a press that adds nothing says why, and a refused key stays in the field with the server's words.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { DataError } from "../provider/types.ts";

const KEY = "sk-test-SECRET0123456789abcdefghij";

async function open(refuse?: Error) {
  const el = fakeEl();
  const k = fakeCtx(
    { "sys.load": makeSysLoad(), "session.space": { kind: "person" } },
    { view: "ai", start: ["still"] },
  );
  // the door says no, as the server does for a wrong key
  if (refuse)
    k.ctx.data.act = async () => {
      throw refuse;
    };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "Paste a key");
  return { el, acts: k.acts };
}

test("Add with nothing pasted, or with something that is no key, says why", async () => {
  const { el, acts } = await open();
  press(el, "Add");
  assert.ok(words(el).includes("Paste a key first."));
  type(el, "key", "hello");
  press(el, "Add");
  assert.ok(words(el).includes("Vyre does not know this one yet."));
  assert.deepEqual(
    acts.filter((a) => a.a.startsWith("sys.key-add")),
    [],
  );
});

test("a refused key is said in the server's words and the field stays open", async () => {
  const said = "OpenAI did not accept that key. Check it and try again.";
  const { el } = await open(new DataError(said));
  type(el, "key", KEY);
  press(el, "Add");
  await flush();
  assert.ok(words(el).includes(said), words(el));
  assert.match(el.innerHTML, /data-in="key"/);
  assert.ok(!el.innerHTML.includes("SECRET"));
});
