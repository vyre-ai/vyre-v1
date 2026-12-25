// A shared automation sends a text on a real server. The text leaves once, the step succeeds, and the text is in its Inbox conversation, although the automation itself may not file it there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import type { FetchLike } from "../src/ctx/http.ts";
import { bootDaemon, ok, until, automation, runRow } from "./runs-children-rig.ts";

const NUM = "num_smsauto00000001";

function dataDir(): string {
  const core = bootCore();
  core.store.appendBatch([
    { id: "evt_sms_auto_num", type: "resource.created", sv: 1, trace_id: "1".repeat(32), actor: "svc_seed", vis: "space", entity: "resource", entity_id: NUM, payload: { id: NUM, type: "number", parent_id: null, label: 0, owner_id: "usr_olivia", holds: 0 } } as never,
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-sms-auto-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

test("a shared automation's text leaves once, succeeds and shows in the Inbox", { timeout: 120_000 }, async () => {
  let texts = 0;
  const fetch: FetchLike = async (url, init) => {
    const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify(body)) });
    if (init?.method === "POST" && /twilio.*Messages\.json/.test(String(url))) return reply(201, { sid: `SM${++texts}`, status: "sent" });
    return reply(404, {});
  };
  const dir = dataDir();
  const vault = { secret: async (h: string) => (/Twilio_Account/.test(h) ? "AC1" : "tok"), signRs256: async () => "" };
  const d = await bootDaemon(dir, { config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "space.example.com"], {}, "1.2.3"), http: fetch, vault } as never);
  try {
    d.db!.run(`INSERT INTO telephony_number (id, e164, title, capabilities, state, "twilioSid", version) VALUES (?,?,?,?,?,?,?)`, NUM, "+14155550199", "Main", '["sms","voice"]', "active", "PN1", 1);
    await ok(d, "/v1/settings/set_space", { key: "contacts.sms_requires_consent", value: false });
    await ok(d, "/v1/settings/set_space", { key: "telephony.send_window", value: { days: [1, 2, 3, 4, 5, 6, 7], startHour: 0, endHour: 24, zone: "recipient" } });
    await ok(d, "/v1/settings/set_space", { key: "send.window", value: "any" });
    const id = await automation(d, "a", { triggers: [{ key: "record_change", filter: { type: "contact", op: "created" } }], nodes: [{ id: "t", key: "send_sms", input: { numberId: NUM, to: "+14155550100", body: "Your appointment is Friday at 3." } }] });
    await ok(d, "/v1/automations/set_enabled", { automationId: id, enabled: true });
    await ok(d, "/v1/automations/promote", { automationId: id, confirm: true });
    await ok(d, "/v1/records/create", { idempotencyKey: "f1", type: "contact", fields: { name: "Zed" } });
    const end = await until("the run ends", 30_000, async () => {
      const run = ((await ok(d, "/v1/runs/list", { scope: "subject", subject: { type: "automation", id }, limit: 9 }))["runs"] as { id: string }[])[0];
      if (!run) return undefined;
      const row = await runRow(d, run.id);
      return ["succeeded", "failed", "stopped", "waiting"].includes(String(row.status)) ? String(row.status) : undefined;
    });
    assert.equal(end, "succeeded");
    assert.equal(texts, 1);
    const filed = await until("the text is in the Inbox", 30_000, async () => {
      const rows = d.db!.all(`SELECT m.* FROM inbox_item m WHERE m.kind = 'sms'`);
      return rows.length > 0 ? rows : undefined;
    });
    assert.equal(filed.length, 1);
    assert.equal(texts, 1);
  } finally {
    await d.stop();
  }
});
