// An agent removes somebody after a person said yes, on a real server that is killed in the middle of it. Whatever the moment: the person can not come back in, the same question can be answered again after
// the restart, and that second yes finishes everything. Nothing they shared stays behind with somebody who is gone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { boot, call, connect, hostLog, newAgent, say, seededDir, standIn, waitFor } from "../memory-live-kit.ts";
import { api, join, ok } from "../member-key-kit.ts";
import { hold } from "./message-kill-server.ts";

type Row = Record<string, unknown>;
/** The rows of a table, read from the files of the server. */
const rows = (dir: string, table: string): Row[] => {
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!f.endsWith(".db")) continue;
    const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)) return db.prepare(`SELECT * FROM ${table}`).all() as Row[];
    } finally {
      db.close();
    }
  }
  throw new Error(`no table ${table}`);
};
const question = (dir: string): Row | null =>
  rows(dir, "gate_holds").find((x) => x["cap_name"] === "members.remove" && String(x["task_id"]).startsWith("tsk_")) ?? null;
const person = async (d: Daemon, id: string): Promise<{ status: string; roles: string[]; groups: string[] }> =>
  (await ok(d, d.token, "access.principals.get", { principal: { kind: "person", id } })).principal;

/** One removal, killed at one point (test/support/message-kill-point.ts). Each takes a while, so the points are spread over two test files that run side by side. */
export function leavesKilled(point: string, what: string): void {
  test(`the server is killed when ${what}: the person stays out, and a second yes finishes it`, { timeout: 240_000 }, async (t) => {
    const dir = seededDir();
    const { child, d, gone } = await hold(dir);
    let next: Daemon | undefined;
    t.after(async () => {
      child.kill("SIGKILL");
      await next?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await connect(d);
    const agent = await newAgent(d, "Office helper");
    const role = (await ok(d, d.token, "access.roles.create", { name: "Office", cloneFrom: "rol_member", assignableToAgents: true })).role;
    const permissions = [...new Set([...role.permissions, "members.remove", "access.manage"])];
    const seen = await ok(d, d.token, "access.roles.preview", { roleId: role.id, permissions });
    await ok(d, d.token, "access.roles.apply", { roleId: role.id, permissions, previewHash: seen.previewHash });
    await ok(d, d.token, "access.roles.assign", { roleId: role.id, subject: { kind: "agent", id: agent.id } });

    const dana = await join(d, "dana");
    const eli = await join(d, "eli");
    const group = (await ok(d, d.token, "access.groups.create", { name: "Finance" })).group;
    await ok(d, d.token, "access.groups.add_member", { groupId: group.id, member: { kind: "person", id: dana.personId } });
    // shared with a group, so it is the team's and goes to who removes them; shared by name it would stay among those people
    await ok(d, d.token, "access.groups.add_member", { groupId: group.id, member: { kind: "person", id: eli.personId } });
    const helper = (await ok(d, dana.token, "agents.create", { name: "Dana helper", role: "You sort invoices." })).agent.agentId as string;
    await ok(d, dana.token, "access.share", { resource: { type: "agent", id: helper }, subject: { kind: "group", id: group.id }, level: "use" });
    const channel = (await ok(d, dana.token, "channels.create", { name: "invoices", visibility: "public" })).channel;

    // the turn waits for the yes and dies with the server; if it fails earlier, the wait below says why
    let said = "";
    void say(d, agent.id, `TOOL members_remove ${JSON.stringify({ personId: dana.personId, plan: [] })}`, "leave-1").catch((e: unknown) => {
      said = String(e);
    });
    const h = (await waitFor(async () => question(dir), 30_000, () => `${said}\n${hostLog(d)}`))!;
    fs.writeFileSync(path.join(dir, "kill-at"), point);
    await call(d, "tasks.act", { taskId: h["task_id"], action: "approve", idempotencyKey: "leave-yes" }).catch((e: unknown) =>
      assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/),
    );
    const late = setTimeout(() => child.kill("SIGTERM"), 30_000);
    assert.equal(await gone, "SIGKILL", `the server was not killed at the moment this test is about: ${JSON.stringify(question(dir))}`);
    clearTimeout(late);
    fs.rmSync(path.join(dir, "kill-at"));

    const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
    assert.equal((await api(up, dana.token, "devices.sessions.list", {})).status === 200, false, "still signed in after the restart");
    assert.notEqual((await person(up, dana.personId)).status, "active", "could sign in again");
    // the restart wrote on the card that it may have been done already, so the second yes says that this card was read
    const { digest } = (await ok(up, up.token, "tasks.get", { taskId: h["task_id"] })).task;
    assert.ok(digest, "the card was written again after the restart");
    const again = await call(up, "tasks.act", { taskId: h["task_id"], action: "approve", digest, idempotencyKey: "leave-yes-2" });
    assert.equal(again.status, 200, `the question can be answered again: ${JSON.stringify(again.data)}`);
    const owner = rows(dir, "agents_agent").find((x) => x["id"] === agent.id)!["ownerId"];
    await waitFor(
      async () => {
        await up.hooks?.pump?.();
        return rows(dir, "members_status").some((x) => x["person_id"] === dana.personId && x["status"] === "removed") ? true : null;
      },
      40_000,
      () => `${JSON.stringify(question(dir))}\n${hostLog(up)}`,
    );
    const p = await person(up, dana.personId);
    const devices = (await ok(up, up.token, "devices.list", { person: dana.personId })).devices as { revokedAt?: number }[];
    const theirs = (table: string): Row[] => rows(dir, table).filter((x) => x["owner_id"] === dana.personId);
    assert.deepEqual(
      {
        status: p.status === "active",
        roles: p.roles,
        groups: p.groups,
        devices: devices.filter((x) => !x.revokedAt).length,
        helper: rows(dir, "agents_agent").find((x) => x["id"] === helper)!["ownerId"],
        channel: rows(dir, "chat_channel").find((x) => x["id"] === channel.channelId)!["createdBy"],
        left: theirs("access_resources").filter((x) => x["type"] === "agent" && x["id"] === helper),
      },
      { status: false, roles: [], groups: [], devices: 0, helper: owner, channel: owner, left: [] },
    );
    // the new owner has the helper and its folder, not only its name on it
    const folder = rows(dir, "agents_agent").find((x) => x["id"] === helper)!["folderId"];
    const access = rows(dir, "access_resources");
    for (const id of [helper, folder])
      assert.equal(access.find((x) => x["id"] === id)!["owner_id"], owner, `${String(id)} has its new owner`);
  });
}
