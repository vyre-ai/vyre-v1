// Where a chat runs, from its options on the phone: shown only when there is a choice, and moved with one press.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

const base = {
  "session.me": { id: "usr_me", name: "Me" },
  "session.principals": [{ id: "usr_me", name: "Me" }],
  "chatmenu.chat": { threadId: "v3", title: "Price list", members: [{ kind: "person", id: "usr_me" }] },
  "room.space": { name: "Harbor Co" },
};
const server = { target: "server", serverId: "srv1", name: "Server", online: true };
const studio = { target: "device", deviceId: "d1", name: "Studio", online: true };
const air = { target: "device", deviceId: "d2", name: "Air", online: false };
const text = (t: string): string => t.replace(/\s+/g, " ").trim();

test("move this chat to my computer", async () => {
  const places = { private: true, pinned: false, effective: server, automatic: server, options: [server, studio, air] };
  const p = await withHome(() => {}, { ...base, "room.places": places }, "thread", "calls:v3");
  await p.click('[data-a="chatmenu"]');
  await p.click('[data-a="cmruns"]');
  const rows = (await p.locator('[data-a="cmrun"]').allInnerTexts()).map(text);
  assert.equal(rows.length, 4);
  assert.match(rows[2]!, /^Studio Your computer$/);
  assert.equal(await p.locator('[data-a="cmrun"]').nth(3).isDisabled(), true, "a computer that is off cannot be picked");
  await p.click('[data-a="cmrun"][data-i="2"]');
  const sent = await p.evaluate(() => window.__acts.filter((a) => a.name === "room.place.set"));
  assert.deepEqual(sent, [{ name: "room.place.set", input: { thread: "v3", target: "device", device: "d1" } }]);
  await p.close();
});

test("no line for a chat with other people, or with nowhere else to go", async () => {
  for (const places of [{ private: false, pinned: false, effective: server, options: [server, studio] }, { private: true, pinned: false, effective: server, options: [server] }]) {
    const p = await withHome(() => {}, { ...base, "room.places": places }, "thread", "calls:v3");
    await p.click('[data-a="chatmenu"]');
    await p.waitForSelector('[data-a="cmlink"]');
    assert.equal(await p.locator('[data-a="cmruns"]').count(), 0);
    await p.close();
  }
});
