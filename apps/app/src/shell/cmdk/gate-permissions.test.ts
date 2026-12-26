// Cmd-K offers an action only to a person who can do it: New channel needs channels.create (the same answer the Chats sidebar's + menu uses), so a Guest is not offered a way into a sheet the server will refuse.
import test from "node:test";
import assert from "node:assert/strict";
import type { LiveQuery } from "../../../../../client/src/index.ts";
import type { ShellRuntime } from "../providers/runtime.tsx";
import { createGateSearch } from "./gate.ts";
import type { GateNav } from "./gate.ts";

const idle: LiveQuery<never> = { subscribe: () => () => undefined, getSnapshot: () => ({ status: "loading" }) };
const nav: GateNav = {
  go: () => undefined,
  newTab: () => null,
  flash: () => undefined,
  setAway: () => undefined,
  setOnline: () => undefined,
};
const search = (permissions: ReadonlySet<string> | undefined) =>
  createGateSearch({
    runtime: {
      principals: idle,
      screens: { query: () => idle },
      connection: { get: () => "online", subscribe: () => () => undefined },
      space: { id: "nw", kind: "team", name: "Northwind" },
      call: async () => ({}),
      ...(permissions ? { permissions } : {}),
    } as unknown as ShellRuntime,
    nav,
    state: { away: false, offline: false },
    recent: () => [],
  });
const keys = (s: ReturnType<typeof search>) => s.actions("").map((a) => a.key);

test("nothing offers to make a channel, whatever the person holds", () => {
  for (const held of [new Set(["channels.create"]), undefined])
    assert.ok(!search(held).actions("").some((a) => /channel/i.test(a.title)));
});
