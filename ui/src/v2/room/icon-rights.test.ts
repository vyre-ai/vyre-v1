// Rights: only who leads a project is offered another icon for it, and a refusal keeps the old one.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, acts, settle } from "./test-boot.ts";
import { createSampleData } from "./sample.ts";
import { maps } from "./live.ts";
import { PROJECT_MARKS } from "../../../../lib/project-marks.ts";
import { textOf } from "./vnode.ts";
import type { Room } from "./room.ts";

/** The project page with these people leading it; every icon sent is kept. */
async function page(leads: string[], refuse = false) {
  const data = createSampleData().data;
  const sent: unknown[] = [];
  const room = await boot({
    id: "web",
    data: {
      ...data,
      get: async (name, input) => (name === "room.managers" ? leads : data.get(name, input)),
      act: async (name, input) => {
        if (name !== "room.mark") return data.act(name, input);
        sent.push(input);
        if (refuse) throw Object.assign(new Error("denied"), { sentence: "No" });
        return { ok: true };
      },
    },
  });
  room.room.setWidth(1200);
  return { ...room, sent };
}

const line = (room: Room) => acts(room, "pop").filter((v) => v.data?.["kind"] === "mark");
const offered = (room: Room) => acts(room, "choose").filter((v) => v.data?.["kind"] === "mark");
/** The icon the project has now, as its grid marks it. */
const now = (room: Room) => offered(room).filter((v) => v.attrs?.["aria-checked"] === "true").map((v) => v.data?.["id"]);

test("who leads the project picks another icon from the three dots", async () => {
  const p = await page(["jordan"]);
  await p.room.act("cmopen");
  await settle();
  assert.deepEqual(line(p.room).map(textOf), ["Change icon"]);
  await p.room.act("pop", { kind: "mark" });
  assert.deepEqual(offered(p.room).map((v) => v.data?.["id"]), [...PROJECT_MARKS]);
  assert.deepEqual(now(p.room), ["folder"]);
  await p.room.act("choose", { kind: "mark", id: "rocket" });
  await settle();
  assert.deepEqual(p.sent, [{ project: "web", mark: "rocket" }]);
  assert.deepEqual(offered(p.room), []);
  await p.room.act("pop", { kind: "mark" });
  assert.deepEqual(now(p.room), ["rocket"]);
});

test("somebody who does not lead it is offered no icon", async () => {
  const p = await page(["mira"]);
  await p.room.act("cmopen");
  await settle();
  assert.deepEqual(line(p.room), []);
  await p.room.act("pop", { kind: "mark" });
  await settle();
  assert.deepEqual(offered(p.room), []);
  assert.deepEqual(p.sent, []);
});

test("a refused icon leaves the old one", async () => {
  const p = await page(["jordan"], true);
  await p.room.act("pop", { kind: "mark" });
  await p.room.act("choose", { kind: "mark", id: "heart" });
  await settle();
  assert.equal(p.sent.length, 1);
  await p.room.act("pop", { kind: "mark" });
  assert.deepEqual(now(p.room), ["folder"]);
});

test("against a Space, leads come from the project's people and the folder takes the icon off", () => {
  const people = { members: [{ principal: "per_a", role: "lead" }, { principal: "per_b", role: "member" }] };
  assert.deepEqual(maps.get["room.managers"]!.out!(people, {}, undefined as never, undefined as never), ["per_a"]);
  const set = maps.act["room.mark"]!;
  assert.deepEqual(set.input!({ project: "prj_1", mark: "rocket" }), { projectId: "prj_1", mark: "rocket" });
  assert.deepEqual(set.input!({ project: "prj_1", mark: "folder" }), { projectId: "prj_1", mark: null });
});
