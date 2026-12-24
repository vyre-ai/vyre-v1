// Vyre is stopped in the normal way while an agent is still answering. After the start the message is answered, once and whole; the chat never holds half an answer.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const HALF = "First half of the letter, and then";
const WHOLE = "Here is the whole letter.";
/** What the calls of this test answer; each answers its own part. */
interface Said {
  folder: { id: string };
  provider: { handle: string };
  agent: { agentId: string };
  thread: { threadId: string };
  messages: Array<{ author: { kind: string }; body: string }>;
}
let keys = 0;
const ok = async (d: Daemon, cap: string, input: Record<string, unknown> = {}): Promise<Said> => {
  const r = await call(d, cap, { idempotencyKey: `cut-${cap}-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as Said;
};
const until = async (d: Daemon, what: string, yes: () => boolean | Promise<boolean>): Promise<void> => {
  const end = Date.now() + 30_000;
  while (!(await yes())) {
    assert.ok(Date.now() < end, what);
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};
const frame = (type: string, data: object): Uint8Array =>
  new TextEncoder().encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
const opening = (text: string): Uint8Array[] => [
  frame("message_start", { message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: 5, output_tokens: 1 } } }),
  frame("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
  frame("content_block_delta", { index: 0, delta: { type: "text_delta", text } }),
];
const ending = [
  frame("content_block_stop", { index: 0 }),
  frame("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } }),
  frame("message_stop", {}),
];

for (const said of ["nothing yet", "half of it"] as const)
  test(`Vyre stops when the agent has said ${said}: the message is answered after the start`, { timeout: 180_000 }, async () => {
    const asked: string[] = [];
    let back = false;
    let heard = false; // everything the AI had said was read
    const ai = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (/\/models(\?|$)/.test(url)) return Response.json({ data: [{ id: "claude-sonnet-5-5" }] });
      const body = String(init?.body ?? "");
      if (!body.includes("Please finish the letter") || !body.includes("\"stream\":true")) return Response.json({ error: {} }, { status: 400 });
      // naming the chat and learning from it quote the message too: only the agent's own turn counts
      if (body.includes("You do office work.")) asked.push(body);
      const signal = init?.signal ?? undefined;
      if (back) return new Response(new Blob([...opening(WHOLE), ...ending] as BlobPart[]).stream(), { headers: { "content-type": "text/event-stream" } });
      if (said === "nothing yet")
        return new Promise<Response>((_, no) => signal?.addEventListener("abort", () => no(signal.reason ?? new Error("aborted"))));
      const half = opening(HALF);
      return new Response(
        new ReadableStream(
          {
            start(c) {
              signal?.addEventListener("abort", () => c.error(signal.reason ?? new Error("aborted")));
            },
            pull(c) {
              const f = half.shift();
              if (f) c.enqueue(f);
              else heard = true;
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as typeof fetch;
    const dir = seededDir();
    const start = (): Promise<Daemon> => boot(dir, undefined as never, undefined, { engineOpenSession: undefined, engineCli: { apiFetch: ai } } as never);
    let d = await start();
    try {
      await connect(d);
      await ok(d, "engine.pool.status");
      const f = await ok(d, "vault.folders.create", { name: "AI accounts", scope: "shared" });
      const p = await ok(d, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-TESTsecretVALUE0123456789abcdefXYZT", name: "Team AI", scope: "shared", folderId: f.folder.id }); // secret-scan: fake
      const agentId = (await ok(d, "agents.create", { name: "Worker", role: "You do office work." })).agent.agentId;
      await ok(d, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: p.provider.handle } });
      const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
      await ok(d, "chat.post", { threadId, body: "Please finish the letter", mentions: [{ kind: "agent", id: agentId }] });
      await until(d, "the AI was asked", () => asked.length === 1);
      if (said === "half of it") await until(d, "half of the answer was read", () => heard);
      await d.stop();
      back = true;
      d = await start();
      await d.hooks!.runPeriodic("engine.runtime");
      const answers = async (): Promise<string[]> =>
        (await ok(d, "chat.messages.list", { threadId, limit: 50 })).messages
          .filter((m) => m.author.kind === "agent")
          .map((m) => m.body);
      await until(d, "the message is answered after the start", async () => (await answers()).length > 0);
      assert.deepEqual(await answers(), [WHOLE]);
      assert.equal(asked.length, 2, "asked once more, and only once");
      assert.ok(!asked[1]!.includes(HALF), "the half is not handed on as something the agent said");
    } finally {
      await d.stop();
    }
  });
