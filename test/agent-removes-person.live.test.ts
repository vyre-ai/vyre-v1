// Somebody leaves, and an agent does it. The yes is for the person going; what follows from it (devices, roles, groups) never waits for a second yes, and nothing stays half done.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { API_KEY, KEY } from "./support/eco-live.ts";
import { boot, call, connect, hostLog, newAgent, say, seededDir, waitFor } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";

for (const cap of ["members.suspend", "members.remove"] as const)
  for (const how of ["yes", "standing"] as const)
    test(`${cap} by an agent, ${how === "yes" ? "after a person's yes" : "with a standing yes"}: everything the person had ends`, { timeout: 180_000 }, async (t) => {
      const dir = seededDir();
      const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
      t.after(async () => {
        await d.stop();
        fs.rmSync(dir, { recursive: true, force: true });
      });
      const holds = (): Record<string, unknown>[] => {
        for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
          if (!f.endsWith(".db")) continue;
          const db = new DatabaseSync(`${dir}/${f}`, { readOnly: true });
          try {
            if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_holds'").get()) return db.prepare("SELECT * FROM gate_holds").all() as Record<string, unknown>[];
          } finally {
            db.close();
          }
        }
        throw new Error("the Gate's tables were not found");
      };
      await connect(d);
      const agent = await newAgent(d, "Office helper");
      const role = (await ok(d, d.token, "access.roles.create", { name: "Office", cloneFrom: "rol_member", assignableToAgents: true })).role;
      const permissions = [...new Set([...role.permissions, "members.remove", "access.manage"])];
      const seen = await ok(d, d.token, "access.roles.preview", { roleId: role.id, permissions });
      await ok(d, d.token, "access.roles.apply", { roleId: role.id, permissions, previewHash: seen.previewHash });
      await ok(d, d.token, "access.roles.assign", { roleId: role.id, subject: { kind: "agent", id: agent.id } });
      const dana = await join(d, "dana");
      const group = (await ok(d, d.token, "access.groups.create", { name: "Finance" })).group;
      await ok(d, d.token, "access.groups.add_member", { groupId: group.id, member: { kind: "person", id: dana.personId } });
      if (how === "standing") await ok(d, d.token, "gate.allow.set", { act: cap === "members.suspend" ? "admit" : "delete", target: "*", agentId: agent.id, days: 30 });

      // a question of theirs is still open when they go: an agent wants to send a mail for them
      if (cap === "members.remove") {
        // the agent answers Dana on the company's AI account: Dana has none
        const folder = (await ok(d, d.token, "vault.folders.create", { name: "AI accounts", scope: "shared" })).folder.id;
        const ai = (await ok(d, d.token, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: folder })).provider.handle;
        await ok(d, d.token, "agents.update", { agentId: agent.id, patch: { accountPolicy: "key", accountKey: ai } });
        const box = (await ok(d, d.token, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox.id;
        await ok(d, d.token, "access.audience_set", { resource: { type: "agent", id: agent.id }, audience: "space" });
        const c = (await ok(d, d.token, "channels.create", { name: "office", visibility: "public", memberIds: [dana.personId], agentIds: [agent.id] })).channel;
        const send = { mailboxId: box, to: [{ address: "eve@fox.test" }], subject: "x", text: "hello", idempotencyKey: "leave-mail" };
        const said = await api(d, dana.token, "chat.post", { threadId: c.mainThreadId, body: `TOOL mail_send ${JSON.stringify(send)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "leave-say" });
        assert.equal(said.status, 200, JSON.stringify(said.data));
        await waitFor(async () => {
          await d.hooks?.pump?.();
          return holds().find((x) => x["cap_name"] === "mail.send" && x["state"] === "held") ?? null;
        }, 30_000, () => hostLog(d));
      }

      const input = cap === "members.remove" ? { personId: dana.personId, plan: [] } : { personId: dana.personId };
      const turn = say(d, agent.id, `TOOL ${cap.replaceAll(".", "_")} ${JSON.stringify(input)}`, "leave-1").then((r) => r.reply, (e: unknown) => `ERR ${String(e).slice(0, 6000)}`);
      // removing somebody hands over all they own, so a standing yes does not cover it: it is asked each time
      if (how === "yes" || cap === "members.remove") {
        const h = await waitFor(async () => holds().find((x) => x["cap_name"] === cap && String(x["task_id"]).startsWith("tsk_")) ?? null, 30_000);
        const a = await call(d, "tasks.act", { taskId: h["task_id"], action: "approve", idempotencyKey: "leave-yes" });
        t.diagnostic(`yes: ${a.status} ${JSON.stringify(a.data).slice(0, 500)}`);
      }
      const reply = await Promise.race([turn, new Promise<string>((r) => setTimeout(() => r("NO REPLY"), 45_000).unref())]);
      const p = (await ok(d, d.token, "access.principals.get", { principal: { kind: "person", id: dana.personId } })).principal;
      const devices = (await ok(d, d.token, "devices.list", { person: dana.personId })).devices as { revokedAt?: number }[];
      const state = {
        answersDana: (await api(d, dana.token, "devices.sessions.list", {})).status === 200,
        status: p.status,
        roles: p.roles.length,
        groups: p.groups.length,
        liveDevices: devices.filter((x) => !x.revokedAt).length,
        asked: holds().map((h) => `${String(h["cap_name"])} ${String(h["state"])}`),
      };
      t.diagnostic(`${JSON.stringify(state)} | ${reply.slice(0, 6000)}`);
      assert.equal(state.answersDana, false, "the person is signed out");
      assert.equal(state.liveDevices, 0);
      if (cap === "members.remove") assert.deepEqual([state.roles, state.groups], [0, 0]);
      assert.deepEqual(state.asked.filter((x) => !x.startsWith(cap) && x.endsWith(" held")), [], "no second yes is asked for, and none of theirs is left open");
    });
