// An agent is told which computers of the person asking it can reach, by name, and how: with none it is told nothing and never that the person has no computer.
import test from "node:test";
import assert from "node:assert/strict";
import { createContextBuilder } from "../context.ts";
import type { StoredMessage, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const input: TurnInput = {
  threadId: "thr_1",
  turnId: "trn_1",
  agent: { id: "agt_a", mode: "lead" },
  history: [],
  listeners: [],
  asker: "usr_olivia",
  trigger: { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body: "go" } as StoredMessage,
};

async function told(c: { here: boolean; linked: string[] } | undefined): Promise<string> {
  const asked: string[] = [];
  const call = async (cap: string): Promise<unknown> => {
    if (cap === "agents.get") return { agent: { agentId: "agt_a", name: "Ada" } };
    if (cap === "threads.get") return { thread: { kind: "chat", members: [{ kind: "person", id: "usr_olivia" }], agents: [] } };
    throw new Error("no " + cap);
  };
  const ctx = await createContextBuilder({ call, now: () => 1, ...(c ? { computers: (a: string) => (asked.push(a), c) } : {}) }).build(input);
  assert.ok(asked.every((a) => a === "usr_olivia"), "only the asker's computers");
  return ctx.sections.find((s) => s.id === "can")?.text ?? "";
}

test("a server says which linked computers there are and to name one when there are several", async () => {
  const one = await told({ here: false, linked: ["Olivia's MacBook"] });
  assert.match(one, /computers connected now: "Olivia's MacBook"\./);
  assert.match(one, /host "device"/);
  assert.doesNotMatch(one, /computer "<name>"/);
  const two = await told({ here: false, linked: ["Olivia's MacBook", "Office mini"] });
  assert.match(two, /"Olivia's MacBook", "Office mini"/);
  assert.match(two, /computer "<name>"/);
});

test("on the person's own computer it says so; with no computer to reach it says nothing about theirs", async () => {
  assert.match(await told({ here: true, linked: [] }), /runs on the person's own computer/);
  for (const c of [{ here: false, linked: [] }, undefined]) assert.doesNotMatch(await told(c), /person's computers|own computer\./);
  assert.doesNotMatch(await told(undefined), /no desktop computer/);
});
