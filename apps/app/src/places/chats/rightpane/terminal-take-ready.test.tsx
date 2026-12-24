// The keyboard is offered only once the terminal has drawn: a terminal that takes whole lines swaps its first screen for the line one a moment after opening, and letters typed before that were lost.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom } from "../../../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../../../ui/src/testing/dom.ts";
import { TerminalSheet } from "./TerminalSheet.tsx";

const sessions = [{ name: "agent", terminalId: "trm_1", state: "idle", owner: { kind: "agent" } }] as never;

test("no Take over and no Return shortcut until the screen has drawn once, then both are there", async () => {
  const off = installDom();
  const calls: string[] = [];
  let draw: (v: unknown) => void = () => undefined;
  const first = new Promise((r) => (draw = r));
  const data = {
    call: async (cap: string) => {
      calls.push(cap);
      if (cap === "terminal.capture") return first;
      if (cap === "terminal.status") return { rows: [{ state: "idle" }] };
      return { lease: "lse_1", nextSeq: 1 };
    },
    newKey: () => "k_1",
    connection: { get: () => "online", subscribe: () => () => undefined },
    nav: { openTerminal() {}, closeTab() {} },
  } as never;
  // the test page has no events of its own: it keeps the key listeners that are on it now
  const keys = new Set<(e: unknown) => void>();
  const doc = globalThis.document as unknown as Record<string, unknown>;
  doc["addEventListener"] = (n: string, f: (e: unknown) => void) => void (n === "keydown" && keys.add(f));
  doc["removeEventListener"] = (_n: string, f: (e: unknown) => void) => void keys.delete(f);
  const r = createRoot();
  const root = r.container as unknown as Node;
  try {
    await act(async () =>
      r.render(
      <TerminalSheet
        data={data}
        agentName="Desk"
        asleep={false}
        watchOnly={false}
        sessions={sessions}
        start="trm_1"
        me="usr_me"
        onClose={() => undefined}
      />,
      ),
    );
    await flush();
    const enter = async (): Promise<void> => {
      await act(async () => {
        for (const f of [...keys]) f({ key: "Enter", preventDefault() {}, stopPropagation() {} });
      });
      await flush();
    };
    assert.ok(find(root, "terminal-take") === null, "not offered while it opens");
    await enter();
    assert.ok(!calls.includes("terminal.take_over"), "Return does not take it either");
    await act(async () => draw({ text: "$ ", cols: 80, rows: 24, cursor: { x: 2, y: 0 }, history: 0, hidden: false }));
    await flush();
    assert.ok(find(root, "terminal-take"), "offered once it has drawn");
  } finally {
    await act(async () => r.unmount());
    off();
  }
});
