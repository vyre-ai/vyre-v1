// A computer that sleeps and wakes: its link to the relay is dead without knowing it, or waiting minutes to try again, and a phone hears "asleep" until it is back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { realClock } from "../kernel/src/clock/index.ts";
import { startRelayBox } from "../host/src/seams/relay.ts";

/** A relay as the computer sees it: one socket per dial, which answers while `net.on`. */
function relay() {
  const net = { on: true, frozen: false, dials: [] };
  class Socket {
    readyState = 0;
    constructor() {
      net.dials.push({ at: Date.now(), socket: this });
      setTimeout(() => {
        if (!net.on) return this.onerror?.({});
        this.readyState = 1;
        this.hear({ t: "challenge", n: "AAAA" });
      }, 1);
    }
    hear(m) {
      this.onmessage?.({ data: typeof m === "string" ? m : JSON.stringify(m) });
    }
    send(raw) {
      if (this.dead) return;
      if (raw === "ping") return void setTimeout(() => this.dead || this.hear("pong"), 1);
      if (JSON.parse(raw).t === "auth") this.hear({ t: "ready", ticket: "t", waiting: [] });
    }
    /** as a real one on a dead line: it says it is closed much later, if ever */
    close() {
      this.readyState = 2;
    }
  }
  return { net, Socket };
}
const until = async (what, ms = 8000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("it never came");
    await new Promise((r) => setTimeout(r, 10));
  }
};

function computer(t) {
  const { net, Socket } = relay();
  let slept = 0;
  const states = [];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wake-"));
  // the look for an answer after a sleep comes sooner here, and says when it has looked
  let looked = 0;
  const setTimer = (ms, fn) => realClock.setTimer(ms / 20, () => (fn(), looked++));
  const box = startRelayBox({
    relayUrl: "ws://relay.test",
    dataDir,
    localPort: () => 1,
    onState: (s) => states.push(s.state),
    WebSocket: Socket,
    clock: { ...realClock, now: () => realClock.now() + slept, setTimer },
    lookMs: 50,
  });
  t.after(async () => {
    await box.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { net, states, looked: () => looked, sleep: () => void (slept += 3_600_000) };
}

test("a link that died in the sleep is dialled again within seconds, not at the third missed ping", async (t) => {
  const c = computer(t);
  await until(() => c.states.at(-1) === "healthy");
  c.net.dials[0].socket.dead = true;
  const woke = Date.now();
  c.sleep();
  await until(() => c.net.dials.length === 2);
  assert.ok(Date.now() - woke < 6000, "the pings alone take a minute");
  await until(() => c.states.at(-1) === "healthy");
});

test("a link that lived through it is kept", async (t) => {
  const c = computer(t);
  await until(() => c.states.at(-1) === "healthy");
  c.sleep();
  await until(() => c.looked() === 1);
  assert.equal(c.net.dials.length, 1);
  assert.ok(!c.states.includes("down"));
});

test("a wait that had grown is not waited out", async (t) => {
  const c = computer(t);
  c.net.on = false;
  // 1, 2, 4 seconds: the fourth dial would come 8 seconds after the third
  await until(() => c.net.dials.length === 3, 9000);
  await until(() => c.states.filter((s) => s === "down").length === 3);
  c.net.on = true;
  const woke = Date.now();
  c.sleep();
  await until(() => c.net.dials.length === 4);
  assert.ok(Date.now() - woke < 1000);
  await until(() => c.states.at(-1) === "healthy");
});
