// The door with the Space's own ways in: it offers what the Space has and nothing else.
// @reads /ui/src/v2/start/parts-door.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeStartLoad } from "./sample.ts";

async function door(options: Record<string, unknown>, act: (a: string, i?: unknown) => Promise<unknown> = async () => undefined, start: string[] = []) {
  const el = fakeEl();
  const k = fakeCtx({ "start.load": makeStartLoad(), "start.options": { name: "Walk Law", ...options } }, { view: "door", start });
  k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return act(a, i); } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}
const acted = (acts: { a: string; input: unknown }[], a: string) => acts.filter((x) => x.a === a).map((x) => x.input);

test("a Space that only allows its own sign-in shows its button and no password", async () => {
  const { el, acts } = await door({ password: false, sso: ["Okta"], recover: true });
  assert.ok(!el.innerHTML.includes('type="password"'));
  assert.ok(!words(el).includes("password"));
  press(el, "Sign in with Okta");
  await flush();
  assert.deepEqual(acted(acts, "start.sso"), [{ title: "Okta" }]);
});

test("a password-only Space shows the fields at once, with forgot password and no empty step behind it", async () => {
  const { el, acts } = await door({ password: true, sso: [], recover: true });
  assert.ok(el.innerHTML.includes('data-k="duser"') && el.innerHTML.includes('data-k="dpw"'));
  assert.ok(!el.innerHTML.includes('data-a="dback"'));
  press(el, "Forgot password");
  await flush();
  assert.equal(acted(acts, "start.recover").length, 1);
});

test("with a list of Spaces to go back to, the password page goes back to it", async () => {
  const { el, acts } = await door({ password: true, sso: [], back: true });
  press(el, "dlist");
  await flush();
  assert.equal(acted(acts, "start.back").length, 1);
});

test("after a wrong code, the next code is sent with the same name and password", async () => {
  let n = 0;
  const { el, acts } = await door({ password: true, sso: [] }, async (a) => {
    if (a !== "start.sign-in") return undefined;
    n++;
    if (n === 1) return { second: true };
    if (n === 2) throw new Error("That code is not right.");
    return { ok: true };
  });
  type(el, "duser", "walker");
  type(el, "dpw", "pw-123456");
  press(el, "dsubmit");
  await flush();
  type(el, "dcode", "111111");
  press(el, "dcodego");
  await flush();
  assert.ok(words(el).includes("That code is not right."));
  type(el, "dcode", "222222");
  press(el, "dcodego");
  await flush();
  assert.deepEqual(acted(acts, "start.sign-in").at(-1), { via: "password", username: "walker", password: "pw-123456", code: "222222" });
});

test("a Space nobody owns yet still goes back to the list of Spaces", async () => {
  const { el, acts } = await door({ password: true, sso: [], unclaimed: true, back: true });
  assert.ok(words(el).includes("Nobody owns"));
  press(el, "dlist");
  await flush();
  assert.equal(acted(acts, "start.back").length, 1);
});

test("a password-only Space has no back arrow after a refused password", async () => {
  const { el } = await door({ password: true, sso: [] }, async () => { throw new Error("That username or password is not right."); }, ["password"]);
  type(el, "duser", "walker");
  type(el, "dpw", "wrong-one-12345");
  press(el, "dsubmit");
  await flush();
  assert.ok(words(el).includes("That username or password is not right."));
  assert.ok(!el.innerHTML.includes(String.raw`data-a="dback"`));
});

test("Back from a refused password does not take the error along to the choices", async () => {
  const line = "That username or password is not right.";
  const { el } = await door({ password: true, sso: ["Google"] }, async () => { throw new Error(line); });
  press(el, "dpw");
  type(el, "duser", "walker");
  type(el, "dpw", "wrong-one-12345");
  press(el, "dsubmit");
  await flush();
  assert.ok(words(el).includes(line));
  press(el, "dback");
  assert.ok(words(el).includes("Sign in with Google"));
  assert.ok(!words(el).includes(line));
});
