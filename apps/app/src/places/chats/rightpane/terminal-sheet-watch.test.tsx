// Taking the keyboard is off in rc.28 (re-sent keys are not idempotent yet): the sheet is a watching view. No Take over, no bar of who is typing; the screen, the name and Close stay, and so do the ended state.
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { TerminalSheet } from "./TerminalSheet.tsx";
import { terminalBar } from "./work-model.ts";

const SCREEN = { text: "$ ", cols: 80, rows: 24, cursor: { x: 2, y: 0 }, history: 0, hidden: false };
const data = {
  call: async (cap: string) => (cap === "terminal.capture" ? SCREEN : {}),
  connection: { get: () => "online", subscribe: () => () => undefined },
  nav: { openTerminal() {}, closeTab() {} },
} as never;
// every sheet a test draws is taken down when it ends: a drawn screen is read again and again, and the file would never exit
const roots: Array<ReturnType<typeof createRoot>> = [];
const root_ = (): ReturnType<typeof createRoot> => (roots.push(createRoot()), roots[roots.length - 1]!);
const unmountAll = async (): Promise<void> => {
  for (const r of roots.splice(0)) await act(async () => r.unmount());
};
const sessions = [{ name: "agent", terminalId: "trm_1", state: "idle", owner: { kind: "agent" } }] as never;

test("with take-over off the sheet has no Take over control and no 'Nobody is typing' bar", async () => {
  const off = installDom();
  try {
    const root = await mount(root_,
      <TerminalSheet
        data={data}
        agentName="Desk"
        asleep={false}
        watchOnly
        sessions={sessions}
        start="trm_1"
        onClose={() => undefined}
      />,
    );
    await flush();
    const t = textOf(root);
    assert.ok(find(root, "terminal-popup"), "the sheet is there");
    assert.equal(find(root, "terminal-take"), null);
    assert.equal(find(root, "terminal-give"), null);
    assert.equal(find(root, "terminal-popup-bar"), null);
    assert.ok(!/Take over|Nobody is typing|is typing|keyboard/.test(t), t);
    assert.ok(find(root, "terminal-popup-close"), "Close stays");
  } finally {
    await unmountAll();
    off();
  }
});

test("before the workspace answer has loaded the sheet only watches: the default is no Take over, and it appears only when the answer says take-over is on", async () => {
  const off = installDom();
  try {
    const unknown = await mount(root_,
      <TerminalSheet
        data={data}
        agentName="Desk"
        asleep={false}
        sessions={sessions}
        start="trm_1"
        onClose={() => undefined}
      />,
    );
    await flush();
    assert.equal(find(unknown, "terminal-take"), null, "no Take over before the answer");
    assert.equal(find(unknown, "terminal-popup-bar"), null);
    const on = await mount(root_,
      <TerminalSheet
        data={data}
        agentName="Desk"
        asleep={false}
        watchOnly={false}
        sessions={sessions}
        start="trm_1"
        onClose={() => undefined}
      />,
    );
    await flush();
    assert.ok(find(on, "terminal-take"), "Take over when the answer says it is on");
  } finally {
    await unmountAll();
    off();
  }
});

test("with take-over off the ended and the reconnecting states keep their bar", () => {
  const base = {
    agentName: "Desk",
    known: true,
    asleep: false,
    ready: true,
    mine: false,
    asking: false,
    hidden: false,
    watchOnly: true,
  };
  assert.deepEqual(terminalBar({ ...base, online: true, state: "exited" }).action, "newtab");
  assert.equal(terminalBar({ ...base, online: false, state: "idle" }).title, "Reconnecting");
  assert.deepEqual(terminalBar({ ...base, online: true, state: "idle" }), { title: "", action: null, tone: "quiet" });
});

test("the opened terminal's header says its folder (the list row does not)", async () => {
  const off = installDom();
  try {
    const live = [
      { name: "agent", terminalId: "trm_1", state: "idle", cwd: "/home/agent/portal", owner: { kind: "agent" } },
    ] as never;
    const root = await mount(root_,
      <TerminalSheet
        data={data}
        agentName="Desk"
        asleep={false}
        watchOnly
        sessions={live}
        start="trm_1"
        onClose={() => undefined}
      />,
    );
    await flush();
    assert.ok(textOf(find(root, "terminal-popup") as never).includes("/home/agent/portal"));
  } finally {
    await unmountAll();
    off();
  }
});

const sheet = (extra: Record<string, unknown>) => (
  <TerminalSheet
    data={data}
    agentName="Desk"
    asleep={false}
    sessions={sessions}
    start="trm_1"
    me="usr_me"
    onClose={() => undefined}
    {...extra}
  />
);
test("Return takes the keyboard and a letter shows the hint, also when the answer that take-over is on comes after the sheet opened", async () => {
  const off = installDom();
  try {
    const asked: string[] = [];
    const d = { ...(data as object), call: async (cap: string) => (asked.push(cap), cap === "terminal.capture" ? SCREEN : {}) };
    // the test page has no events of its own: it keeps the key listeners that are on it now
    const keys = new Set<(e: unknown) => void>();
    const doc = globalThis.document as unknown as Record<string, unknown>;
    doc["addEventListener"] = (n: string, f: (e: unknown) => void) => void (n === "keydown" && keys.add(f));
    doc["removeEventListener"] = (_n: string, f: (e: unknown) => void) => void keys.delete(f);
    const key = (k: string): void => {
      for (const f of [...keys]) f({ key: k, preventDefault() {}, stopPropagation() {} });
    };
    let answer: () => void = () => undefined;
    const Late = (): ReactElement => {
      const [on, setOn] = useState(false);
      answer = () => setOn(true);
      return sheet({ data: d, watchOnly: !on });
    };
    const root = await mount(root_, <Late />);
    await flush();
    await act(async () => answer());
    await flush();
    await act(async () => key("a"));
    assert.match(textOf(find(root, "terminal-popup-bar")), /Press Take over to type/);
    assert.equal(asked.includes("terminal.take_over"), false, "a letter only hints");
    await act(async () => key("Enter"));
    await flush();
    assert.ok(asked.includes("terminal.take_over"), "Return takes it");
    assert.match(textOf(find(root, "terminal-popup-bar")), /You have the keyboard/);
  } finally {
    await unmountAll();
    off();
  }
});

test("the keyboard you just took stays yours until the list had time to say so: six seconds without news do not say it went back", async () => {
  const off = installDom();
  const real = globalThis.setTimeout;
  const waiting: Array<{ f: () => void; ms: number }> = [];
  try {
    const root = await mount(root_, sheet({ watchOnly: false }));
    await flush();
    globalThis.setTimeout = ((f: () => void, ms = 0, ...a: unknown[]) => {
      if (ms < 2000) return real(f, ms, ...a);
      waiting.push({ f, ms });
      return real(() => undefined, 0);
    }) as never;
    await press(find(root, "terminal-take"));
    await flush();
    const pass = async (ms: number): Promise<void> => {
      await act(async () => {
        for (const w of waiting.filter((x) => x.ms <= ms)) w.f();
      });
      await flush();
    };
    assert.match(textOf(find(root, "terminal-popup-bar")), /You have the keyboard/);
    await pass(6000);
    assert.match(textOf(find(root, "terminal-popup-bar")), /You have the keyboard/);
    await pass(60_000);
    assert.match(textOf(find(root, "terminal-popup-bar")), /went back to Desk/, "it does not stay yours for ever");
  } finally {
    globalThis.setTimeout = real;
    await unmountAll();
    off();
  }
});
