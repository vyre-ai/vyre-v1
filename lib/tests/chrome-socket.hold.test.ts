// The Space tells an extension which Gate hold its agent's ask for a card became (agent.hold), and only the extension of the person whose card it is.
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeSocket } from "../chrome-socket.ts";
import type { SocketPeer } from "../chrome-socket.ts";
import { createSocketRoute } from "../personal-chrome-socket.ts";

function connect(socket: ReturnType<typeof createChromeSocket>, token: string) {
  const sent: Array<Record<string, unknown>> = [];
  let onMsg: (d: { toString(): string }, binary: boolean) => void = () => undefined;
  const peer: SocketPeer = {
    send(t) {
      sent.push(JSON.parse(t));
      return true;
    },
    close() {},
    onMessage(f) {
      onMsg = f;
    },
    onClose() {},
    get open() {
      return true;
    },
  };
  socket.accept(peer);
  onMsg(JSON.stringify({ type: "hello", token }), false);
  return { sent };
}
const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond());
};

test("agent.hold reaches the extension of the person whose card it is, over the real socket, and nobody else's", async () => {
  const socket = createChromeSocket({
    resolve: (t) => (t === "a" ? { sessionId: "s1", person: "usr_a", device: "d1", space: "spc_1" } : t === "b" ? { sessionId: "s2", person: "usr_b", device: "d2", space: "spc_1" } : null),
    spaceName: () => "S",
    address: () => "https://s.example",
    call: async () => ({}),
    setTimer: () => ({}),
    clearTimer: () => undefined,
    setEvery: () => ({}),
    clearEvery: () => undefined,
  });
  const a = connect(socket, "a");
  const b = connect(socket, "b");
  await until(() => a.sent.some((m) => m["type"] === "ready") && b.sent.some((m) => m["type"] === "ready"));
  const route = createSocketRoute({ bridgeOf: (p) => socket.bridgeOf(p), sessionOf: (p) => socket.sessionOf(p), agentName: async (id) => id });
  route.port.linkHold("usr_a", "hld_ab12", "tsk_1", "hld_gate1");
  await until(() => a.sent.some((m) => m["type"] === "agent.hold"));
  assert.deepEqual(a.sent.find((m) => m["type"] === "agent.hold"), { type: "agent.hold", heldId: "hld_ab12", taskId: "tsk_1", holdId: "hld_gate1" });
  await new Promise((r) => setImmediate(r));
  assert.equal(b.sent.some((m) => m["type"] === "agent.hold"), false, "another person's socket gets nothing");
  route.port.linkHold("usr_nobody", "hld_ab12", "tsk_1", "hld_gate1");
  await new Promise((r) => setImmediate(r));
  assert.equal(b.sent.some((m) => m["type"] === "agent.hold"), false, "a person with no extension reaches no one");
});
