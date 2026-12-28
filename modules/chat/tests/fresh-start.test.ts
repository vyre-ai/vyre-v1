// A fresh start, the chat half: the list of all that goes, and one chat that can not go now does not hold up the others.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostCalls } from "../impl.ts";
import { INTAKE, harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: unknown, input: unknown) => Promise<{ thread: { threadId: string } }>>;
type Clear = (ctx: unknown, i: { before: number; dry?: boolean }) => Promise<{ held: boolean; ids: string[]; left: number }>;
const clear = (hostCalls as unknown as Record<string, Clear>)["chat.fresh_start_clear"]!;
const left = (hostCalls as unknown as Record<string, (ctx: unknown, i: { before: number }) => { left: number }>)["chat.fresh_start_left"]!;
const before = Number.MAX_SAFE_INTEGER;

test("the dry list names every chat and takes none; then a refused chat waits while the others go", async () => {
  let refused = "";
  const hn = harness({
    calls: {
      "files.resolve": (i: Record<string, unknown>) => {
        if (refused && String(i["path"]).includes(refused)) throw new Error("the disk is busy");
        throw Object.assign(new Error("gone"), { error: { code: "validation.not_found" } });
      },
    },
  });
  const ids: string[] = [];
  for (const first of ["one", "two", "three"])
    ids.push((await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], first, idempotencyKey: first })).thread.threadId);
  const threads = (): unknown[] => hn.rows("SELECT id FROM chat_thread").map((r) => r["id"]);
  const dry = await clear(hn.ctx, { before, dry: true });
  assert.deepEqual([...dry.ids].sort(), [...ids].sort());
  assert.equal(left(hn.ctx, { before }).left, 3);
  assert.equal(left(hn.ctx, { before: 0 }).left, 0, "what is younger than the press is not counted");
  assert.equal(threads().length, 3, "neither look takes anything");
  refused = [...ids].sort()[0]!;
  assert.equal((await clear(hn.ctx, { before })).left, 1);
  assert.deepEqual(threads(), [refused]);
  refused = "";
  assert.equal((await clear(hn.ctx, { before })).left, 0);
  assert.deepEqual(threads(), []);
});
