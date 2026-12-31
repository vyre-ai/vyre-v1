// Adding a person from a chat's menu on the phone: what they will be able to read is chosen before they are added.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

test("add a person with everything said so far", async () => {
  const p = await withHome(() => {}, {
    "session.me": { id: "usr_me", name: "Me" },
    "session.principals": [{ id: "usr_me", name: "Me" }, { id: "usr_ana", name: "Ana" }],
    "chatmenu.chat": { threadId: "v3", title: "Price list", members: [{ kind: "person", id: "usr_me" }] },
  }, "thread", "calls:v3");
  await p.click('[data-a="chatmenu"]');
  await p.click('[data-a="cmact"][data-k="add"]');
  const rows = await p.locator('[data-a="cmwho"]').allInnerTexts();
  assert.deepEqual(rows.map((t) => t.replace(/\s+/g, " ").trim()), ["Ana, from now on Earlier messages stay private", "Ana, with everything so far Everything said here is shared"]);
  await p.click('[data-a="cmwho"][data-how="all"]');
  await p.waitForSelector('.hint[role="status"]');
  const sent = await p.evaluate(() => window.__acts.filter((a) => a.name.startsWith("chatmenu.")));
  assert.deepEqual(sent, [{ name: "chatmenu.add", input: { threadId: "v3", personId: "usr_ana", fromStart: true } }]);
  await p.close();
});
