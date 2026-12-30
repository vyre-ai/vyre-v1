// A question only one person may answer, while that person is suspended: on a booted server the owner of the Space, and whoever made it, put it away and bring it back. Nobody answers it, it stays
// theirs, a colleague and an admin still get nowhere. A question from a private chat, or in no project, stays unseen: the owner neither finds it nor puts it away. Each question is raised through its real flow; the model, Google and Microsoft are stand-ins.
import test from "node:test";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { providerFetch } from "./vault-turn-asker-kit.ts";
import { join, ok } from "./member-key-kit.ts";
import { channel, newChat, scene } from "./paid-key-scene.ts";
import { mine, pressed, unseen } from "./support/suspended-scene.ts";
import type { Daemon, Item } from "./support/suspended-scene.ts";

for (const place of ["a channel", "a private chat"])
  test(`paid key, asked in ${place}`, () => scene(true, async (s) => {
    await ok(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { accountFallback: [s.paid] } });
    await s.post(place === "a channel" ? (await channel(s)).mainThreadId : await newChat(s), "hello");
    const ask = await mine(s.d, s.rhoda.token, /^Use /);
    const adam = await join(s.d, "adam", undefined, "Admin");
    await (place === "a channel" ? pressed : unseen)({ d: s.d, owner: s.d.token, asked: { id: s.rhoda.personId, token: s.rhoda.token }, others: [s.sara.token, adam.token] }, ask.id);
  }));

async function team(fn: (d: Daemon, sara: { id: string; token: string }, rhoda: string, adam: string) => Promise<void>): Promise<void> {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { vault: undefined, providerFetch } as never);
  try {
    const sara = await join(d, "sara");
    await fn(d, { id: sara.personId, token: sara.token }, (await join(d, "rhoda")).token, (await join(d, "adam", undefined, "Admin")).token);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("no AI account, asked in a private chat", () => team(async (d, sara, rhoda, adam) => {
  const agentId = (await ok(d, sara.token, "agents.create", { name: "Sweeper", role: "You tidy up." })).agent.agentId as string;
  const { routineId } = (await ok(d, sara.token, "agents.routine.save", { agentId, title: "Tidy", cron: "0 9 * * *", prompt: "Tidy up." })).routine as { routineId: string };
  await ok(d, sara.token, "agents.routine.run_now", { agentId, routineId });
  const ask = await mine(d, sara.token, /^Connect an AI account$/);
  await unseen({ d, owner: d.token, asked: sara, others: [rhoda, adam] }, ask.id);
}));

// The marks of the goal's budget question and of the old tools question, on an item a colleague made: both are made by the server itself, so the maker's own right shows only here.
test("made by a colleague, marked as goal budget and as old tools", () => team(async (d, sara, rhoda, adam) => {
  for (const [kind, notes] of [["goal budget", { "goal.raise_to": "100000", "goal.title": "Launch" }], ["old tools", {}]] as const) {
    const made = (await ok(d, rhoda, "tasks.create", { kind: "unblock", title: `Ask ${kind}`, assigned: { kind: "person", id: sara.id }, notes: { ...notes, "person.only": "1" }, idempotencyKey: `made-${kind}` })).task as Item;
    await pressed({ d, owner: d.token, asked: sara, maker: rhoda, ownerOutside: true, others: [adam] }, made.id);
  }
}));
