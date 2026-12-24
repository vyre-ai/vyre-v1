// The "turn on your agents tools" question under a reply: one press answers the task Needs you holds, and an answered one says so.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { TurnOnCard } from "./turn-on-card.tsx";

installDom();

test("the card says which agents, turns them on with one press, and then only says it did", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  let state = "todo";
  const data = {
    call: async (cap: string, input: unknown) => {
      calls.push({ cap, input });
      if (cap === "tasks.transition") state = "done";
      return { task: { id: "tsk_1", title: "Turn on your agents tools?", summary: "Odile: read records.\nPressing Done turns them on.", state } };
    },
  } as never;
  const el = await mount(createRoot, <TurnOnCard taskId="tsk_1" data={data} />);
  await flush();
  assert.match(textOf(el), /Odile: read records\./);
  assert.doesNotMatch(textOf(el), /Pressing Done/);
  await press(find(el, "turn-on-yes-tsk_1"));
  await flush();
  assert.deepEqual(calls.find((c) => c.cap === "tasks.transition")?.input, { taskId: "tsk_1", to: "done" });
  assert.match(textOf(el), /Tools turned on/);
});
