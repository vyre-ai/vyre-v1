// In a Personal Space, where nothing is shared with other people: the chief makes a project and names itself as the lead, the person says yes, and the project is there. It was refused, because giving the
// agent its role asked for the sharing that only a Team Space has.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { chat, ok, turn } from "./support/turn-kit.ts";
import { loadConfig } from "../host/src/daemon/config.ts";

let dir: string;
let d: Awaited<ReturnType<typeof boot>>;
let chief: string;
before(async () => {
  dir = seededDir();
  const session = () => ({ space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "mac" });
  const config = loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3");
  d = await boot(dir, standIn as never, undefined, { session, config } as never);
  await connect(d);
  chief = (await ok<{ agent: { agentId: string } }>(d, "agents.create", { name: "Nia", role: "Help.", sharing: "me", idempotencyKey: "pers-nia" })).agent.agentId;
  await ok(d, "agents.set_chief", { agentId: chief, idempotencyKey: "pers-chief" });
});
after(async () => {
  await d?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the chief makes a project it leads, in a Personal Space", async () => {
  const chatId = await chat(d, chief, "auto");
  const said = await turn(d, chatId, chief, "projects_create", { type: "project", title: "Welcome pack", idempotencyKey: "pers-pack", lead: chief });
  if (typeof said !== "string") await ok(d, "tasks.act", { taskId: said.taskId, action: "approve", idempotencyKey: "pers-yes" });
  const p = await waitFor(async () => (await ok<{ projects: { projectId: string; title: string }[] }>(d, "projects.list", {})).projects.find((x) => x.title === "Welcome pack") ?? null);
  const members = (await ok<{ members: { principal: string; role: string }[] }>(d, "projects.members.list", { projectId: p.projectId })).members;
  assert.deepEqual(members.map((m) => m.principal.slice(0, 4) + m.role).sort(), ["agt_member", "usr_lead"], JSON.stringify(said).slice(0, 2000));
});

// The app asks what you may do with a project before it offers to put an agent on it. A Personal Space refused that question, so no agent could ever be added to a project there.
test("you can ask what you may do with your project, and put your agent on it, in a Personal Space", async () => {
  const made = await ok<{ projectId: string }>(d, "projects.create", { type: "project", title: "Lakeside", idempotencyKey: "pers-lake" });
  const reach = await ok<{ items: { level: string }[] }>(d, "access.reach", { items: [{ type: "project", id: made.projectId }] });
  assert.equal(reach.items[0]!.level, "manage");
  await ok(d, "projects.members.set", { projectId: made.projectId, principal: chief, role: "member", idempotencyKey: "pers-add" });
  const members = (await ok<{ members: { principal: string }[] }>(d, "projects.members.list", { projectId: made.projectId })).members;
  assert.ok(members.some((m) => m.principal === chief));
});
