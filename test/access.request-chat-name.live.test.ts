// The card for a request that lands in a chat is read by everybody there: it never gives the name of a thing somebody in the chat may not open.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot, connect, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { session } from "./private-answers-kit.ts";
import { okAs, providerFetch } from "./vault-turn-asker-kit.ts";
process.env["VYRE_DEV_LICENSE"] = "1";
test(
  "the card in a shared chat does not name a closed thing to somebody who may not open it",
  { timeout: 115_000 },
  async () => {
    const d = await boot(seededDir(), standIn, undefined, { providerFetch, session } as never);
    const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
    try {
      await connect(d);
      const o = (cap: string, input: object) => okAs(d, "usr_olivia", cap, { ...input });
      const agentId = String((await o("agents.create", { name: "Mira", role: "Helps" })).agent.agentId);
      const p = await o("projects.create", { type: "project", title: "Zanzibar plan" });
      const folder = String(
        (await o("files.folder.create", { name: "Zanzibar papers", parentId: p.folderId })).folder.folderId,
      );
      await o("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
      await o("access.share", {
        resource: { type: "folder", id: folder },
        subject: { kind: "agent", id: agentId },
        level: "view",
      });
      const thr = String(
        (await o("threads.start", { kind: "chat", agentIds: [agentId], title: "Lunch" })).thread.threadId,
      );
      await o("threads.members.add", { threadId: thr, personId: "usr_noah", fromStart: true });
      const noahOpens = await fetch(`${d.url}/v1/files/folder/get`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer usr_noah" },
        body: JSON.stringify({ folderId: folder }),
      });
      assert.equal(noahOpens.status, 404, "Noah may not open the folder");
      await o("chat.post", {
        threadId: thr,
        body: `TOOL access_request ${JSON.stringify({ resource: { type: "folder", id: folder }, level: "edit", idempotencyKey: "z1" })}`,
        mentions: [{ kind: "agent", id: agentId }],
      });
      const list = async (who: string) =>
        (await okAs(d, who, "chat.messages.list", { threadId: thr })).messages as unknown[];
      await waitFor(
        async () =>
          JSON.stringify(await list("usr_noah")).includes('access_request"') &&
          JSON.stringify(await list("usr_noah")).includes("TOOL RESULT")
            ? true
            : null,
        40_000,
        () => hostLog(d),
      );
      const seen = await list("usr_noah");
      assert.doesNotMatch(JSON.stringify(seen), /Zanzibar/);
    } finally {
      clearInterval(pumping);
      await d.stop();
    }
  },
);
