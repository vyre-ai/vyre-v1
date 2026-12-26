// What the real-server tests of tags in the Forum share: one project, one agent and one colleague in it, and what came of a post that names both.
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { join, ok } from "../member-key-kit.ts";
import { connect, newAgent } from "../memory-live-kit.ts";

type Row = Record<string, unknown>;
export const read = (dir: string, sql: string, ...args: string[]): Row[] => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  try {
    return db.prepare(sql).all(...args) as Row[];
  } finally {
    db.close();
  }
};
/** What the agent said in the chats the Forum started it in for this post. */
export const worked = (dir: string, postId: string, agentId: string): number => {
  if (read(dir, "SELECT 1 FROM sqlite_master WHERE name = 'engine_forum_wakes'").length === 0) return 0;
  const chats = read(dir, "SELECT thread_id FROM engine_forum_wakes WHERE post_id = ? AND agent_id = ?", postId, agentId);
  return chats.flatMap((c) => read(dir, "SELECT * FROM chat_message").filter((m) => { const s = Object.values(m); return s.includes(c["thread_id"]) && s.includes(agentId); })).length;
};
export const notices = async (d: Daemon, token: string, postId: string): Promise<Row[]> =>
  ((await ok(d, token, "notifications.list")).notifications as Row[]).filter((n) => JSON.stringify(n).includes(postId));
export const settle = async (d: Daemon): Promise<void> => {
  for (let i = 0; i < 15; i++) {
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 100));
  }
};
export async function scene(d: Daemon) {
  await connect(d);
  const dana = await join(d, "dana");
  const agent = await newAgent(d, "Intake");
  const projectId = (await ok(d, d.token, "projects.create", { type: "project", title: "Roof" })).projectId as string;
  await ok(d, d.token, "access.share", { resource: { type: "project", id: projectId }, subject: { kind: "person", id: dana.personId }, level: "edit" });
  const post = (body: string) =>
    ok(d, d.token, "forum.post", { place: "project", projectId, body, mentions: [{ kind: "agent", id: agent.id }, { kind: "person", id: dana.personId }] });
  return { dana, agent, projectId, post };
}
