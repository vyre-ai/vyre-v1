// Whoever holds the keyboard of a terminal types without losing a key, also when the list of terminals comes in late or out of order while they type.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press } from "../../../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../../../ui/src/testing/dom.ts";
import { TerminalSheet } from "./TerminalSheet.tsx";

type Row = Record<string, unknown>;
const row = (over: Row = {}): Row => ({
  name: "agent",
  terminalId: "trm_1",
  state: "idle",
  owner: { kind: "agent" },
  ...over,
});
const HELD = [row({ heldBy: "usr_me" })];
const FREE = [row()];

/** Takes the keyboard, then types one letter under each list in turn. Answers every letter that was sent. */
async function typed(lists: Row[][]): Promise<string> {
  const off = installDom();
  const sent: string[] = [];
  let n = 0;
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "terminal.take_over") return { lease: "lse_1", nextSeq: 1 };
    if (cap === "terminal.keys") for (const k of (input as { keys: { text?: string }[] }).keys) sent.push(k.text ?? "");
    if (cap === "terminal.status") return { rows: [{ state: "idle" }] };
    return { text: "$ ", cols: 80, rows: 24, cursor: { x: 2, y: 0 }, history: 0, hidden: false };
  };
  const data = {
    call,
    newKey: () => `k_${++n}`,
    connection: { get: () => "online", subscribe: () => () => undefined },
    nav: { openTerminal() {}, closeTab() {} },
  } as never;
  const sheet = (sessions: Row[]): ReactElement => (
    <TerminalSheet
      data={data}
      agentName="Desk"
      asleep={false}
      watchOnly={false}
      sessions={sessions as never}
      start="trm_1"
      me="usr_me"
      onClose={() => undefined}
    />
  );
  const r = createRoot();
  const root = r.container as unknown as Node;
  const show = async (s: Row[]): Promise<void> => {
    await act(async () => r.render(sheet(s)));
    await flush();
  };
  try {
    await show(FREE);
    await press(find(root, "terminal-take"));
    await flush();
    for (const [i, s] of lists.entries()) {
      await show(s);
      const key = "abcdefgh"[i];
      await act(async () => {
        (find(root, "terminal-screen")?.props["onKeyDown"] as (e: unknown) => void)({
          key,
          preventDefault() {},
          stopPropagation() {},
        });
      });
    }
    await flush();
    await flush();
    return sent.join("");
  } finally {
    await act(async () => r.unmount());
    off();
  }
}

test("every key arrives while the list agrees that you hold the keyboard", async () => {
  assert.equal(await typed([FREE, HELD, HELD]), "abc");
});

test("a list asked before you took the keyboard, and answered after, costs no key", async () => {
  assert.equal(await typed([HELD, FREE, HELD]), "abc");
});

test("once somebody else holds the keyboard, your keys go nowhere", async () => {
  assert.equal(await typed([HELD, [row({ heldBy: "usr_other" })], [row({ heldBy: "usr_other" })]]), "a");
});
