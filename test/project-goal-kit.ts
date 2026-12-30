// A second and third person on a booted daemon, for the tests of a project's goals (project-goal.*.live.test.ts).
import { call } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const DEVICE = { deviceName: "Test browser", deviceClass: "desktop" };
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };

export interface Data {
  goal: { id: string; owner: string; status: string; threadId: string; folderId: string };
  tasks: Array<{ taskId: string }>;
  roles: Array<{ id: string; name: string }>;
  link: string;
  task: { id: string };
  runId?: string;
  folder: { folderId: string; parentId: string };
  roots?: Array<{ key: string; folderId: string }>;
  projectId?: string;
  recordId?: string;
  project?: { projectId?: string; recordId?: string };
}
export type Answer = { status: number; body: string; data: Data };
export type As = (cap: string, input?: Record<string, unknown>) => Promise<Answer>;

export async function join(d: Daemon, username: string): Promise<As> {
  const roles = (await call(d, "access.roles.list", {})).data.roles as Data["roles"];
  const invite = await call(d, "members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, idempotencyKey: `pgs-invite-${username}` });
  const code = decodeURIComponent(new URL(invite.data.link).pathname.split("/").pop() ?? "");
  const joined = await fetch(`${d.url}/v1/members/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, username, displayName: `${username} Test`, password: "correct horse battery staple 9", keys: KEYS, ...DEVICE }) });
  const token = ((await joined.json()) as { data: { token: string } }).data.token;
  let n = 0;
  return async (cap, input = {}) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ idempotencyKey: `pgs-${username}-${++n}`, ...input }) });
    const json = (await r.json()) as { data: Data };
    return { status: r.status, body: JSON.stringify(json), data: json.data };
  };
}
