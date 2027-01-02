// Guard (rights): only somebody the server lets list devices sees other people's, and nobody is signed out without the second press.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { mapsTeamDevices } from "./team-devices.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 16, 9, 0);
const MINE = { id: "dev_me", person: "usr_me", who: "Me Myself", name: "Deskbox" };
const THEIRS = { id: "dev_2", person: "usr_2", who: "Omar", name: "Pocketphone", lastSeenAt: AT };

async function page(data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.whoami": { principal: { id: "usr_me" } }, ...data }, { view: "settings", start: ["still", "page=security"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  for (let n = 0; n < 4; n++) await flush();
  return { el, k };
}
const sent = (acts: { a: string; input: unknown }[]) => acts.filter((a) => a.a.startsWith("tdev.")).map((a) => [a.a, a.input]);

test("another person's device is signed out only on the second press, and your own is not listed here", async () => {
  const { el, k } = await page({ "tdev.list": [MINE, THEIRS] });
  assert.ok(words(el).includes("Pocketphone"), words(el));
  assert.ok(!words(el).includes("Deskbox"), words(el));
  press(el, "Sign this device out");
  await flush();
  assert.deepEqual(sent(k.acts), []);
  press(el, "tdev-remove");
  for (let n = 0; n < 4; n++) await flush();
  assert.deepEqual(sent(k.acts), [["tdev.remove", { deviceId: "dev_2" }]]);
});

test("one sign-in can be ended, after asking", async () => {
  const { el, k } = await page({ "tdev.list": [THEIRS], "tdev.device": { sessions: [{ id: "ses_9", kind: "device", startedAt: AT, lastSeenAt: AT }] } });
  press(el, "Show sign-ins");
  await flush(); await flush();
  press(el, "End this sign-in");
  await flush();
  assert.deepEqual(sent(k.acts), []);
  press(el, "tdev-endsession");
  for (let n = 0; n < 4; n++) await flush();
  assert.deepEqual(sent(k.acts), [["tdev.end", { sessionId: "ses_9" }]]);
});

test("a person the server refuses sees nothing of it", async () => {
  const { el } = await page({});
  assert.ok(!el.innerHTML.includes("tdev-"), words(el));
});

test("every page of devices is read, removed ones are left out, and each has its person's name", async () => {
  const call = async (cap: string, _i: unknown) => (cap === "devices.list" ? { devices: [{ id: "c", person: "usr_2", name: "C" }] } : { principals: [{ id: "usr_2", name: "Omar" }] });
  const out = (await mapsTeamDevices.get!["tdev.list"]!.out!({ devices: [{ id: "a", person: "usr_2", name: "A" }, { id: "b", person: "usr_2", name: "B", revokedAt: AT }], next: "p2" }, {}, {}, call)) as { id: string; who: string }[];
  assert.deepEqual(out.map((d) => [d.id, d.who]), [["a", "Omar"], ["c", "Omar"]]);
});
