// The daily look at work on a booted company Space with two people: each hears only of their own, nobody else's matter and nothing Personal, and the next day brings nothing twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { dayIn } from "../../lib/chief-night.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

const DAY = 86_400_000;
const WHO: Record<string, string> = { "tok-olivia": "usr_olivia", "tok-noah": "usr_noah" };

function server(dir: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "space.example.com"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "look-work",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
    vault: { secret: async () => "tok", signRs256: async () => "" },
    session: (h: Record<string, unknown>) => {
      const id = WHO[/^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1] ?? ""];
      return id ? { space: "spc_core", principal: { kind: "person", id }, device: "look-work" } : null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  } as never);
}

type Answer = ReturnType<typeof JSON.parse>;
async function call(d: Daemon, token: string, cap: string, input: unknown): Promise<Answer> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
  return body.data;
}
const lines = async (d: Daemon, token: string): Promise<string[]> => ((await call(d, token, "agents.look.get", {})).ideas as { text: string }[]).map((i) => i.text);
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `lw${++n}` });

test("two people in a company Space each hear only of their own, and not twice", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-look-work-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  let d = await server(dir);
  try {
    const [O, N] = ["tok-olivia", "tok-noah"];
    const task = (by: string, title: string, to: string) => call(d, by, "tasks.create", { ...key(), title, assigned: { kind: "person", id: to }, due: Date.now() + DAY });
    const mine = await task(O, "Send the Harbor offer", "usr_olivia");
    await task(O, "Check the Lane contract", "usr_noah");

    const cal = await call(d, O, "calendar.create_calendar", { ...key(), title: "Work" });
    const home = await call(d, O, "calendar.create_calendar", { ...key(), title: "Personal", personal: true });
    const at = Date.now() + 3_600_000;
    const event = (calendarId: string, title: string) => call(d, O, "calendar.create_event", { ...key(), calendarId, title, startsAt: at, endsAt: at + 1_800_000, attendees: [{ email: "guest@harbor.test" }] });
    await event(cal.calendar.id, "Review with Harbor");
    await event(home.calendar.id, "Doctor");

    for (const t of [O, N]) {
      assert.deepEqual(await call(d, t, "agents.look.get", {}), { available: true, work: true, on: false, ideas: [] });
      await call(d, t, "agents.look.set", { on: true, zone: "Asia/Bangkok", ...key() });
    }
    assert.equal((await call(d, O, "agents.look.run", key())).ran, true);
    assert.equal((await call(d, N, "agents.look.run", key())).ran, true);
    const olivia = await lines(d, O);
    const noah = await lines(d, N);
    assert.equal(olivia.filter((l) => /Harbor offer/.test(l)).length, 1, olivia.join("\n"));
    assert.equal(olivia.filter((l) => /Review with Harbor/.test(l)).length, 1, olivia.join("\n"));
    assert.equal(olivia.length, 2, olivia.join("\n"));
    assert.equal(noah.length, 1, noah.join("\n"));
    assert.match(noah[0]!, /^Due tomorrow, for .+: Check the Lane contract\.$/);

    // done since this morning: the line is gone at once
    await call(d, O, "tasks.transition", { ...key(), taskId: mine.task.id, to: "done" });
    assert.equal((await lines(d, O)).some((l) => /Harbor offer/.test(l)), false);

    // the next day: the same things are still open and none is brought again
    await d.stop();
    const file = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".db") && !f.startsWith("backups")).map((f) => path.join(dir, f)).find((f) => { const probe = new DatabaseSync(f); const has = probe.prepare("SELECT 1 FROM sqlite_master WHERE name = 'agents_look'").get(); probe.close(); return !!has; });
    assert.ok(file);
    const db = new DatabaseSync(file);
    db.exec("UPDATE agents_idea SET day = '2000-01-01'");
    // toldDay is today: the Chief of Staff's own pass at start then leaves them alone, so the run below is the one that looks, at any hour
    const changed = db.prepare("UPDATE agents_look SET ranDay = '2000-01-01', toldDay = ?").run(dayIn(Date.now(), "Asia/Bangkok")).changes;
    db.close();
    assert.equal(changed, 2);
    d = await server(dir);
    for (const t of [O, N]) {
      assert.deepEqual(await call(d, t, "agents.look.run", key()), { ran: true, ideas: 0 });
      assert.deepEqual(await lines(d, t), []);
    }
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
