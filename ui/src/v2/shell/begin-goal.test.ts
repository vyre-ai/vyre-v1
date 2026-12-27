// "Add a goal" on a project's page: the project's chat comes to the front and the sentence is begun there, once.
import assert from "node:assert/strict";
import { openCalls, t, through, withShell } from "./tests/panels.ts";

t("the chat a page asks for is told which sentence to begin, and opening it again does not begin it again", () =>
  withShell(async (h) => {
    const begun = () => h.page.evaluate(() => window.__shell.log.filter((l) => l.startsWith("begin")));
    const add = { kind: "project", id: "calls", begin: "goal" };
    await openCalls(h);
    assert.deepEqual(await begun(), []);
    await through(h, add);
    assert.deepEqual(await begun(), ["begin room: goal"]);
    await through(h, { kind: "project", id: "calls" });
    assert.deepEqual(await begun(), ["begin room: goal"]);
  }));
