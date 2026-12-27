// What a surface learns about people and agents, the way the app hands it over: the server's list, the shell's directory, the session, the live provider, the room.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../../../ui/src/v2/clock.ts";
import { createLiveProvider } from "../../../../ui/src/v2/provider/live.ts";
import { readPeople } from "../../../../ui/src/v2/room/people.ts";
import { canLead } from "../../../../ui/src/v2/room/unled.ts";
import type { RoomState } from "../../../../ui/src/v2/room/view.ts";
import { directoryOf } from "../shell/session/private-agents.ts";
import { sessionOf } from "./session.ts";
import type { SpaceRow } from "../shell/session/known-spaces.ts";

const ROWS = [
  { id: "usr_adam", name: "Adam", kind: "person" },
  { id: "usr_olivia", name: "Olivia", kind: "person" },
  { id: "agt_otto", name: "Olivia’s Assistant", kind: "agent", owner: "usr_olivia", private: true, assistant: true },
  { id: "agt_pay", name: "Payroll", kind: "agent", owner: "usr_olivia" },
  { id: "agt_nia", name: "Nia", kind: "agent", owner: "usr_olivia" },
];

const session = sessionOf({
  me: { id: "usr_adam", name: "Adam", kind: "person" },
  space: { id: "spc_1", kind: "team", name: "Northwind" },
  principals: {
    getSnapshot: () => ({ status: "ready", data: directoryOf(ROWS, { id: "agt_mine", name: "Assistant" }, "usr_adam", new Set(["agt_nia"])) }),
    subscribe: () => () => undefined,
  },
} as unknown as Parameters<typeof sessionOf>[0]);

test("somebody else's private agent, and one kept from you, can not be picked as lead; they still have a name", async () => {
  const data = createLiveProvider({ session, call: () => Promise.reject(new Error("not asked")) }, {}, createTestClock());
  const { people, me } = await readPeople(data, "prj_web");
  assert.equal(me, "usr_adam");
  assert.deepEqual(canLead({ people, project: { team: [] } } as unknown as RoomState).map((p) => p.name), ["Nia"]);
  assert.equal(people.get("agt_otto")?.name, "Olivia’s Assistant");
});

test("only the marks go along: whose agent it is, and its own name, stay behind", () => {
  const rows = session.read("principals") as Record<string, unknown>[];
  assert.deepEqual(rows.find((r) => r["id"] === "agt_otto"), { id: "agt_otto", name: "Olivia’s Assistant", kind: "agent", private: true });
  assert.deepEqual(rows.find((r) => r["id"] === "agt_nia"), { id: "agt_nia", name: "Nia", kind: "agent" });
});

test("the Spaces this device is signed in to go to the surface by name, the one you are in marked", async () => {
  const s = sessionOf({ me: { id: "usr_adam" }, space: { id: "spc_1", name: "Northwind" }, principals: {} } as unknown as Parameters<typeof sessionOf>[0], () => [{ spaceId: "spc_1", name: "Northwind", state: "in" }, { spaceId: "spc_2", name: "Acme Legal", state: "in" }, { address: "https://old.example", name: "Old Firm", state: "out" }] as unknown as SpaceRow[]);
  const data = createLiveProvider({ session: s, call: () => Promise.reject(new Error("not asked")) }, {}, createTestClock());
  assert.deepEqual(await data.get("session.spaces"), [{ id: "spc_1", name: "Northwind", active: true }, { id: "spc_2", name: "Acme Legal", active: false }, { id: "https://old.example", name: "Old Firm", active: false, signIn: true }]);
});

test("the Space with the person's old chats is marked for the surface, and no other", async () => {
  const rows = [{ spaceId: "spc_2", name: "Acme Legal", state: "in" }, { spaceId: "spc_own", name: "Personal", state: "in" }] as unknown as SpaceRow[];
  const s = sessionOf({ me: { id: "usr_adam" }, space: { id: "spc_1", name: "Northwind" }, principals: {} } as unknown as Parameters<typeof sessionOf>[0], () => rows, (l) => l[1] ?? null);
  const data = createLiveProvider({ session: s, call: () => Promise.reject(new Error("not asked")) }, {}, createTestClock());
  assert.deepEqual(await data.get("session.spaces"), [{ id: "spc_1", name: "Northwind", active: true }, { id: "spc_2", name: "Acme Legal", active: false }, { id: "spc_own", name: "Personal", active: false, chats: true }]);
});
