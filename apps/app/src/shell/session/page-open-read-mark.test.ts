// The chat page open may mark read only up to the last message the page actually fetched to show.
import test from "node:test";
import assert from "node:assert/strict";
import { startPageOpen } from "./page-open.ts";

type Fetch = typeof fetch;
const realFetch = globalThis.fetch;

test("opening a chat marks it read only up to the last message the page fetched", async () => {
  const bodies: { cap: string; input: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const cap = u.pathname === "/sync/v1/ticket" ? "ticket" : u.pathname.slice(4).split("/").join(".");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    bodies.push({ cap, input: body });
    const data =
      cap === "home.page"
        ? {
            answers: [
              {
                cap: "chat.messages.list",
                input: { threadId: "thr_1", limit: 80 },
                data: {
                  messages: [
                    { messageId: "msg_1", threadSeq: 4 },
                    { messageId: "msg_2", threadSeq: 9 },
                  ],
                  hasMore: false,
                },
              },
            ],
          }
        : cap === "home.opened"
          ? { ok: true, threadId: "thr_1" }
          : cap === "ticket"
            ? { ticket: "tk" }
            : {};
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as Fetch;
  try {
    const open = startPageOpen({ baseUrl: "http://mark.test", token: "t", pathname: "/v2/c/thr_1" });
    assert.ok(open);
    await open.answers;
    open.pass();
    assert.equal(await open.opened, "thr_1");
    await open.touch;
    const opened = bodies.find((b) => b.cap === "home.opened");
    assert.deepEqual(opened?.input, { threadId: "thr_1", upto: 9 });
    assert.equal(open.markedUpto, 9);
  } finally {
    globalThis.fetch = realFetch;
  }
});
