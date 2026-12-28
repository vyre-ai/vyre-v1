import assert from "node:assert/strict";
import test from "node:test";
import { keep, keepIn, resend, unsent, forget, letGo, takeOld } from "./outbox.ts";
import { PICKED } from "../../../lib/choices.ts";
import type { Unsent } from "./outbox.ts";
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const e = (key: string, text: string, at = 1000): Unsent => ({ key, me: "u", thread: "t", text, at, offline: true });
const gate = () => { let go = () => {}; const p = new Promise<void>((r) => (go = r)); return { p, go }; };
test("two overlapping retries keep the order", async () => {
  keepIn(mem()); keep(e("a", "first")); keep(e("b", "second"));
  const g = gate(); const got: string[] = [];
  const post = async (x: Unsent) => { if (x.key === "a") await g.p; got.push(x.key); return true; };
  const one = resend("u", 2000, post); const two = resend("u", 2000, post);
  await two; g.go(); await one;
  assert.deepEqual(got, ["a", "b"]);
});
test("a yes already dealt with does not come back", async () => {
  keepIn(mem()); keep(e("a", "first")); keep(e("y", "Yes"));
  const g = gate();
  const post = async (x: Unsent) => { if (x.key === "a") await g.p; return true; };
  const one = resend("u", 2000, post); await resend("u", 2000, post);
  assert.deepEqual(takeOld("t", "u", 2000), ["Yes"]);
  forget("y"); g.go(); await one;
  assert.deepEqual(takeOld("t", "u", 2000), []);
});
test("a refused message does not hold up a message for another chat, and the next in its own chat waits", async () => {
  keepIn(mem());
  keep({ key: "a", me: "u", thread: "t1", text: "first", at: 1000, offline: true });
  keep({ key: "b", me: "u", thread: "t1", text: "second", at: 1001, offline: true });
  keep({ key: "c", me: "u", thread: "t2", text: "third", at: 1002, offline: true });
  const got: string[] = [];
  const post = async (x: Unsent) => {
    if (x.key === "a") throw Object.assign(new Error("no"), { code: "validation.bad" });
    got.push(x.key);
    return true;
  };
  await resend("u", 2000, post);
  assert.deepEqual(got, ["c"]);
  assert.deepEqual(takeOld("t1", "u", 2000), ["first"]);
  assert.deepEqual(unsent("t1", "u").map((x) => x.text), ["second"]);
  assert.equal(unsent("t2", "u").length, 0);
});
test("a refused message keeps blocking the next in its chat on later tries, until the person removes it", async () => {
  keepIn(mem());
  keep({ key: "a", me: "u", thread: "t1", text: "first", at: 1000, offline: true });
  keep({ key: "b", me: "u", thread: "t1", text: "second", at: 1001, offline: true });
  keep({ key: "c", me: "u", thread: "t2", text: "third", at: 1002, offline: true });
  const got: string[] = [];
  const post = async (x: Unsent) => {
    if (x.key === "a") throw Object.assign(new Error("no"), { code: "validation.bad" });
    got.push(x.key);
    return true;
  };
  await resend("u", 2000, post);
  await resend("u", 2000, post);
  assert.deepEqual(got, ["c"]);
  assert.deepEqual(takeOld("t1", "u", 2000), ["first"]);
  assert.deepEqual(unsent("t1", "u").map((x) => x.text), ["second"]);
  forget("a");
  await resend("u", 2000, post);
  assert.deepEqual(got, ["c", "b"]);
  assert.equal(unsent("t1", "u").length, 0);
});
test("a refused pressed option keeps blocking the next in its chat after it is kept again", async () => {
  keepIn(mem());
  keep({ key: PICKED + "a", me: "u", thread: "t1", text: "Use Postgres", at: 1000, offline: true });
  keep({ key: "b", me: "u", thread: "t1", text: "second", at: 1001, offline: true });
  keep({ key: "c", me: "u", thread: "t2", text: "third", at: 1002, offline: true });
  const got: string[] = [];
  const post = async (x: Unsent) => {
    if (x.text === "Use Postgres") throw Object.assign(new Error("no"), { code: "validation.bad" });
    got.push(x.key);
    return true;
  };
  await resend("u", 2000, post);
  await resend("u", 2000, post);
  assert.deepEqual(got, ["c"]);
  assert.deepEqual(takeOld("t1", "u", 2000), ["Use Postgres"]);
  assert.deepEqual(unsent("t1", "u").map((x) => x.text), ["second"]);
  letGo("t1", "u");
  await resend("u", 2000, post);
  assert.deepEqual(got, ["c", "b"]);
});
test("a message for a chat that was never made does not hold up another chat", async () => {
  keepIn(mem());
  keep({ key: "m", me: "u", thread: "", project: "p1", text: "hello", at: 1000, offline: true });
  keep({ key: "n", me: "u", thread: "t2", text: "next", at: 1001, offline: true });
  const got: string[] = [];
  const post = async (x: Unsent) => {
    if (!x.thread) return false;
    got.push(x.key);
    return true;
  };
  await resend("u", 2000, post);
  assert.deepEqual(got, ["n"]);
  assert.deepEqual(unsent("", "u").map((x) => x.text), ["hello"]);
});
test("one failing in the middle keeps the order for the next try", async () => {
  keepIn(mem()); keep(e("a", "first")); keep(e("b", "second"));
  let down = true; const got: string[] = [];
  const post = async (x: Unsent) => { if (down) { down = false; throw Object.assign(new Error("x"), { code: "network" }); } got.push(x.key); return true; };
  await resend("u", 2000, post); await resend("u", 2000, post);
  assert.equal(unsent("t", "u").length, 0);
  assert.deepEqual(got, ["a", "b"]);
});
