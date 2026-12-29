// Run on a command an agent asked for: nothing runs before the press, the result goes back as the answer, and what is typed while it runs goes to the command and nowhere else.
import test from "node:test";
import assert from "node:assert/strict";
import { commandOf, createCommands, commandView } from "./command.ts";
import type { CardState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";

const ask = { k: "ask" as const, id: "q:b1", by: "agt_a", day: "", at: "", question: "Why", what: "", yes: "", no: "", q: { block: "b1", mode: "single" as const, options: [], other: false, command: { text: "sudo apt update", risk: "safe" } } };
const world = (where: object = { host: "device", label: "this computer" }) => {
  const acts: [string, { text?: string }][] = [];
  let finish: (x: unknown) => void = () => {};
  const ctx = {
    data: {
      get: async (name: string) => (name === "room.command.where" ? where : { text: "[sudo] password:" }),
      act: (name: string, input: { text?: string }) => {
        acts.push([name, input]);
        if (name === "room.command.open") return Promise.resolve({ terminal: "trm_1", cursor: 4 });
        if (name === "room.command.run") return new Promise((r) => (finish = r));
        return Promise.resolve({ ok: true });
      },
    },
    later: () => () => {},
  } as unknown as SurfaceCtx;
  const state = {} as CardState;
  return { acts, state, finish: (x: unknown) => finish(x), cards: createCommands(ctx, state, () => {}, () => true) };
};
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await null; };

test("nothing runs until Run is pressed, and the result is the answer", async () => {
  const w = world();
  w.cards.read(ask);
  await settle();
  assert.deepEqual(w.acts, []);
  await w.cards.press("thr_1", ask, "run");
  await w.cards.press("thr_1", ask, "run");
  await settle();
  assert.deepEqual(w.acts.map((a) => a[0]), ["room.command.open", "room.command.run"], "one press, one run");
  w.state.typed = { [ask.id]: "s3cret" };
  await w.cards.press("thr_1", ask);
  assert.deepEqual(w.acts.at(-1), ["room.command.type", { terminal: "trm_1", data: "s3cret\r" }]);
  assert.equal(w.state.typed[ask.id], undefined);
  w.finish({ exitCode: 1, output: "no route" });
  await settle();
  const [name, input] = w.acts.at(-1)!;
  assert.equal(name, "room.answer.question");
  assert.match(input.text ?? "", /^Ran on this computer and failed \(exit 1\)\.\n\$ sudo apt update\nno route$/);
  assert.ok(!JSON.stringify(input).includes("s3cret"), "what was typed is not said to the chat");
});

test("the team's server has no terminal: no Run, and the card says to run it there yourself", async () => {
  const w = world({ host: "server", label: "your team's server" });
  w.cards.read(ask);
  await settle();
  const drawn = JSON.stringify(commandView(w.state, ask as never, commandOf({ card: { kind: "terminal", command: "sudo apt update" } })!, null));
  assert.ok(!drawn.includes("\"run\""), "no Run button");
  assert.match(drawn, /cannot run commands on the team's server yet/);
  await w.cards.press("thr_1", ask, "run");
  await settle();
  assert.deepEqual(w.acts, []);
});

test("Deny runs nothing", async () => {
  const w = world();
  w.cards.read(ask);
  await settle();
  await w.cards.press("thr_1", ask, "decline");
  assert.deepEqual(w.acts, [["room.answer.question", { thread: "thr_1", block: "b1", keys: ["decline"] }]]);
});

test("a card is a command only when it says so", () => {
  assert.equal(commandOf({ card: { kind: "signin", command: "x" } }), undefined);
  assert.equal(commandOf({}), undefined);
});
