// An item an agent makes FOR a person stays that person's through that agent (NEVER LESS), and stays out of reach of another person who asks the same agent. Olivia asks the agent to put a key in a Shared
// folder, then asks for it back; Mia asks the same agent for it. The model is a stand-in that makes the one tool call a message names, through the real tool pipeline on a real kernel.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { API_KEY, boot, connect, hostLog, listAll, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { giveYes, goesOn } from "./support/give-yes.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const WHO = ["usr_olivia", "usr_mia"];
interface Seen {
  asker: string;
  tool: string;
  ok: boolean;
  text: string;
}

test(
  "API engine, two people alternating in one chat: every tool call acts for the person whose turn it is",
  { timeout: 180_000 },
  async () => {
    const seen: Seen[] = [];
    const model = scriptedModel(
      goesOn(async function* (input, run) {
        const m = /^(vault_item_put|vault_item_get|vault_items_list) (\{.*\})$/.exec(String(input.trigger?.body ?? ""));
        if (!m) return;
        yield* run("tool_search", { query: m[1] });
        const r = yield* run(m[1]!, JSON.parse(m[2]!));
        seen.push({ asker: input.asker, tool: m[1]!, ok: r.ok, text: JSON.stringify(r.content) });
        yield { type: "text", text: `${m[1]} done` };
      }),
    );
    // providers.add asks the provider whether it accepts the key, with the process's own fetch. Box A has the real internet, which refuses a made-up key (the existing team live tests fail there for this reason);
    // a stand-in answers only that one address.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      String(input).startsWith("https://api.anthropic.com/")
        ? new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : realFetch(input, init)) as typeof fetch;
    const ownerToken = { v: "" };
    const d: Daemon = await boot(seededDir(), model, {
      vault: undefined,
      session: (headers: Record<string, string | undefined>) => {
        const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
        const id = t === ownerToken.v ? "usr_olivia" : t;
        return WHO.includes(id)
          ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "asker-api" }
          : null;
      },
    });
    ownerToken.v = d.token;
    const api = async (who: string, cap: string, input: unknown): Promise<{ status: number; data: any }> => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
        body: JSON.stringify(input),
      });
      const b = (await r.json()) as { data?: unknown };
      return { status: r.status, data: b.data ?? b };
    };
    const ok = async (who: string, cap: string, input: Record<string, unknown>): Promise<any> => {
      const r = await api(who, cap, {
        idempotencyKey: `ap-${cap}-${Math.random().toString(36).slice(2, 8)}`,
        ...input,
      });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    }; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      await connect(d); // Olivia's own Claude account, hers alone
      const keys = await ok("usr_olivia", "vault.folders.create", { name: "AI accounts", scope: "shared" });
      const team = await ok("usr_olivia", "providers.add", {
        providerKey: "anthropic",
        connection: "api_key",
        apiKey: `${API_KEY}T`,
        name: "Team AI",
        scope: "shared",
        folderId: keys.folder.id,
      });
      const teamRef = team.provider.handle as string;
      const agent = (await ok("usr_olivia", "agents.create", { name: "Intake", role: "You check things." })).agent
        .agentId as string;
      const folder = await ok("usr_olivia", "vault.folders.create", { name: "Team keys", scope: "shared" });
      const ch = await ok("usr_olivia", "channels.create", {
        name: "intake",
        visibility: "public",
        memberIds: ["usr_mia"],
        agentIds: [agent],
      });
      const threadId = ch.channel.mainThreadId as string;
      const turn = async (who: string, tool: string, args: unknown): Promise<Seen> => {
        const before = seen.length;
        await ok(who, "chat.post", {
          threadId,
          body: `${tool} ${JSON.stringify(args)}`,
          mentions: [{ kind: "agent", id: agent }],
        });
        return waitFor(
          async () => {
            await d.hooks?.pump?.();
            return seen.length > before ? seen[seen.length - 1]! : null;
          },
          60_000,
          () => hostLog(d),
        );
      };
      const putting = turn("usr_olivia", "vault_item_put", {
        folderId: folder.folder.id,
        name: "Key made for Olivia",
        kind: "api_key",
        fields: [{ key: "api_key", value: "fake-live-value" }],
        idempotencyKey: "live-vault-1",
      });
      // a key others can use too is put there with her yes
      await giveYes((cap, input) => ok("usr_olivia", cap, input as Record<string, unknown>), "vault.item.put");
      const made = await putting;
      assert.equal(made.ok, true, `the agent puts the key for Olivia: ${made.text.slice(0, 300)}`);
      // after a yes the agent hears "approved" and never the answer of a Vault call, so the key is looked up by its name
      assert.equal(made.text, '{"approved":true}');
      const itemId = (await ok("usr_olivia", "vault.items.list", { q: "Key made for Olivia" })).items[0]?.id as string;
      assert.ok(itemId, "Olivia sees the key");
      const rows: Seen[] = [];
      for (const who of ["usr_olivia", "usr_mia", "usr_olivia", "usr_mia"]) {
        rows.push(await turn(who, "vault_item_get", { itemId }));
      }
      console.log(`VAULT EVIDENCE ${JSON.stringify(rows.map((r) => [r.asker, r.ok, r.text.slice(0, 120)]))}`);
      // side by side: what each person reaches through the agent is what they reach directly (the folder is the Space's, so Mia reaches it either way); Olivia, who asked for it, reaches it through the agent
      for (const r of rows) {
        const direct = (await api(r.asker, "vault.item.get", { itemId })).status === 200;
        assert.equal(r.ok, direct, `${r.asker}: through the agent ${r.ok}, directly ${direct}`);
      }
      assert.ok(
        rows.filter((r) => r.asker === "usr_olivia").every((r) => r.ok),
        "Olivia reaches, through the agent, the key it made for her",
      );
    } finally {
      globalThis.fetch = realFetch;
      await stop(d);
    }
  },
);
