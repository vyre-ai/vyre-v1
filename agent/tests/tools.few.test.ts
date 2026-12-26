// A session with a short list: fewer tools are shown, and nothing is lost, only found by search.
import test from "node:test";
import assert from "node:assert/strict";
import { ctx, makeSession, thread } from "../src/tools/harness.ts";

const names = (l: readonly { name: string }[]): string[] => l.map((t) => t.name).sort();

test("a short list shows only those tools, and every other one is still there to search", () => {
  const s = makeSession({});
  const base = ctx({ thread: thread({ threadId: "thr_few" }) });
  const full = s.session.toolsFor(base);
  const few = new Set(["tool_search", "files_read"]);
  const short = s.session.toolsFor({ ...base, few });
  assert.deepEqual(names(short.listed), ["files_read", "tool_search"]);
  assert.deepEqual(names([...short.listed, ...short.searchable]), names([...full.listed, ...full.searchable]));
});

test("with a short list, a search says how to call what it found; without one it says nothing", async () => {
  const s = makeSession({});
  const base = ctx({ thread: thread({ threadId: "thr_how" }), turnId: "turn_a" });
  const hint = async (c: typeof base): Promise<string | undefined> => {
    const out = await s.session.call(c, "tool_search", { query: "read a file" });
    assert.equal(out.kind, "result");
    return (out as unknown as { result: { content: { data: { hint?: string } } } }).result.content.data.hint;
  };
  assert.match((await hint({ ...base, few: new Set(["tool_search"]) })) ?? "", /use_tool/);
  assert.equal(await hint({ ...base, turnId: "turn_b" }), undefined);
});
