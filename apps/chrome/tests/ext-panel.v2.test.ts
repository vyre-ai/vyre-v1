// The Vyre 2.0 side panel's worker half (v2.html): what the panel may call, the holds it may answer, the goal and chat it reads through the socket's own operations, and the switch for the person's agents.
// Kept in its own file with its own small fake of the worker's world.
// @reads /apps/chrome/src/panel/v2.js
import assert from "node:assert/strict";
import test from "node:test";
import { createPanel } from "../src/worker/panel.js";

function world() {
  const ops: { op: string; input: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test fake
  const invokes: { cap: string; input: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test fake
  let agentsOn = false;
  const bridge = {
    async op(op: string, input: any = {}) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test fake
      ops.push({ op, input });
      if (op === "goal.brief") return { goal: { id: input.goalId } };
      if (op === "chat.ask") return { threadId: input.threadId, turnId: "msg_1" };
      if (op === "agents.open" || op === "agents.close") {
        agentsOn = op === "agents.open";
        return { spaces: agentsOn ? ["spc_northwind"] : [] };
      }
      if (op === "agents.state") return { open: agentsOn, spaces: agentsOn ? ["spc_northwind"] : [] };
      throw Object.assign(new Error("no"), { code: "not_available" });
    },
    async invoke(cap: string, input: any = {}) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test fake
      invokes.push({ cap, input });
      return {};
    },
    onPush: () => () => undefined,
  };
  const panel = createPanel({ ext: { tabs: { query: async () => [] }, runtime: { getManifest: () => ({ version: "0" }) } }, bridge, store: { get: async () => ({}), set: async () => undefined }, privacy: { of: async () => ({ read: false }) } as any, context: {} as any }); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: only panel messages are used
  return { panel, ops, invokes };
}
const refused = (p: Promise<unknown>) => assert.rejects(p, (e: unknown) => (e as { code?: string }).code === "not_allowed");

test("panel.call reaches only the answers to a hold and nothing else", async () => {
  const w = world();
  for (const cap of ["vault.items.reveal", "goals.stop", "tasks.delete", "chat.delete", "tasks.decide", "goals.get", "goals.board.list", "agents.list", "chat.messages.list", "chat.post", "computers.chrome.held", ""])
    await refused(w.panel.handle({ type: "panel.call", cap, input: {} }));
  assert.equal(w.invokes.length, 0, "a refused call never reaches the Space");
});

test("the panel answers only the holds the extension told it about, with the input rebuilt to the one answer", async () => {
  const w = world();
  const changed = (p: Promise<unknown>) => assert.rejects(p, (e: unknown) => (e as { code?: string; message?: string }).code === "changed" && /It changed\. Look again\./.test((e as Error).message));
  await refused(w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_5", action: "approve", digest: "dg_5" } }));
  // a card before the agent asked to send it has no ids: nothing to answer yet
  w.panel.tell({ type: "held", card: { id: "hld_ext1", kind: "send", summary: "About to send 1 request", why: "A send waits." } });
  await refused(w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_5", action: "approve", digest: "dg_5" } }));
  w.panel.tell({ type: "held", card: { id: "hld_ext1", kind: "send", summary: "About to send 3 requests", why: "A send waits.", taskId: "tsk_5", holdId: "hld_1", rows: [{ method: "POST", host: "a.test", path: "/x", other: false }] } });
  assert.deepEqual((await w.panel.handle({ type: "panel.held" })).data.cards.map((c: { id: string; taskId?: string }) => [c.id, c.taskId]), [["hld_ext1", "tsk_5"]]);
  await refused(w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_other", action: "approve", digest: "dg_5" } }));
  await w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_5", action: "reject", note: "x", evil: 1, digest: "dg_5" } });
  assert.deepEqual(w.invokes.at(-1), { cap: "tasks.act", input: { taskId: "tsk_5", action: "approve", digest: "dg_5" } });
  await changed(w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_5", action: "approve" } }));
  await w.panel.handle({ type: "panel.call", cap: "gate.deny", input: { holdId: "hld_1", taskId: "tsk_5", mode: "send_back", note: "x" } });
  assert.deepEqual(w.invokes.at(-1), { cap: "gate.deny", input: { holdId: "hld_1", taskId: "tsk_5", mode: "drop" } });
  await refused(w.panel.handle({ type: "panel.call", cap: "gate.deny", input: { holdId: "hld_ext1", taskId: "tsk_5" } })); // the extension's id is not the gate's hold id
  await refused(w.panel.handle({ type: "panel.call", cap: "gate.deny", input: { holdId: "../x", taskId: "tsk_5" } }));
  w.panel.tell({ type: "held_gone", id: "hld_ext1" });
  await refused(w.panel.handle({ type: "panel.call", cap: "tasks.act", input: { taskId: "tsk_5", action: "approve", digest: "dg_5" } }));
  assert.deepEqual((await w.panel.handle({ type: "panel.held" })).data.cards, []);
});

test("the panel reads a goal and says a word through the socket's own operations, never through capabilities", async () => {
  const w = world();
  assert.deepEqual((await w.panel.handle({ type: "panel.brief", goalId: "gol_1" })).data, { goal: { id: "gol_1" } });
  assert.deepEqual(w.ops.at(-1), { op: "goal.brief", input: { goalId: "gol_1" } });
  await w.panel.handle({ type: "panel.say", threadId: "thr_1", text: "  Hi  " });
  assert.deepEqual(w.ops.at(-1), { op: "chat.ask", input: { threadId: "thr_1", text: "Hi", from: "chrome" } });
  assert.deepEqual((await w.panel.handle({ type: "panel.say", threadId: "thr_1", text: "   " })).data, { sent: false });
});

test("panel.agents opens and closes this Chrome to the person's agents and reads the truth from the socket (agents.state)", async () => {
  const w = world();
  assert.deepEqual((await w.panel.handle({ type: "panel.agents" })).data, { open: false });
  assert.deepEqual((await w.panel.handle({ type: "panel.agents", open: true })).data, { open: true });
  assert.deepEqual(w.ops.map((o) => o.op).filter((o) => o.startsWith("agents.")), ["agents.state", "agents.open", "agents.state"]);
  assert.deepEqual((await w.panel.handle({ type: "panel.agents", open: false })).data, { open: false });
  assert.ok(w.ops.some((o) => o.op === "agents.close"));
  assert.deepEqual((await w.panel.handle({ type: "panel.agents", open: "yes" })).data, { open: false }, "only a real true or false changes it");
});
