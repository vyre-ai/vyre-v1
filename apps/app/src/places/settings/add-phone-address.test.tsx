// Add your iPhone on a Space that runs only on this computer: the computer gets an address for the phone by itself, and the code carries it.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press, textOf } from "../../onboarding/test-dom.ts";
import { ASK_FIRST, makePhoneAddress, NO_NETWORK } from "../../onboarding/phone-address.ts";
import { AddPhone } from "./AddPhone.tsx";

const KEY = "k".repeat(43);
const LOCAL = "http://127.0.0.1:4310";
const at = (name: string, online = true) => ({
  state: "claimed",
  url: `https://${name}.vyre.run`,
  link: `https://${name}.vyre.run/#box=${KEY}`,
  online,
});

/** A computer whose answers to network.phone come from a list; the last one stays. */
function computer(answers: Array<Record<string, unknown> | Error>) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push([cap, input as Record<string, unknown>]);
    if (cap === "network.phone") {
      const a = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (a instanceof Error) throw a;
      return a;
    }
    if (cap === "network.phone_claim") return { state: "claiming" };
    return { scanId: "scn_1", secret: "s".repeat(43), expiresAt: Date.now() + 60_000, state: "waiting" };
  };
  return { call, calls, answers, count: (cap: string) => calls.filter(([c]) => c === cap).length };
}
const clock = () => {
  let t = 0;
  return { now: () => t, wait: async (ms: number) => void (t += ms), open: () => true };
};

test("a computer with no address is given one without a name to choose, once", async () => {
  const c = computer([
    { state: "none", online: false },
    { state: "claiming", online: false },
    { state: "claiming", online: false },
    at("quiet-maple-4821", false),
    at("quiet-maple-4821"),
  ]);
  assert.deepEqual(await makePhoneAddress(c.call, clock()), { url: "https://quiet-maple-4821.vyre.run", boxKey: KEY });
  const claims = c.calls.filter(([cap]) => cap === "network.phone_claim");
  assert.equal(claims.length, 1);
  assert.deepEqual(Object.keys(claims[0]![1]), ["idempotencyKey"], "no name and no nickname: both are public");
});

test("an address that is there is used, and one that is being made is waited for", async () => {
  const has = computer([at("alex")]);
  assert.deepEqual(await makePhoneAddress(has.call, clock()), { url: "https://alex.vyre.run", boxKey: KEY });
  assert.equal(has.count("network.phone_claim"), 0);
  const making = computer([{ state: "claiming", online: false }, at("alex")]);
  await makePhoneAddress(making.call, clock());
  assert.equal(making.count("network.phone_claim"), 0);
  // the last try failed: this is a new one
  const failed = computer([
    { state: "failed", detail: "old", online: false },
    { state: "claiming", online: false },
    at("alex"),
  ]);
  assert.deepEqual(await makePhoneAddress(failed.call, clock()), { url: "https://alex.vyre.run", boxKey: KEY });
  assert.equal(failed.count("network.phone_claim"), 1);
});

test("why there is none is said in words, and it never waits for ever", async () => {
  const say = "Could not get online. Check your connection and try again.";
  assert.equal(
    await makePhoneAddress(
      computer([
        { state: "none", online: false },
        { state: "failed", detail: say, online: false },
      ]).call,
      clock(),
    ),
    say,
  );
  assert.equal(await makePhoneAddress(computer([at("alex", false)]).call, clock()), NO_NETWORK);
  const stuck = clock();
  assert.match(
    String(await makePhoneAddress(computer([{ state: "claiming", online: false }]).call, stuck)),
    /^Could not make a code/,
  );
  assert.ok(stuck.now() < 70_000);
  assert.match(String(await makePhoneAddress(computer([new Error("gone")]).call, clock())), /^Could not make a code/);
});

async function open(c: ReturnType<typeof computer>, address: string) {
  installDom();
  const r = createRoot();
  await act(async () => {
    r.render(<AddPhone call={c.call} address={address} now={Date.now} onClose={() => undefined} />);
  });
  await flush();
  return { root: r.container as never, close: () => act(async () => r.unmount()) };
}

test("a public name is not made by opening the window: it asks first", async () => {
  for (const state of ["none", "failed"]) {
    const c = computer([{ state, online: false }]);
    assert.equal(await makePhoneAddress(c.call, { ...clock(), askFirst: true }), ASK_FIRST);
    const t = await open(c, LOCAL);
    assert.match(textOf(t.root), /public name ending in vyre\.run/);
    assert.equal(c.count("network.phone_claim"), 0);
    assert.equal(c.count("identity.scan_start"), 0);
    await t.close();
  }
});

test("the window says Making a code, and then shows one", async () => {
  const none = { state: "none", online: false };
  const c = computer([none, none, { state: "claiming", online: false }, at("quiet-maple-4821")]);
  const t = await open(c, LOCAL);
  await press(find(t.root, "add-phone-make"));
  assert.match(textOf(t.root), /Making a code/);
  assert.equal(c.count("identity.scan_start"), 0, "no code before there is an address to open");
  for (const end = Date.now() + 8000; c.count("identity.scan_start") === 0 && Date.now() < end; ) await flush();
  await flush();
  assert.equal(c.count("identity.scan_start"), 1);
  assert.match(textOf(t.root), /Scan the code/);
  assert.doesNotMatch(textOf(t.root), /relay|box|channel|claim|this computer only/i);
  await t.close();
});

test("no network: the window says so, and Try again tries again", async () => {
  const say = "Could not get online. Check your connection and try again.";
  const c = computer([
    { state: "none", online: false },
    { state: "failed", detail: say, online: false },
  ]);
  const t = await open(c, LOCAL);
  await press(find(t.root, "add-phone-make"));
  await flush();
  assert.ok(textOf(t.root).includes(say), textOf(t.root));
  assert.equal(c.count("identity.scan_start"), 0);
  c.answers.splice(0, 9, { state: "failed", detail: say, online: false }, at("alex"));
  await press(find(t.root, "add-phone-again"));
  await flush();
  assert.equal(c.count("network.phone_claim"), 2);
  assert.match(textOf(t.root), /Scan the code/);
  await t.close();
});

test("a Space on a server is never given a name, whether it has one or not", async () => {
  for (const answer of [
    { state: "none", online: false },
    { state: "failed", detail: "x", online: false },
    new Error("no"),
    at("larkin"),
  ]) {
    const c = computer([answer]);
    const t = await open(c, "https://acme.example");
    assert.equal(c.count("network.phone_claim"), 0);
    assert.equal(c.count("network.phone"), 1);
    assert.match(textOf(t.root), /Scan the code/);
    await t.close();
  }
});

test("the desktop app, whose own page has no address a phone knows, gets a code for a Space on this computer", async () => {
  const c = computer([at("quiet-maple-4821")]);
  const t = await open(c, "tauri://localhost");
  assert.match(textOf(t.root), /Scan the code/);
  await t.close();
});
