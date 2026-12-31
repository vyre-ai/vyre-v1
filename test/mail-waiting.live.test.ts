// On a running Vyre: a mail that waits (Send later, or for the morning) meets a mail service that is busy when its time comes. It waits and goes later, once. When it can not go, the person who sent it is told.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { mailService, ok, world, type J } from "./support/send-kit.ts";

const HOUR = 3_600_000;

/** `trouble` says what the mail service does on each request, counted from 1. */
async function waited(t: TestContext, trouble: (asked: number) => "busy" | "lost" | "fine"): Promise<{ took: number; asked: number; status: string; tasks: J[] }> {
  let asked = 0;
  let took = 0;
  let ahead = 0;
  const http = (async (url: string, init?: J) => {
    if (new URL(url).pathname !== "/emails") return mailService(url, init);
    const what = trouble(++asked);
    if (what === "busy")
      return { status: 429, headers: { get: () => null }, text: async () => JSON.stringify({ name: "rate_limit_exceeded" }) };
    took++;
    if (what === "lost") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
    return mailService(url, init);
  }) as J;
  const d = await boot(seededDir(), undefined, http, { now: () => Date.now() + ahead, seams: { fetch: http } });
  t.after(() => d.stop());
  const w = await world(d);
  await ok(d, "settings.set_space", { key: "send.window", value: "any" });
  const out = await ok(d, "mail.send", { mailboxId: w.box, to: [{ address: "dana@fox.test" }], subject: "Morning", text: "Body.", sendAt: Date.now() + HOUR });
  assert.equal(out.status, "queued", JSON.stringify(out));
  const db = (d as J).schedule.db;
  const waiting = (): number => db.all("SELECT id FROM host_schedule WHERE cap = ? AND state != ?", "mail.send", "dead").length;
  // each turn of the loop is half an hour later, so every wait of a retry is over
  for (let turn = 0; turn < 40 && waiting() > 0; turn++) {
    ahead += HOUR / 2;
    await (d as J).schedule.tick();
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(waiting(), 0, "nothing is left waiting");
  const status = db.all("SELECT status FROM mail_message WHERE id = ?", out.messageId)[0].status as string;
  const tasks = ((await ok(d, "tasks.list", { scope: "mine" })).tasks as J[]).filter((x) => String(x.title).includes("Morning"));
  return { took, asked, status, tasks };
}

test("the mail service is busy at the time: the mail goes later, once", { timeout: 180_000 }, async (t) => {
  const r = await waited(t, (n) => (n === 1 ? "busy" : "fine"));
  assert.equal(r.took, 1, `one mail, ${r.asked} requests`);
  assert.equal(r.status, "sent");
  assert.equal(r.tasks.length, 0, JSON.stringify(r.tasks));
});

test("the mail service stays busy: the mail is marked failed and the sender is told", { timeout: 180_000 }, async (t) => {
  const r = await waited(t, () => "busy");
  assert.equal(r.status, "failed");
  assert.equal(r.tasks.length, 1, "the person has one task that says so");
});

test("the answer of the mail service is lost: no second try, and the sender is told it may have gone", { timeout: 180_000 }, async (t) => {
  const r = await waited(t, () => "lost");
  assert.equal(r.took, 1, `one mail, ${r.asked} requests`);
  assert.equal(r.tasks.length, 1, "the person has one task that says so");
  assert.match(r.tasks[0].title, /may or may not/);
});
