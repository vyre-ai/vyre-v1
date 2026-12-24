// goal.brief against the real gateway: the owner reads their goal with their own device session, and a goal that does not exist (or this person may not open) is "not found" in the gateway's own words.
// One person only: the live kit has no second member, so "another person" and "a non-member" are covered with a fake gateway in lib/tests/chrome-app.goal-brief.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createChromeApp } from "../lib/chrome-app.ts";
import { issueSessionToken } from "../host/src/daemon/session.ts";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
function codeRootWithDevicesLive(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-goal-brief-"));
  for (const name of fs.readdirSync(ROOT)) if (name !== ".git" && name !== "host") fs.symlinkSync(path.join(ROOT, name), path.join(root, name));
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(ROOT, "host"))) if (name !== "modules.json") fs.symlinkSync(path.join(ROOT, "host", name), path.join(root, "host", name));
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, "host/modules.json"), "utf8")) as { modules: { id: string; status: string }[] };
  list.modules.find((m) => m.id === "devices")!.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

test("goal.brief over the real gateway: the owner reads the goal, a missing goal is not found", async () => {
  const d = await boot(seededDir(), undefined, undefined, { codeRoot: codeRootWithDevicesLive() });
  try {
    await connect(d);
    const agent = await newAgent(d, "Drafter");
    const made = await call(d, "goals.create", {
      idempotencyKey: "gb-1",
      title: "Book demo calls",
      finish: { kind: "owner", line: "Ten demo calls are booked" },
      deadline: Date.now() + 5 * 86_400_000,
      leadAgentId: agent.id,
    });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const goalId = made.data.goal.id as string;
    const person = "usr_olivia";
    const now = Date.now();
    d.db!.run(`INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES ('dev_gb', ?, 'Chrome', 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`, person, now, now);
    d.db!.run(`INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES ('ses_gb', ?, 'device', 'person', 'dev_gb', ?, ?, NULL, NULL)`, person, now, now);
    const token = issueSessionToken(d.db!, "ses_gb");
    const app = createChromeApp({
      sessions: () => [{ id: "spc_a", name: "Northwind", address: d.url, token }],
      call: async (s, cap, input) => {
        const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify(input) });
        const body = (await r.json()) as { data?: unknown; error?: { code?: string; message?: string } };
        if (r.status >= 400 || body.error) throw Object.assign(new Error(body.error?.message ?? "error"), { code: body.error?.code ?? "error" });
        return body.data;
      },
      push: () => undefined,
    });
    const out = (await app.op("goal.brief", { goalId })) as { goal: { id: string; title: string; leadAgentId: string }; names: Record<string, string> };
    assert.equal(out.goal.id, goalId);
    assert.equal(out.goal.title, "Book demo calls");
    assert.equal(out.goal.leadAgentId, agent.id);
    assert.equal(typeof out.names[agent.id], "string");
    await assert.rejects(app.op("goal.brief", { goalId: "gol_doesnotexist1" }), (e: unknown) => (e as { code?: string }).code === "not_found" && /does not exist/.test((e as Error).message));
  } finally {
    await d.stop();
  }
});
