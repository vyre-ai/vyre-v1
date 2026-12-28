// The engine names the job it comes after by its name, and a name that is not there holds nobody up (host/src/daemon/consumers.ts): so the name has to be a real one.
import test from "node:test";
import assert from "node:assert/strict";
import { collectHooks } from "../host/src/daemon/consumers.ts";
import * as chat from "../modules/chat/impl.ts";
import * as engine from "../modules/engine/impl.ts";

test("the engine wakes nobody before chat has taken a leaver's agents out, and that job of chat is there", () => {
  const all = [...collectHooks("chat", chat).consumers, ...collectHooks("engine", engine).consumers];
  assert.deepEqual(all.find((c) => c.name === "engine.bridge")?.after, ["chat.own_agents_out"]);
  for (const c of all) for (const name of c.after ?? []) assert.ok(all.some((x) => x.name === name), `${c.name} comes after ${name}`);
});
