// A removed member's username is free again, also when the member was removed by an older build (#933, Larkin 1 Dec 2026: "The username ivan is taken in Larkin Law Firm", after the account was removed). A real
// server-role daemon: Aina joins and is removed (the consumer frees "aina"), then the daemon is stopped, her account row is put back as an older build left it (a removed person under the name she had), and
// the start frees it from access's own list of removed people, so the next invite can take the name.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("freename", { keepDir: true });
});
after(async () => {
  await h?.stop();
  if (h?.dir) fs.rmSync(h.dir, { recursive: true, force: true });
});

const spaceDb = (): string => {
  const walk = (d: string): string[] =>
    fs
      .readdirSync(d, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  return walk(h.dir).find((f) => /(modules|space)\.db$/.test(f) && hasAccounts(f))!;
};
const hasAccounts = (f: string): boolean => {
  const db = new DatabaseSync(f, { readOnly: true });
  try {
    return db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'identity_accounts'").get() !== undefined;
  } catch {
    return false;
  } finally {
    db.close();
  }
};
const free = async (username: string): Promise<boolean> =>
  ((await h.owner.call("identity.username_available", { username })) as { available: boolean }).available;

test(
  "a person removed before the update has their username freed at the start, and a new invite can take it",
  { timeout: 240_000 },
  async () => {
    const aina: Person = h.person("Aina", "aina", "aina@firm.test", "aina horse battery staple 9");
    await join(h, aina, await invite(h, aina.email), { device: "web" });
    assert.equal(await free("aina"), false, "taken while she is a member");
    await h.owner.call("members.remove", { personId: aina.personId, plan: [], reason: "left the firm" });
    await h.d.hooks?.pump?.();
    assert.equal(await free("aina"), true, "a removal made by this build frees the name at once");
    // an older build's state: the account of a removed person, still under the name she had
    let path = "";
    await h.restart(() => {
      path = spaceDb();
      const db = new DatabaseSync(path);
      try {
        db.prepare("UPDATE identity_accounts SET username = 'aina' WHERE person_id = ?").run(aina.personId);
      } finally {
        db.close();
      }
    });
    // the start runs the sweep (immediately, then hourly)
    let ok = false;
    for (let i = 0; i < 120 && !ok; i++) {
      await h.d.hooks?.pump?.();
      ok = await free("aina");
      if (!ok) await new Promise((r) => setTimeout(r, 500));
    }
    assert.equal(ok, true, "the name is free after the start");
    const again = h.person("Aina again", "aina", "aina2@firm.test", "aina horse battery staple 8");
    await join(h, again, await invite(h, again.email), { device: "web" });
    assert.notEqual(again.personId, aina.personId, "a new person took the name");
  },
);
