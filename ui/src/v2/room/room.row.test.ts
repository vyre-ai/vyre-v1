// The row above the chat's box: what each file shows, which one is going, trying again, and files handed over from Home.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { createTestClock } from "../clock.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { acts, boot, q, settle } from "./test-boot.ts";

const file = (name: string, size = 2048) => ({ name, size, type: "text/plain" }) as File;
const chips = (room: Parameters<typeof q>[0]): VNode[] => q(room, "v-chip");

/** A room whose sends answer only when the test says so. */
async function held() {
  const sample = createSampleData();
  const sends: { files: File[]; onStored(n: number): void; answer(ok: boolean): void }[] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: ((name: string, input: unknown) => {
      if (name !== "room.send") return sample.data.act(name as never, input as never);
      const i = input as { files: File[]; onStored(n: number): void };
      return new Promise((done) => sends.push({ files: i.files, onStored: i.onStored, answer: (ok) => done({ ok }) }));
    }) as SurfaceCtx["data"]["act"],
  };
  const { room } = await boot({ data });
  return { room, sends };
}

test("a file shows its name and size above the box, and the words already typed stay", async () => {
  const { room } = await boot();
  room.input("field", "for Sam");
  room.addFiles([file("plan.txt", 3 * 1024 * 1024)]);
  assert.equal(textOf(chips(room)[0] as VNode), "plan.txt3.0 MB\u00d7");
  assert.equal(room.state.draft, "for Sam");
});

test("while files go, the one being stored is marked and the row counts them", async () => {
  const { room, sends } = await held();
  room.addFiles([file("a.txt"), file("b.txt")]);
  const going = room.act("send");
  await settle();
  assert.match(chips(room)[0]?.cls ?? "", /going/);
  assert.equal(textOf(q(room, "rm-sending")[0] as VNode), "Uploading 1 of 2");
  sends[0]?.onStored(1);
  assert.doesNotMatch(chips(room)[0]?.cls ?? "", /going/);
  assert.match(chips(room)[1]?.cls ?? "", /going/);
  assert.equal(textOf(q(room, "rm-sending")[0] as VNode), "Uploading 2 of 2");
  sends[0]?.onStored(2);
  sends[0]?.answer(true);
  await going;
  assert.equal(chips(room).length, 0);
});

test("a send that fails marks the file that did not go, and Try again sends the same files", async () => {
  const { room, sends } = await held();
  room.addFiles([file("a.txt"), file("b.txt")]);
  room.input("field", "both");
  const first = room.act("send");
  await settle();
  sends[0]?.onStored(1);
  sends[0]?.answer(false);
  await first;
  assert.match(chips(room)[1]?.cls ?? "", /failed/);
  assert.equal(acts(room, "send-files").length, 1);
  const second = room.act("send-files");
  await settle();
  assert.deepEqual(sends[1]?.files.map((f) => f.name), ["a.txt", "b.txt"]);
  sends[1]?.answer(true);
  await second;
  assert.equal(chips(room).length, 0);
});

test("taking out the file that failed takes Try again with it", async () => {
  const { room, sends } = await held();
  room.addFiles([file("a.txt"), file("b.txt")]);
  const first = room.act("send");
  await settle();
  sends[0]?.answer(false);
  await first;
  await room.act("drop-file", { k: "0" });
  assert.equal(acts(room, "send-files").length, 0);
});

test("files handed to the chat with their words are sent as one message", async () => {
  const { room, sends } = await held();
  assert.equal(room.say("for Sam", [file("a.txt")]), true);
  await settle();
  assert.deepEqual(sends[0]?.files.map((f) => f.name), ["a.txt"]);
  sends[0]?.answer(true);
  await settle();
  assert.equal(chips(room).length, 0);
});

test("files handed over before the chat has opened are sent once it has", async () => {
  const sample = createSampleData();
  const got: string[][] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: ((name: string, input: unknown) => {
      if (name !== "room.send") return sample.data.act(name as never, input as never);
      got.push((input as { files: File[] }).files.map((f) => f.name));
      return Promise.resolve({ ok: true });
    }) as SurfaceCtx["data"]["act"],
  };
  const room = createRoom({ view: "room", id: "calls", theme: "light", data, now: createTestClock().now, later: createTestClock().later, onAction() {}, onOpen() {} }, () => {});
  assert.equal(room.say("", [file("early.txt")]), true);
  await room.ready;
  await settle();
  assert.deepEqual(got, [["early.txt"]]);
});
