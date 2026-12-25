// A chat renamed elsewhere, or named automatically, shows its new name on a screen that is already open.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./test-boot.ts";
import { createSampleData } from "./sample.ts";

test("a new name in the chat list reaches the open chat and its window", async () => {
  const sample = createSampleData();
  const lists: ((v: unknown) => void)[] = [];
  const data = {
    ...sample.data,
    watch: ((q: string, i: never, on: (v: unknown) => void) => {
      if (q === "room.project.threads" || q === "room.threads") lists.push(on);
      return sample.data.watch(q as never, i, on as never);
    }) as typeof sample.data.watch,
  };
  const { room, actions } = await boot({ data });
  const id = room.state.view!.thread.id;
  assert.ok(lists.length, "the room listens to the list");
  lists.at(-1)!(room.state.threads.map((t) => (t.id === id ? { ...t, name: "Renamed elsewhere" } : t)));
  await settle();
  assert.equal(room.state.view!.thread.name, "Renamed elsewhere");
  assert.deepEqual(actions.filter((a) => a.type === "thread").at(-1), { type: "thread", id, title: "Renamed elsewhere" });
});
