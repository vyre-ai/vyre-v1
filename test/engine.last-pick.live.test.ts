// A model picked in a chat stays in that chat (design part 26, 22 Dec: each agent answers with its own model): on a booted Team server with the member-key kit.
//   a new chat, on a second device too, starts on the agent's own model; the last pick is kept on the server for Settings and follows the person
//   with the picked model served by nothing here, that chat keeps the pick and the turn says so in the refusal line: nothing runs in its place
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { api, connectClaude, door, join, ok, standIn, PASSWORD } from "./member-key-kit.ts";
import { fakeSpaceKey, setSpaceKey } from "./support/space-key-endpoint.ts";

test(
  "a picked model stays in its chat and shows as the last pick on every device; unavailable, it refuses and swaps nothing",
  { timeout: 120_000 },
  async () => {
    const stub = await fakeSpaceKey();
    const dir = seededDir();
    const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as NonNullable<
      Parameters<typeof boot>[3]
    >);
    try {
      await fetch(`${d.url}/local/vault/key/unlock`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
        body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
      });
      await setSpaceKey(d, d.token, stub);
      const agentId = (await ok(d, d.token, "agents.create", { name: "Spark", role: "You help the team." })).agent
        .agentId as string;
      const rhoda = await join(d, "rhoda");
      assert.equal((await door(d, rhoda.token, "unlock", rhoda.personKey)).status, 204);
      const mine = await connectClaude(d, rhoda.token, "Rhoda_Claude");

      const start = async (token: string): Promise<string> =>
        (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
      const modelOf = async (token: string, threadId: string): Promise<string | undefined> => {
        await d.hooks?.pump?.();
        return (await ok(d, token, "engine.usage.get", { threadId, agentId })).model as string | undefined; // what the composer shows: the chat's own pick, else the agent's
      };

      // a first chat: nothing picked, nothing remembered; she picks Sonnet there
      const first = await start(rhoda.token);
      assert.equal(await modelOf(rhoda.token, first), undefined);
      await ok(d, rhoda.token, "engine.set_model", {
        threadId: first,
        agentId,
        model: "claude-sonnet-5-5",
        idempotencyKey: "lp-1",
      });

      // a new chat, from a second device too (another session of hers), is on the agent's own model; the pick is remembered for Settings
      const second = await start(rhoda.token);
      assert.equal(await modelOf(rhoda.token, second), undefined);
      const phone = (
        await api(d, null, "identity.sign_in", {
          username: "rhoda",
          password: PASSWORD,
          deviceName: "Phone",
          deviceClass: "web",
        })
      ).data.session.token as string;
      const third = await start(phone);
      assert.equal(await modelOf(phone, third), undefined);
      const lastPick = async (token: string) => (await ok(d, token, "engine.last_pick.get", {})).model;
      assert.equal(await lastPick(phone), "claude-sonnet-5-5");
      assert.equal(await modelOf(phone, first), "claude-sonnet-5-5", "the chat she picked in keeps it, on her phone too");

      // the chat she picked in runs on her own Claude
      await ok(d, rhoda.token, "chat.post", {
        threadId: first,
        body: "hello",
        mentions: [{ kind: "agent", id: agentId }],
      });
      const reply = await waitFor(
        async () => {
          await d.hooks?.pump?.();
          const ms = ((await api(d, rhoda.token, "chat.messages.list", { threadId: first })).data.messages ??
            []) as Array<{ author?: { kind?: string }; body?: string }>;
          return ms.find((m) => m.author?.kind === "agent" && (m.body ?? "") !== "")?.body ?? null;
        },
        40_000,
        () => hostLog(d),
      );
      assert.equal(reply, `ran for ${rhoda.personId} on subscription ${mine}`);

      // a pick in another chat moves the last pick, not the first chat and not a new one
      await ok(d, rhoda.token, "engine.set_model", {
        threadId: second,
        agentId,
        model: "glm-test",
        provider: "custom",
        idempotencyKey: "lp-2",
      });
      assert.equal(await lastPick(rhoda.token), "glm-test");
      assert.equal(await modelOf(rhoda.token, first), "claude-sonnet-5-5");
      const fourth = await start(rhoda.token);
      assert.equal(await modelOf(rhoda.token, fourth), undefined);

      // Sonnet is picked again and nothing here can run it (she signed out: the key is not held, the Space key serves only glm): the turn refuses and swaps nothing
      await ok(d, rhoda.token, "engine.set_model", {
        threadId: fourth,
        agentId,
        model: "claude-sonnet-5-5",
        idempotencyKey: "lp-3",
      });
      const browser = (
        await api(d, null, "identity.sign_in", {
          username: "rhoda",
          password: PASSWORD,
          deviceName: "Chrome",
          deviceClass: "web",
        })
      ).data.session.token as string;
      await ok(d, rhoda.token, "identity.sign_out", {});
      assert.equal(await modelOf(browser, fourth), "claude-sonnet-5-5", "the chat still shows her pick");
      await ok(d, browser, "chat.post", {
        threadId: fourth,
        body: "hello again",
        mentions: [{ kind: "agent", id: agentId }],
      });
      const refused = await waitFor(
        async () => {
          await d.hooks?.pump?.();
          const ms = ((await api(d, browser, "chat.messages.list", { threadId: fourth })).data.messages ?? []) as Array<{
            author?: { kind?: string };
            body?: string;
            blocks?: Array<{ type?: string; data?: { code?: string; detail?: string } }>;
          }>;
          return {
            reply: ms.find((m) => m.author?.kind === "agent" && (m.body ?? "") !== "")?.body,
            status: ms
              .flatMap((m) => m.blocks ?? [])
              .find((b) => b.type === "turn_status" && b.data?.code === "engine.model_unavailable")?.data,
          };
        },
        40_000,
        () => hostLog(d),
      );
      assert.equal(refused.reply, undefined, "nothing answered under Sonnet's name");
      assert.match(String(refused.status?.detail), /^Your Claude Code sign-in is locked on this server\./);
    } finally {
      await d.stop();
      await stub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
