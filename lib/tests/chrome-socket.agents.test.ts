// The person opens their own Chrome to their agents from the extension, over its own socket: this Space only, this socket only (lib/chrome-socket.ts "agents.open").
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeSocket } from "../chrome-socket.ts";
import type { SocketPeer } from "../chrome-socket.ts";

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
  return { sent, say: (m: unknown) => onMsg(JSON.stringify(m), false) };
}
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond());
}

test("agents.open opens this extension's Chrome to the agents of its own Space and nobody else's; agents.close shuts it; sessionOf says whom it is", async () => {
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
  assert.deepEqual(socket.sessionOf("usr_a"), { person: "usr_a", space: "spc_1" });
  assert.equal(socket.sessionOf("usr_nobody"), null);
  assert.equal(socket.bridgeOf("usr_a")!.opened, null, "closed until the person opens it");
  // the person's own switch, naming a Space of someone else's changes nothing: it is always this socket's own Space
  a.say({ id: "r1", type: "bridge", op: "agents.open", input: { spaces: ["spc_other"] } });
  await until(() => a.sent.some((m) => m["id"] === "r1"));
  assert.deepEqual(a.sent.find((m) => m["id"] === "r1"), { id: "r1", ok: true, output: { spaces: ["spc_1"] } });
  assert.deepEqual(socket.bridgeOf("usr_a")!.opened, { spaces: ["spc_1"], mode: "personal" });
  assert.equal(socket.bridgeOf("usr_b")!.opened, null, "another person's Chrome stays closed");
  assert.ok(a.sent.some((m) => m["type"] === "agent.optin"), "the extension is told");
  a.say({ id: "r1s", type: "bridge", op: "agents.state", input: {} });
  b.say({ id: "r1t", type: "bridge", op: "agents.state", input: {} });
  await until(() => a.sent.some((m) => m["id"] === "r1s") && b.sent.some((m) => m["id"] === "r1t"));
  assert.deepEqual(a.sent.find((m) => m["id"] === "r1s"), { id: "r1s", ok: true, output: { open: true, spaces: ["spc_1"] } });
  assert.deepEqual(b.sent.find((m) => m["id"] === "r1t"), { id: "r1t", ok: true, output: { open: false, spaces: [] } }, "the other person's Chrome reads closed");
  a.say({ id: "r2", type: "bridge", op: "agents.close", input: {} });
  await until(() => a.sent.some((m) => m["id"] === "r2"));
  assert.deepEqual(socket.bridgeOf("usr_a")!.opened?.spaces, []);
  a.say({ id: "r3", type: "bridge", op: "agents.state", input: {} });
  await until(() => a.sent.some((m) => m["id"] === "r3"));
  assert.deepEqual((a.sent.find((m) => m["id"] === "r3") as { output: unknown }).output, { open: false, spaces: [] });
  // the same person on a new socket (the worker restarted) starts closed: nothing was kept
  const again = connect(socket, "a");
  await until(() => again.sent.some((m) => m["type"] === "ready"));
  again.say({ id: "r4", type: "bridge", op: "agents.state", input: {} });
  await until(() => again.sent.some((m) => m["id"] === "r4"));
  assert.deepEqual((again.sent.find((m) => m["id"] === "r4") as { output: unknown }).output, { open: false, spaces: [] });
});
