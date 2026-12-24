// A message a person sent is never lost and never answered twice, on a real server that is killed at the worst moments: when the message is saved but not announced yet, and when the engine has noted it but has
// not lined up the agent yet, and when the agent is done but its answer is not in the chat. After the restart the answer is there, once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, hostLog, newAgent, say, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";

type Line = { author?: { kind?: string }; body?: string };
const lines = async (d: Daemon, threadId: string): Promise<Line[]> =>
  (await call(d, "chat.messages.list", { threadId })).data.messages as Line[];
// the stand-in answers `TOOL ...` with the result of that call, so each answer names the message it is for
const ask = (word: string): string => `TOOL tool_search ${JSON.stringify({ query: word })}`;

for (const [point, what] of [
  ["event", "saved, not announced yet"],
  ["queue", "noted by the engine, its agent not lined up yet"],
  ["answer", "answered, but the answer is not in the chat yet"],
] as const)
  test(
    `the server is killed when a message is ${what}: after the restart the agent answers it, once`,
    { timeout: 240_000 },
    async (t) => {
      const dir = seededDir();
      const { child, d, gone } = await hold(dir);
      let next: Daemon | undefined;
      t.after(async () => {
        child.kill("SIGKILL");
        await next?.stop();
        fs.rmSync(dir, { recursive: true, force: true });
      });
      await connect(d);
      const agent = await newAgent(d, "Intake");
      const { threadId } = await say(d, agent.id, "hello", "mk-first");
      const answers = async (on: Daemon): Promise<number> =>
        (await lines(on, threadId)).filter((m) => m.author?.kind === "agent" && (m.body ?? "") !== "").length;
      const before = await answers(d);

      fs.writeFileSync(path.join(dir, "kill-at"), point);
      await call(d, "chat.post", {
        threadId,
        body: ask("calendar"),
        mentions: [{ kind: "agent", id: agent.id }],
        idempotencyKey: "mk-lost",
      }).catch((e: unknown) => assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/)); // the server may end before it answers
      const late = setTimeout(() => child.kill("SIGTERM"), 20_000);
      assert.equal(await gone, "SIGKILL", "the server was killed at the moment this test is about");
      clearTimeout(late);
      fs.rmSync(path.join(dir, "kill-at"));

      const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
      assert.ok(
        (await lines(up, threadId)).some((m) => m.author?.kind === "person" && m.body === ask("calendar")),
        "the message itself was saved",
      );
      await waitFor(
        async () => {
          await up.hooks?.pump?.();
          return (await answers(up)) > before ? true : null;
        },
        30_000,
        () => hostLog(up),
      );
      // a later message is answered after it, so a second answer to the first one would be in the chat by then
      await call(up, "chat.post", {
        threadId,
        body: ask("mail"),
        mentions: [{ kind: "agent", id: agent.id }],
        idempotencyKey: "mk-after",
      });
      await waitFor(
        async () => {
          await up.hooks?.pump?.();
          return (await answers(up)) >= before + 2 ? true : null;
        },
        30_000,
        () => hostLog(up),
      );
      await up.hooks?.pump?.();
      assert.equal(await answers(up), before + 2, "one answer for each message, none twice");
    },
  );
