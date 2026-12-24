// A program waits for work on a booted Space over real HTTP: its person mentions it and the open call answers with the job; a program that hung up loses nothing.
import assert from "node:assert/strict";
import http from "node:http";
import { expectStatus } from "../golden/steps/02-space.ts";
import { boundServer } from "../modules/mcp/projections.ts";
import { Client, signIn, withOutsideSpace as withSpace } from "./support/outside-client.ts";

const until = async (what: string, f: () => Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 200; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(what);
};

withSpace(
  "a program on the line gets its person's mention at once; one that hung up loses nothing",
  async (s, owner, mcp) => {
    const c = new Client(mcp);
    const { agentId } = await signIn(s, c, owner);
    const threadId = expectStatus(
      await s.call("chat.start", owner, { kind: "chat", agentIds: [agentId], idempotencyKey: "w-chat" }),
      200,
      "chat.start",
    ).thread.threadId as string;
    const mention = async (body: string): Promise<void> => {
      expectStatus(
        await s.call("chat.post", owner, {
          threadId,
          body: `@Claude Code ${body}`,
          mentions: [{ kind: "agent", id: agentId }],
          idempotencyKey: body,
        }),
        200,
        "chat.post",
      );
      await s.d.hooks?.pump?.();
    };

    let answered = false;
    const line = c.tool("agents_next", { wait: true }).then((r) => {
      answered = true;
      return r.json.result.structuredContent.data.job;
    });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(answered, false, "the call is still open");
    const at = Date.now();
    await mention("first");
    const job = await line;
    assert.match(job.text, /first/);
    assert.equal(job.threadId, threadId);
    assert.ok(Date.now() - at < 10_000, "well before the wait would have ended by itself");

    // hang up while waiting, then a mention: the next call still finds it
    const u = new URL(mcp);
    const req = http.request({
      host: u.hostname,
      port: u.port,
      path: u.pathname,
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${c.token}` },
    });
    req.on("error", () => undefined);
    req.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "agents_next", arguments: { wait: true } },
      }),
    );
    await new Promise((r) => setTimeout(r, 500));
    req.destroy();
    await new Promise((r) => setTimeout(r, 200));
    await mention("second");
    let text = "";
    await until("the second mention is still there", async () => {
      text = (await c.tool("agents_next")).json.result.structuredContent.data.job?.text ?? "";
      return text !== "";
    });
    assert.match(text, /second/);
  },
);

/** Open agents_next with wait over real HTTP. */
function openLine(
  mcp: string,
  token: string,
  id: number,
): { hangUp: () => void; body: () => string; ended: Promise<void> } {
  const u = new URL(mcp);
  let body = "";
  let done: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => (done = resolve));
  const req = http.request(
    {
      host: u.hostname,
      port: u.port,
      path: u.pathname,
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    },
    (res) => {
      res.on("data", (d) => (body += String(d)));
      res.on("close", done);
    },
  );
  req.on("error", done);
  req.end(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "agents_next", arguments: { wait: true } },
    }),
  );
  return { hangUp: () => void req.destroy(), body: () => body, ended };
}

withSpace("a person is suspended while their app waits: the open call gives no job", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, s.signedIn("usr_noah"));
  const line = openLine(mcp, c.token, 1);
  await until("it is on the line", async () => (boundServer()?.jobQueued(agentId) ?? 0) === 1);
  expectStatus(await s.call("members.suspend", owner, { personId: "usr_noah" }), 200, "suspend");
  s.d.db!.run(
    `INSERT INTO agents_outside_jobs (id, agentId, kind, "from", title, text, queuedAt) VALUES ('ojb_late', ?, 'answer', 'usr_noah', 't', 'not for them', 1)`,
    agentId,
  );
  boundServer()?.jobQueued(agentId);
  await line.ended;
  assert.doesNotMatch(line.body(), /not for them/);
  const row = s.d.db!.all("SELECT takenAt FROM agents_outside_jobs WHERE id = 'ojb_late'")[0] as { takenAt: unknown };
  assert.equal(row.takenAt, null);
});
