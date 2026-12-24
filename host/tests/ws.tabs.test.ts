// A browser is one device with many tabs: each keeps its own live line. Before this, the second tab threw the first off, which connected again at once, for as long as both were open.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveHub, MAX_WEB_TABS } from "../src/ws.ts";

const hubFor = () =>
  createLiveHub({
    session: () => ({ space: "spc_1", principal: { kind: "person", id: "usr_dana" }, device: "dev_1" }),
  });

/** Open one socket; `closed` answers with the server's reason once it is thrown off. */
async function tab(port: number, query: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/sync/v1/ws?${query}`);
  const state = { reason: null as string | null };
  const closed = new Promise<string>((done) => ws.addEventListener("close", (e) => done((state.reason = e.reason))));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("could not connect")));
  });
  /** A round trip: whatever the server did to this socket before now has arrived. */
  const still = () =>
    new Promise<boolean>((done) => {
      if (state.reason !== null) return done(false);
      ws.addEventListener("message", () => done(true), { once: true });
      void closed.then(() => done(false));
      ws.send(JSON.stringify({ t: "hello", cursor: 0 }));
    });
  return { still, closed, close: () => ws.close() };
}

test("several tabs of one browser stay live side by side", async () => {
  const hub = hubFor();
  const port = await hub.listen();
  try {
    const tabs = [];
    for (let i = 0; i < 5; i++) tabs.push(await tab(port, "deviceClass=web"));
    for (const t of tabs) assert.equal(await t.still(), true);
    for (const t of tabs) t.close();
  } finally {
    await hub.close();
  }
});

test("an app that is not a web page still holds one line per device", async () => {
  const hub = hubFor();
  const port = await hub.listen();
  try {
    const old = await tab(port, "");
    const fresh = await tab(port, "");
    assert.match(await old.closed, /replaced/);
    assert.equal(await fresh.still(), true);
    fresh.close();
  } finally {
    await hub.close();
  }
});

test("past the limit the oldest tab is told there are too many, not that it was replaced", async () => {
  const hub = hubFor();
  const port = await hub.listen();
  try {
    const tabs = [];
    for (let i = 0; i <= MAX_WEB_TABS; i++) tabs.push(await tab(port, "deviceClass=web"));
    assert.equal(await tabs[0]!.closed, "too many open tabs");
    assert.equal(await tabs[1]!.still(), true);
    for (const t of tabs) t.close();
  } finally {
    await hub.close();
  }
});

test("half a letter in a live message is written out whole, so a phone can read the message", async () => {
  const hub = hubFor();
  const port = await hub.listen();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/sync/v1/ws?deviceClass=web`);
  try {
    await new Promise<void>((resolve) => ws.addEventListener("open", () => resolve()));
    const got = new Promise<string>((done) => ws.addEventListener("message", (e) => done(String(e.data))));
    assert.equal(hub.publishTo!("spc_1", ["usr_dana"], { t: "note", text: "Good \ud83d" }), 1);
    const raw = await got;
    assert.doesNotMatch(raw, /\\ud83d/i);
    assert.match(raw, /Good/);
  } finally {
    ws.close();
    await hub.close();
  }
});
