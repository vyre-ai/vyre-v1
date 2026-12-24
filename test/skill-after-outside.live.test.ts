// Kernel law 6 on a real server: in a chat that read outside words an agent's new skill waits for a person's yes, whether it uses a skill call or writes the skill file into its own folder.
// In a chat that read none, the same calls run at once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, newAgent, say, seededDir, waitFor } from "./memory-live-kit.ts";

const skill = (name: string): string => `---\nname: ${name}\ndescription: How we check dates\n---\n\nCheck every date twice.\n`;
type Hold = { capName: string; taskId: string };

test("an agent's skill waits for a yes after outside words, and only then", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  let d: Daemon | undefined;
  t.after(async () => {
    await d?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const up = (d = await boot(dir, undefined, undefined, { now: () => Date.now() }));
  await connect(up);
  const a = await newAgent(up, "Learner");
  const home = (await call(up, "agents.get", { agentId: a.id })).data.agent.folderId as string;
  assert.ok(home, "the agent has a folder");
  const holds = async (): Promise<Hold[]> => (await call(up, "gate.holds.list", { states: ["held"] })).data.holds as Hold[];
  const mine = (name: string) => `TOOL skills_mine_add ${JSON.stringify({ text: skill(name) })}`;
  const file = (name: string) => `TOOL files_create ${JSON.stringify({ folderId: home, name, content: { text: skill("filed") } })}`;
  const READ = "TOOL inbox_unmatched {}\n";
  const before = (await holds()).length;

  for (const [key, line] of [
    ["own", mine("dates-clean")],
    ["file", file("SKILL.md")],
    ["note", READ + file("notes.md")],
  ] as const) {
    const r = await say(up, a.id, line, `sk-free-${key}`);
    assert.match(r.reply, /^TOOL RESULT ok/, `${key}: ${r.reply.slice(0, 300)}`);
    assert.equal((await holds()).length, before, `${key} asks nobody`);
  }

  let n = before;
  const seen = new Set((await holds()).map((h) => h.taskId));
  const cards: string[] = [];
  for (const [key, line] of [
    ["own", mine("dates-outside")],
    ["file", file("SKILL.md")],
  ] as const) {
    void say(up, a.id, READ + line, `sk-held-${key}`).catch((e: unknown) => t.diagnostic(String(e))); // the turn may wait for the yes
    n += 1;
    const now = await waitFor(async () => ((await holds()).length >= n ? await holds() : null), 20_000);
    assert.equal(now.length, n, `${key} is held once`);
    const { taskId } = now.find((h) => !seen.has(h.taskId))!;
    seen.add(taskId);
    cards.push(taskId);
    const card = JSON.stringify((await call(up, "tasks.get", { taskId })).data);
    assert.match(card, /add a skill/i, `the card says what it is: ${card.slice(0, 400)}`);
  }
  const added = async (): Promise<boolean> => /dates-outside/.test(JSON.stringify((await call(up, "skills.list", { includeOff: true })).data));
  assert.equal(await added(), false, "nothing was added without a yes");
  const yes = await call(up, "tasks.act", { taskId: cards[0], action: "approve", idempotencyKey: "sk-yes" });
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
  await waitFor(async () => ((await added()) ? true : null), 15_000);
});
