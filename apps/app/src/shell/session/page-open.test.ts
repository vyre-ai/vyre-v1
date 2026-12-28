// The page's first reads are shared with the shell, never repeated when a slow lock gate opens it late, and its writes wait for the gate.
import test from "node:test";
import assert from "node:assert/strict";
import { passPageOpen, primePageOpen, startPageOpen } from "./page-open.ts";

type Fetch = typeof fetch;
const realFetch = globalThis.fetch;

function stubFetch(calls: string[]): Fetch {
  return (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    const cap = u.pathname === "/sync/v1/ticket" ? "ticket" : u.pathname.slice(4).split("/").join(".");
    calls.push(cap);
    const data =
      cap === "home.page"
        ? { answers: [{ cap: "files.list", input: {}, data: { items: [] } }] }
        : cap === "home.opened"
          ? { ok: true, threadId: "thr_1" }
          : cap === "ticket"
            ? { ticket: "tk" }
            : cap === "devices.touch"
              ? { back: false }
              : {};
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as Fetch;
}

test("page open reads at once but waits for the gate before marking the chat read or touching the device", async () => {
  const calls: string[] = [];
  globalThis.fetch = stubFetch(calls);
  try {
    const open = startPageOpen({ baseUrl: "http://gate.test", token: "t", pathname: "/v2/c/thr_1" });
    assert.ok(open);
    const [answers, ticket] = await Promise.all([
      open.answers,
      open.ticketFor("http://gate.test", "t"),
    ]);
    assert.equal(answers?.length, 1);
    assert.equal(ticket, "tk");
    assert.equal(calls.filter((c) => c === "home.page").length, 1);
    assert.equal(calls.includes("home.opened"), false, "no read mark before the gate");
    assert.equal(calls.includes("devices.touch"), false, "no last seen before the gate");
    open.pass();
    open.pass();
    assert.equal(await open.opened, "thr_1");
    await open.touch;
    assert.equal(calls.filter((c) => c === "home.opened").length, 1);
    assert.equal(calls.filter((c) => c === "devices.touch").length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the page's first calls are reused however long the lock gate took", async () => {
  const calls: string[] = [];
  globalThis.fetch = stubFetch(calls);
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  try {
    const input = { baseUrl: "http://slow-gate.test", token: "t", pathname: "/v2" };
    const first = primePageOpen(input);
    assert.ok(first);
    await first.answers;
    await first.ticketFor(input.baseUrl, input.token);
    const pages = calls.filter((c) => c === "home.page").length;
    const tickets = calls.filter((c) => c === "ticket").length;
    clock += 31_000;
    const again = primePageOpen(input);
    assert.equal(again, first, "the shell gets the same page open after a slow gate");
    assert.equal(calls.filter((c) => c === "home.page").length, pages, "no second home.page");
    assert.equal(calls.filter((c) => c === "ticket").length, tickets, "no second ticket request");
    first.pass();
    await first.touch;
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
  }
});

test("the gate opens a primed page's writes before the shell draws", async () => {
  const calls: string[] = [];
  globalThis.fetch = stubFetch(calls);
  try {
    const open = primePageOpen({ baseUrl: "http://gate-pass.test", token: "t", pathname: "/v2/c/thr_1" });
    assert.ok(open);
    await open.answers;
    assert.equal(calls.includes("devices.touch"), false, "no last seen before the gate");
    passPageOpen();
    assert.equal(await open.opened, "thr_1");
    await open.touch;
    assert.equal(calls.filter((c) => c === "home.opened").length, 1);
    assert.equal(calls.filter((c) => c === "devices.touch").length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});
