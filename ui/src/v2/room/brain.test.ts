// The first chat after an account is connected: its own list of models comes a moment later, and the message box shows the model then without being opened again.
import test from "node:test";
import assert from "node:assert/strict";
import { readBrain } from "./brain.ts";
import { brain } from "./brain-maps.ts";
import type { Brain } from "./queries.ts";
import type { RoomState } from "./view.ts";
import type { SurfaceData } from "../surface.ts";

const base = { agent: "agt_1", accounts: [], account: "acc_1", used: null };
const early: Brain = { ...base, models: [{ id: "old", name: "Old" }], model: "", coming: true };
const full: Brain = { ...base, models: [{ id: "new-9", name: "New 9" }], model: "new-9" };
const open = (): RoomState => ({ view: { thread: { id: "thr_1" } }, composer: { lead: "agt_1", models: [], accounts: [] }, model: "", account: "", effort: "" }) as unknown as RoomState;
const server = (asked: unknown[], between: () => void = () => {}): SurfaceData =>
  ({ get: async (_q: string, i: { wait?: true }) => (asked.push(i.wait), i.wait ? (between(), full) : early) }) as unknown as SurfaceData;

test("the model comes into the box when the account\x27s own list arrives", async () => {
  const state = open();
  const asked: unknown[] = [];
  const seen: string[] = [];
  await readBrain(server(asked), state, () => seen.push(state.model));
  assert.deepEqual(asked, [undefined, true]);
  assert.deepEqual(seen, ["", "new-9"], "the box is there at once, the name follows");
});

test("a model picked while the list was on its way stays", async () => {
  const state = open();
  await readBrain(server([], () => { state.model = "old"; }), state, () => {});
  assert.equal(state.model, "old");
});

test("a list that is already there is asked for once", async () => {
  const asked: unknown[] = [];
  const data = { get: async (_q: string, i: unknown) => (asked.push(i), full) } as unknown as SurfaceData;
  await readBrain(data, open(), () => {});
  assert.equal(asked.length, 1);
});

test("the list is coming only while the release\x27s own stands in for it, and wait is passed on", async () => {
  const sent: Record<string, unknown>[] = [];
  const read = (listed: unknown, i: object = {}) =>
    brain.out!(
      { thread: { agents: [{ agentId: "agt_1", mode: "lead" }] } },
      { thread: "thr_1", agent: "", ...i },
      undefined as never,
      (async (cap: string, input: Record<string, unknown>) => {
        if (cap === "engine.accounts.list") return { accounts: [{ ref: "acc_1", title: "Claude", status: "ok", driver: "claude" }] };
        if (cap === "engine.models.list") return sent.push(input), { models: [], listed };
        if (cap === "agents.list" || cap === "agents.get") return { agents: [], agent: {} };
        return {};
      }) as never,
    ) as Promise<Brain | null>;
  assert.equal((await read({ source: "shipped", refreshing: true, failed: false }))?.coming, true);
  assert.equal((await read({ source: "shipped", refreshing: false, failed: true }))?.coming, undefined);
  assert.equal((await read({ source: "live", refreshing: true, failed: false }, { wait: true }))?.coming, undefined);
  assert.equal(sent.at(-1)?.["wait"], true);
});
