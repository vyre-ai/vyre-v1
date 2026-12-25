// An agent's answer is drawn as written: bold, lists, tables, code and diagrams, with no raw signs. Your own message keeps your lines.
import assert from "node:assert/strict";
import test from "node:test";
import { createSampleData } from "./sample.ts";
import { boot } from "./test-boot.ts";
import { msgView } from "./view.ts";
import { findAll, textOf } from "./vnode.ts";

const ANSWER =
  "**Two** things:\n\n- first\n- second\n\n| who | when |\n|---|---|\n| Eve | Monday |\n\n```js\nconst a = 1;\n```\n\n```mermaid\ngraph TD; A-->B\n```";

test("an answer with bold, a list, a table, code and a diagram shows none of its signs", async () => {
  const sample = createSampleData();
  const { room } = await boot({ data: { ...sample.data } });
  const s = room.state;
  const said = s.view!.messages.find((m) => m.k === "m" && m.by !== s.me);
  assert.ok(said && said.k === "m");
  const n = msgView(s, { ...said, text: ANSWER }, null);
  const tags = (t: string) => findAll(n, (v) => v.tag === t).map(textOf);
  assert.deepEqual(tags("strong"), ["Two"]);
  assert.deepEqual(tags("li"), ["first", "second"]);
  assert.deepEqual(tags("td"), ["Eve", "Monday"]);
  assert.deepEqual(tags("code"), ["const a = 1;", "graph TD; A-->B"]);
  assert.equal(findAll(n, (v) => v.draw?.kind === "own").length, 1);
  assert.doesNotMatch(textOf(n), /\*\*|\|---|```/);
});
