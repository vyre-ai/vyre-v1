// Your one chat with an agent has the list of its threads beside it, as a project does.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { createTestClock } from "../clock.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Thread } from "./queries.ts";

const row = (id: string, name: string, more: Partial<Thread> = {}): Thread => ({ id, name, status: "active", state: "Open", faces: ["otto"], moved: "", ...more });
const BESIDE = [row("main", "Otto", { main: true }), row("asks", "Budget", { status: "needs", question: "Which month?" }), row("old", "Trip notes")];

async function chat(chatId: string, beside: Thread[] | null) {
  const sample = createSampleData();
  const asked: string[] = [];
  const acts: Array<[string, unknown]> = [];
  const own = row(chatId, chatId === "main" ? "Otto" : "Trip notes");
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, input) => {
      asked.push(name);
      if (name === "room.threads" || name === "room.row") return name === "room.row" ? own : [own];
      if (name === "room.agent.threads") {
        if (!beside) throw new Error("none");
        return beside;
      }
      if (name === "room.people") return [{ id: "otto", name: "Otto", agent: true }, { id: "me", name: "Maya" }];
      if (name === "room.head") return null;
      if (name === "room.thread") {
        const id = (input as { thread: string }).thread;
        return { thread: row(id, id === "main" ? "Otto" : "Trip notes"), messages: [] };
      }
      return sample.data.get(name, input);
    },
    watch: () => () => undefined,
    act: async (name, input) => (acts.push([name, input]), name === "room.thread.new" ? { thread: "asks" } : sample.data.act(name, input)),
  };
  const clock = createTestClock();
  const room = createRoom({ view: "room", id: "c:" + chatId, theme: "light", data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined }, () => undefined);
  room.setWidth(1440);
  await room.ready;
  await settle();
  const side = (): VNode | undefined => findAll(room.tree(), (v) => hasCls(v, "rm-side"))[0];
  return { room, side, asked, acts };
}

test("the chat with an agent lists its threads beside it, the chat itself first under the agent's name", async () => {
  const c = await chat("main", BESIDE);
  const list = c.side();
  assert.ok(list, "the list is there");
  assert.equal(textOf(findAll(list, (v) => hasCls(v, "rm-main"))[0]!), "Otto");
  assert.deepEqual(findAll(list, (v) => hasCls(v, "rm-srow")).map((v) => textOf(findAll(v, (x) => x.tag === "b")[0]!)), ["Budget", "Trip notes"]);
  c.room.destroy();
});

test("one of its threads opens on itself, with the same list", async () => {
  const c = await chat("old", BESIDE);
  assert.ok(c.side());
  assert.equal(c.room.state.view?.thread.id, "old", "not sent to the main chat");
  c.room.destroy();
});

test("New thread starts one with that agent and nothing else about where it lives", async () => {
  const c = await chat("main", BESIDE);
  await c.room.act("thread-new");
  const made = c.acts.find(([n]) => n === "room.thread.new")?.[1] as { lead?: string; solo?: boolean; real?: boolean };
  assert.deepEqual({ lead: made.lead, solo: made.solo, real: made.real }, { lead: "otto", solo: true, real: undefined });
  c.room.destroy();
});

test("a chat that is neither the agent's main chat nor one of its threads has no list", async () => {
  const c = await chat("other", BESIDE);
  assert.equal(c.side(), undefined);
  c.room.destroy();
});

test("a server that lists no threads for an agent leaves the chat as it was", async () => {
  const c = await chat("main", null);
  assert.equal(c.side(), undefined);
  assert.ok(c.room.state.view, "the chat still opened");
  c.room.destroy();
});
