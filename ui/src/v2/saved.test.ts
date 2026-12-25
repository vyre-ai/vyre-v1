// Team and Files draw from what the device saved, before the Space has answered anything.
import test from "node:test";
import assert from "node:assert/strict";
import { maps as fileMaps } from "./files/live.ts";
import { loadFront } from "./files/place.ts";
import { createLiveProvider } from "./provider/live.ts";
import { fromSaved } from "./saved.ts";
import { maps as teamMaps } from "./team/live.ts";
import { loadEveryone } from "./team/model.ts";

const clock = { now: () => 0, later: () => () => undefined } as never;
let asked = 0;
/** A Space that never answers, over a device that holds `kept`. */
const space = (kept: Record<string, unknown>) => ({ call: () => { asked++; return new Promise<never>(() => undefined); }, recall: (cap: string) => kept[cap] });

test("the team is drawn from the saved agents while the Space has said nothing", async () => {
  const kept = { "agents.list": { agents: [{ agentId: "agt_ona", name: "Ona", face: "f.wavy.moss.cap", ownerId: "u", status: "asleep", runtime: "vyre", kind: "agent" }] } };
  asked = 0;
  const all = await fromSaved(createLiveProvider(space(kept), teamMaps, clock), loadEveryone);
  assert.deepEqual(all?.members.map((m) => m.name), ["Ona"]);
  assert.equal(asked, 0);
});

test("the front of Files is drawn from the saved tree", async () => {
  const kept = { "files.tree": { roots: [{ key: "personal", title: "Personal", folderId: "fld_me", count: 0 }] }, "files.list": { files: [{ fileId: "fil_1", name: "Plan.md", updatedAt: 5 }], total: 1 } };
  asked = 0;
  const front = await fromSaved(createLiveProvider(space(kept), fileMaps, clock), loadFront);
  assert.deepEqual(front?.folders.map((n) => n.name), ["Company", "Personal"]);
  assert.deepEqual(front?.changed.map((n) => n.name), ["Plan.md"]);
  assert.equal(asked, 0);
});

test("a first visit has nothing saved and says so, instead of an empty page that looks true", async () => {
  assert.equal(await fromSaved(createLiveProvider(space({}), teamMaps, clock), loadEveryone), null);
  assert.equal(await fromSaved(createLiveProvider(space({}), fileMaps, clock), loadFront), null);
});
