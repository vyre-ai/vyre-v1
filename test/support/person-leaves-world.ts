// The server and the people for the tests of somebody who leaves or is removed, and a way to make one part of it fail.
import test from "node:test";
import fs from "node:fs";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { boot, connect, newAgent, seededDir } from "../memory-live-kit.ts";
import { api, join, ok } from "../member-key-kit.ts";

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: rows read straight from the tables
export type World = Awaited<ReturnType<typeof world>>;

/** Dana has a role, a group, a sign-in and a helper made in a private chat with Eli. "Office" may remove people and not see anybody's access or devices. */
export async function world(d: Daemon) {
  await connect(d);
  const agent = await newAgent(d, "Office helper");
  const role = (await ok(d, d.token, "access.roles.create", { name: "Office", cloneFrom: "rol_member", assignableToAgents: true })).role;
  const permissions = [...new Set([...role.permissions, "members.remove"])].filter((p) => p !== "access.manage");
  const seen = await ok(d, d.token, "access.roles.preview", { roleId: role.id, permissions });
  await ok(d, d.token, "access.roles.apply", { roleId: role.id, permissions, previewHash: seen.previewHash });
  const dana = await join(d, "dana");
  const eli = await join(d, "eli");
  const group = (await ok(d, d.token, "access.groups.create", { name: "Finance" })).group;
  await ok(d, d.token, "access.groups.add_member", { groupId: group.id, member: { kind: "person", id: dana.personId } });
  const threadId = (await ok(d, dana.token, "threads.start", { kind: "chat", title: "Talk", agentIds: [agent.id] })).thread.threadId;
  await ok(d, dana.token, "threads.members.add", { threadId, personId: eli.personId });
  const made = await ok(d, dana.token, "threads.agent.create", { threadId, name: "ChatOnly" });
  const helper = String(made.agentId ?? made.agent?.agentId);
  const rows = (sql: string, ...a: unknown[]): Row[] => d.db!.all(sql, ...a) as Row[];
  return {
    agent,
    dana,
    eli,
    helper,
    office: role.id as string,
    rows,
    async state() {
      await d.hooks?.pump?.();
      const p = (await ok(d, d.token, "access.principals.get", { principal: { kind: "person", id: dana.personId } })).principal;
      return {
        status: p.status,
        roles: p.roles.length,
        groups: p.groups.length,
        answersDana: (await api(d, dana.token, "devices.sessions.list", {})).status === 200,
        liveDevices: rows("SELECT id FROM devices_device WHERE person = ? AND revokedAt IS NULL", dana.personId).length,
        member: rows("SELECT status FROM members_status WHERE person_id = ?", dana.personId)[0]?.["status"],
        helperOf: rows("SELECT ownerId FROM agents_agent WHERE id = ?", helper)[0]?.["ownerId"],
      };
    },
  };
}
export const gone = (w: World) => ({ status: "removed", roles: 0, groups: 0, answersDana: false, liveDevices: 0, member: "removed", helperOf: w.eli.personId });

export const live = (name: string, run: (d: Daemon, w: World) => Promise<void>, extra: Parameters<typeof boot>[3] = {}): void =>
  void test(name, { timeout: 180_000 }, async (t) => {
    const dir = seededDir();
    const d = await boot(dir, undefined, undefined, { now: () => Date.now(), ...extra });
    t.after(async () => {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await run(d, await world(d));
  });
export const breaks = (d: Daemon, on: string): void =>
  void d.db!.run(`CREATE TRIGGER zz_fault BEFORE UPDATE OF ${on} BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`);
export const repaired = (d: Daemon): void => void d.db!.run("DROP TRIGGER zz_fault");

/** An agent everybody in an open channel may use, made by Dana. */
export async function openAgent(d: Daemon, w: World): Promise<string> {
  const { channel } = await ok(d, w.dana.token, "channels.create", { name: "room-open", visibility: "public", memberIds: [w.eli.personId] });
  const made = await ok(d, w.dana.token, "threads.agent.create", { threadId: String(channel.threadId ?? channel.mainThreadId ?? channel.mainThread), name: "OpenDesk" });
  return String(made.agentId ?? made.agent?.agentId);
}
export const ownerOf = (w: World, id: string): unknown => w.rows("SELECT ownerId FROM agents_agent WHERE id = ?", id)[0]?.["ownerId"];
/** what the owner reads about the agents of somebody who left */
export const lines = (w: { rows(sql: string): Record<string, unknown>[] }): string[] =>
  w.rows("SELECT title FROM tasks_core WHERE title LIKE 'dana left%'").map((r) => String(r["title"]));
