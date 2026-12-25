// No screen may show the words a server wrote for a developer: the caller hands every screen a sentence a person can act on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CapError, createCapCaller, type RouteRow } from "./index.ts";

const routes = async (): Promise<readonly RouteRow[]> => [
  { method: "GET", path: "/v1/agents", cap: "agents.list", v: 1, effects: "read" },
];
const caller = (fetch: () => Promise<Response>) =>
  createCapCaller({
    baseUrl: "http://s",
    token: () => "t",
    routes,
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
const failed = async (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => assert.fail("expected a failure"),
    (e: Error) => e,
  );
const plain = (m: string): void => {
  assert.doesNotMatch(m, /endpoint|capability|fetch/i);
  assert.match(m, /Space/);
};

test("a Space that lacks what the app asks for says the versions differ, not the server's words", async () => {
  const old = caller(
    async () =>
      new Response(
        JSON.stringify({
          error: { code: "validation.unknown_capability", message: "There is no such endpoint.", traceId: "a" },
        }),
        { status: 404, headers: { "content-type": "application/json" } },
      ),
  );
  const e = await failed(old("agents.list"));
  assert.ok(e instanceof CapError && e.code === "validation.unknown_capability" && e.traceId === "a");
  plain(e.message);
  assert.match(e.message, /Update/);
});

test("something the app itself has no address for says the same", async () => {
  const e = await failed(caller(async () => new Response("{}"))("nothing.here"));
  plain(e.message);
  assert.match(e.message, /Update/);
});

test("a Space that cannot be reached is said in words, and is still known as a network failure", async () => {
  const down = new TypeError("Failed to fetch");
  const e = await failed(caller(async () => Promise.reject(down))("agents.list"));
  assert.ok(e instanceof TypeError);
  assert.equal(e.cause, down);
  plain(e.message);
});
