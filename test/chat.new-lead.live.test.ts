// Who leads a project's chat is picked by a person, often after somebody else has already answered there (examiner, 24 Dec 2026: Assistant went on answering for the new lead). On a real server with
// a claimed account: the next message is the new lead's alone, one named agent takes over from another, and the choice stands after a restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, claimedSpace, hostLog, stop, waitFor } from "./support/eco-live.ts";
import { standIn } from "./memory-live-kit.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { holdKeyOnOwnNode } from "../client/src/gateway/local-key.ts";

type Message = { messageId: string; author: { kind: string; id: string }; body: string };

test("the lead picked in a project's chat answers from the next message on, whoever spoke there before, also after a restart", { timeout: 240_000 }, async () => {
  const space = await claimedSpace(standIn);
  const { assistant, token, personKey } = space;
  let d = space.d;
  const dir = d.paths.root;
  try {
    const ok = async (cap: string, input: Record<string, unknown>) => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ idempotencyKey: globalThis.crypto.randomUUID(), ...input }),
      });
      const text = await r.text();
      assert.equal(r.status, 200, `${cap}: ${text}`);
      return JSON.parse(text).data;
    };
    const agent = async (name: string) => (await ok("agents.create", { name, role: "You answer intake questions." })).agent.agentId as string;
    const mira = await agent("Mira");
    const noor = await agent("Noor");
    const projectId = (await ok("projects.create", { type: "project", title: "Spring launch" })).projectId as string;
    const channelId = (await ok("projects.get", { projectId })).project.channelId as string;
    const threadId = (await ok("channels.get", { channelId })).channel.mainThreadId as string;
    // The chat is marked as the project's a moment after the project is made. A message sent before that is answered in a reply thread under it, as in a plain channel (a known gap, #tpeg53mp).
    // This test is about who answers, so it starts when the chat belongs to its project.
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await ok("threads.get", { threadId })).thread.projectId === projectId ? true : null;
    }, 40_000, () => hostLog(d));
    /** Says it as the person, without naming anybody, and gives who answered. */
    const answers = async (body: string): Promise<string[]> => {
      const messageId = (await ok("chat.post", { threadId, body })).message.messageId as string;
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const all = (await ok("chat.messages.list", { threadId })).messages as Message[];
        const after = all.slice(all.findIndex((m) => m.messageId === messageId) + 1);
        const who = after.filter((m) => m.author.kind === "agent" && m.body !== "").map((m) => m.author.id);
        return who.length > 0 ? who : null;
      }, 40_000, () => hostLog(d));
    };

    assert.deepEqual(await answers("Hello, who is here?"), [assistant], "the person's Assistant answers a project nobody leads");

    await ok("projects.members.set", { projectId, principal: mira, role: "lead" });
    await d.hooks?.pump?.();
    assert.deepEqual(await answers("Who answers me now?"), [mira], "the project's new lead, and nobody else");

    await ok("threads.add_agent", { threadId, agentId: noor, mode: "lead" });
    await d.hooks?.pump?.();
    assert.deepEqual(await answers("And now?"), [noor], "one named agent takes over from another");

    await stop(d);
    d = await boot(dir, standIn, { config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_claimed", "--space-name", "Crew Co"], {}, "1.2.3") });
    assert.equal(await holdKeyOnOwnNode(d.url, token, personKey), true);
    assert.deepEqual(await answers("Still you after the restart?"), [noor]);
  } finally {
    await stop(d);
  }
});
