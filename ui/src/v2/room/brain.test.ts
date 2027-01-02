// The first chat after an account is connected: its own list of models comes a moment later, and the message box shows the model then without being opened again.
import test from "node:test";
import assert from "node:assert/strict";
import { readBrain } from "./brain.ts";
import { brain, brainSet } from "./brain-maps.ts";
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

/** A project chat on a small server: what was asked, and the answers to it. */
const project = (o: { agents?: object[]; reach?: string; own?: boolean } = {}) => {
  const thread = { kind: "chat", projectId: "prj_1", ...(o.reach ? { reach: o.reach } : {}), agents: o.agents ?? [] };
  const asked: [string, Record<string, unknown>][] = [];
  const call = (async (cap: string, i: Record<string, unknown>) => {
    asked.push([cap, i]);
    if (cap === "threads.get") return { thread };
    if (cap === "agents.list") return { agents: o.own === false ? [] : [{ agentId: "agt_own", assistant: true, kind: "assistant" }] };
    if (cap === "engine.accounts.list") return { accounts: [{ ref: "acc_1", title: "Claude", status: "ok", driver: "claude" }] };
    if (cap === "engine.models.list") return { models: ["a", "b", "c"].map((m) => ({ model: m, title: m.toUpperCase(), allowed: true, isDefault: m === "a" })), ...(i["threadId"] === "thr_main" ? { picked: { model: "c" } } : {}) };
    if (cap === "engine.account.resolve") return { accountRef: "acc_1", model: i["threadId"] === "thr_main" ? "c" : "b" };
    return {};
  }) as never;
  const read = (lead = "") => brain.out!({ thread }, { thread: "thr_1", agent: lead, main: "thr_main" }, undefined as never, call) as Promise<Brain | null>;
  return { asked, call, read };
};

test("before the first message in a project nobody leads, the model is the one your own agent will answer with", async () => {
  const got = await project().read();
  assert.equal(got?.agent, "agt_own");
  assert.equal(got?.model, "b");
});

test("in a thread the project's lead is not in yet, the model is the one it has in the main chat", async () => {
  const got = await project().read("agt_lead");
  assert.equal(got?.agent, "agt_lead");
  assert.equal(got?.model, "c");
});

test("in a project chat for chosen people the lead does not come in, your own agent does", async () => {
  assert.equal((await project({ reach: "people" }).read("agt_lead"))?.agent, "agt_own");
});

test("with no agent of your own and no lead there is nobody to choose a model for", async () => {
  assert.equal(await project({ own: false }).read(), null);
});

test("a model picked before the first message brings the agent in first; one who is there is not added again", async () => {
  const set = async (p: ReturnType<typeof project>, agent: string) => {
    await brainSet.input!({ thread: "thr_1", agent, lead: "", model: "a" }, p.call);
    return p.asked.filter(([cap]) => cap === "threads.add_agent").map(([, i]) => i);
  };
  assert.deepEqual(await set(project(), "agt_own"), [{ threadId: "thr_1", agentId: "agt_own", mode: "listen" }]);
  assert.deepEqual(await set(project({ agents: [{ agentId: "agt_own", mode: "listen" }] }), "agt_own"), []);
  assert.deepEqual(await set(project(), "agt_gone"), [], "one who was taken out of the chat is not brought back");
});
