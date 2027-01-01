// In the real daemon: a Space that limits the internet stops an agent's page reader too, also after a person's yes; with no limit the same reader works.
import test from "node:test";
import assert from "node:assert/strict";
import { setDocumentNetwork } from "../lib/document-network.ts";
import { ok, pumped } from "./support/model-space.ts";
import { as } from "./support/people.ts";
import { qs, turn, world } from "./carried-words-kit.ts";

test("the page reader keeps to the Space's internet limit", () =>
  world(async (w) => {
    const dialled: string[] = [];
    const answer = async (url: string): Promise<Response> => (dialled.push(url), new Response("<title>Docs</title><body>page words here</body>", { status: 200, headers: { "content-type": "text/html" } }));
    setDocumentNetwork({ fetch: answer as typeof fetch, lookup: async () => ["93.184.216.34"], connect: async (r) => answer(r.url.href) });
    try {
      const c = (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread.threadId;
      // an outside address waits for a person: the person says yes, and what the yes then runs is what counts
      const read = async (url: string): Promise<string> => {
        assert.equal(await turn(w, c, ["chrome_read", { url }]), "HELD");
        let said = "";
        for (const t of await qs(w)) said += JSON.stringify((await as(w.d, w.owner.token)("tasks.act", { taskId: t.id, action: "approve", idempotencyKey: `reach-${t.id}` })).data);
        for (let i = 0; i < 20; i++) await w.d.hooks?.pump?.();
        return said;
      };
      await read("https://docs.rivermill.org/open");
      await pumped(w.d, "the page is read with no limit", async () => (dialled.some((u) => u.endsWith("/open")) ? true : null));
      await ok(w.d, w.owner.token, "settings.set_space", { key: "engine.egress", value: { mode: "providers", hosts: [] }, idempotencyKey: "reach-1" });
      assert.match(await read("https://docs.rivermill.org/limited"), /This Space limits the internet for AI/);
      assert.ok(!dialled.some((u) => u.endsWith("/limited")), "nothing was dialled in the limited Space");
    } finally {
      setDocumentNetwork(null);
    }
  }));
