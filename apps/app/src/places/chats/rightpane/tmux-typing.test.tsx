// The terminal screen with a slow server (ticket 611): the person's letters are on the screen before the server has answered them.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { TmuxScreen, xtermLoader } from "./TmuxScreen.tsx";

xtermLoader.load = null;
const meta = { cols: 80, rows: 24, history: 0, hidden: false };

class Socket {
  static last: Socket;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor() {
    Socket.last = this;
  }
  send(): void {}
  close(): void {}
  say(m: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

test("the letters typed show while the keys are still on their way", async () => {
  const restore = installDom();
  const g = globalThis as Record<string, unknown>;
  const had = g["WebSocket"];
  g["WebSocket"] = Socket;
  try {
    const call = (cap: string): Promise<unknown> =>
      cap === "terminal.stream" ? Promise.resolve({ ws: "/w", ticket: "t" }) : new Promise(() => undefined);
    const seat = { get: async () => ({ lease: "l", seq: 1 }), advance: () => undefined, reset: () => undefined };
    const root = await mount(
      createRoot,
      <TmuxScreen call={call} terminalId="trm_1" keys seat={seat} spaceUrl="http://s" />,
    );
    await flush();
    const screen = () => textOf(find(root, "terminal-screen"));
    const press = async (key: string) => {
      (find(root, "terminal-screen").props["onKeyDown"] as (e: unknown) => void)({
        key,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      });
      await flush();
    };
    Socket.last.say({ t: "screen", rev: 1, text: "$", cursor: { x: 2, y: 0 }, ...meta });
    await flush();
    await press("g");
    Socket.last.say({ t: "screen", rev: 2, text: "$ g", cursor: { x: 3, y: 0 }, ...meta });
    await flush();
    await press("i");
    await press("t");
    // (the colours split a line into pieces, which this reader joins with a space)
    assert.match(screen(), /\$ g ?it/);
  } finally {
    if (had === undefined) delete g["WebSocket"];
    else g["WebSocket"] = had;
    restore();
  }
});
