// People in Team are people: the runtime list also holds groups and roles, which have no page and nobody to message.
import test from "node:test";
import assert from "node:assert/strict";
import type { SurfaceData } from "../contract.ts";
import { loadEveryone } from "./model.ts";

test("a group or a role is not listed as a person", async () => {
  const answers: Record<string, unknown> = {
    "team.list": { members: [] },
    "session.me": { id: "usr_ana" },
    "session.principals": [
      { id: "usr_ana", name: "Ana", kind: "person" },
      { id: "grp_everyone", name: "Everyone", kind: "group" },
      { id: "rol_member", name: "Member", kind: "role" },
      { id: "usr_ben", name: "Ben", kind: "person" },
    ],
  };
  const data = { get: async (q: string) => answers[q] ?? null } as unknown as SurfaceData;
  assert.deepEqual((await loadEveryone(data)).people.map((p) => p.name), ["Ana", "Ben"]);
});
