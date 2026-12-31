// Connect a terminal: the window makes one daemon code, shows the command and the code, and says so when it cannot.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press, textOf } from "../../onboarding/test-dom.ts";
import { ConnectTerminal } from "./ConnectTerminal.tsx";

async function open(answers: Array<unknown>) {
  installDom();
  const calls: Array<[string, Record<string, unknown>]> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push([cap, input as Record<string, unknown>]);
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return a;
  };
  const r = createRoot();
  await act(async () => {
    r.render(<ConnectTerminal call={call} clock={() => ({ now: 1 })} address="https://alex.vyre.run" onClose={() => undefined} />);
  });
  await flush();
  return { calls, root: r.container as never, close: () => act(async () => r.unmount()) };
}

test("one code is made for a terminal, shown beside the command to run", async () => {
  const t = await open([{ code: "ABCD-EFGH", expiresAt: 1 }]);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0]![0], "identity.pair_create");
  assert.equal(t.calls[0]![1]["purpose"], "daemon");
  assert.match(textOf(t.root), /vyre login\s+alex\.vyre\.run/);
  assert.match(textOf(t.root), /ABCD-EFGH/);
  await t.close();
});

test("when no code can be made the window says so, and Try again asks again", async () => {
  const t = await open([new Error("gone"), { code: "WXYZ-2345" }]);
  assert.match(textOf(t.root), /Could not make a code/);
  await press(find(t.root, "terminal-again"));
  await flush();
  assert.match(textOf(t.root), /WXYZ-2345/);
  assert.notEqual(t.calls[0]![1]["idempotencyKey"], t.calls[1]![1]["idempotencyKey"]);
  await t.close();
});
