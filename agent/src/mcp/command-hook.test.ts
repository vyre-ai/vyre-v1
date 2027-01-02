// What the engine's own hook hands Vyre about a command: the command, its folder, and the engine's one line about it.
import test from "node:test";
import assert from "node:assert/strict";
import { commandStop } from "./command-hook.ts";

test("the description of a command goes along as why, cut short, and is left out when there is none", async () => {
  const asked: unknown[] = [];
  const invoke = (async (_cap: string, input: unknown) => (asked.push(input), { status: "ok" })) as never;
  await commandStop(invoke, {} as never, "Bash", { command: "ls", description: "  List the files  " }, "/work");
  await commandStop(invoke, {} as never, "Bash", { command: "ls", description: "x".repeat(900) }, "");
  await commandStop(invoke, {} as never, "Bash", { command: "ls" }, undefined);
  assert.deepEqual(asked, [{ command: "ls", folder: "/work", why: "List the files" }, { command: "ls", why: "x".repeat(300) }, { command: "ls" }]);
});
