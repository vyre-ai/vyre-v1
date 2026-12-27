// What "Limit to added people" in a chat's menu relies on (ui/src/v2/chatmenu): after somebody is taken out of a project's chat, a project open to the whole company is still open to them,
// and setting its record to only the people added shuts them out, and keeps the ones still on it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { fakePlatform } from "../src/platform/index.ts";

const PEOPLE = ["usr_olivia", "usr_mia", "usr_sana"];
let n = 0;

interface Case {
  name: string;
  /** give the access; answers the check that holds while it is given */
  give(): Promise<() => Promise<boolean>>;
  /** the check is false before the access is given (the case proves its own give) */
  before?: () => Promise<boolean>;
  /** after the take, any part of the access still there counts (default: the check given by give) */
  stillAny?: () => Promise<boolean>;
  /** take it away */
  take(): Promise<void>;
}

test("removed from a new project they can still open it, until it is limited to added people", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-closed-after-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const daemon = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.0.0-test"),
    platform: fakePlatform({
      os: "linux",
      hostname: "closed-after",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: async () =>
      ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{"apps":{"http":{}}}' }) as never,
    session: (headers) => {
      const id = String(headers.authorization ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id)
        ? { space: CORE_SPACE, principal: { kind: "person", id }, device: "closed-after" }
        : null;
    },
    intervals: { fast: 3600000, slow: 3600000, encryption: 3600000, commands: 3600000, hooks: 3600000 },
  });
  const call = async (
    cap: string,
    input: Record<string, unknown>,
    who: string,
  ): Promise<{ status: number; data?: unknown }> => {
    const r = await fetch(`${daemon.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { authorization: `Bearer ${who}`, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: unknown };
    return { status: r.status, data: b.data ?? b.error };
  };
  const ok = async <T = unknown>(cap: string, input: Record<string, unknown>, who: string): Promise<T> => {
    const r = await call(cap, { idempotencyKey: `rw-${++n}`, ...input }, who);
    assert.equal(r.status, 200, `${cap} as ${who}: ${JSON.stringify(r.data)}`);
    return r.data as T;
  };
  const level = async (who: string, id: string): Promise<string> =>
    ((await ok<{ items: Array<{ level: string }> }>("access.reach", { items: [{ type: "project", id }] }, who)).items)[0]!.level;

  try {
    const project = await ok<{ projectId: string; channelId: string }>("projects.create", { type: "project", title: "Harbour" }, "usr_olivia");
    const projectId = project.projectId;
    for (const principal of ["usr_mia", "usr_sana"])
      await ok("projects.members.set", { projectId, principal, role: "member" }, "usr_olivia");
    const own = (await ok<{ project: { recordId: string } }>("projects.get", { projectId }, "usr_olivia")).project;
    const record = { type: "record", id: own.recordId };
    await ok("channels.members.remove", { channelId: project.channelId, personId: "usr_mia" }, "usr_olivia");
    const on = async (): Promise<string[]> =>
      (await ok<{ members: Array<{ principal: string }> }>("projects.members.list", { projectId }, "usr_olivia")).members.map((m) => m.principal);
    // the project hears of it from the chat's event
    for (let i = 0; i < 2000 && (await on()).includes("usr_mia"); i++) await new Promise((r) => setImmediate(r));
    assert.ok(!(await on()).includes("usr_mia"), "off the project");
    assert.notEqual(await level("usr_mia", projectId), "none", "and can still open it, because the whole company can");
    assert.equal((await ok<{ audience: string }>("access.shares_of", { resource: record }, "usr_olivia")).audience, "space", "which is what the menu reads");
    await ok("access.audience_set", { resource: record, audience: "added" }, "usr_olivia");
    assert.equal(await level("usr_mia", projectId), "none");
    assert.notEqual(await level("usr_sana", projectId), "none", "who is still on it keeps it");
    assert.equal((await ok<{ audience: string }>("access.shares_of", { resource: record }, "usr_olivia")).audience, "added");
  } finally {
    await daemon.stop();
  }
});
