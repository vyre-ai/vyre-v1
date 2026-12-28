// Whose turn is it, on the API engine, on a real daemon? Olivia and Mia (one Space, one public channel, one agent, a shared Team AI account) type to the agent in turn. The model is a stand-in that, when
// asked, calls goals_list (scope mine) or goals_get through the real tool pipeline; the test reads who the turn ran for and what the tool call could see. Olivia has a goal;
// Mia has neither and must never see Olivia's, even right after Olivia's turn, and Olivia must still get hers right after Mia's. Mia reads the channel, so a list asked there leaves
// Olivia's goal out and she is told privately; alone with the agent her list is whole.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { API_KEY, boot, connect, hostLog, listAll, seededDir, stop, waitFor } from "./support/eco-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";

const WHO = ["usr_olivia", "usr_mia"];
interface Seen {
  asker: string;
  account: string;
  tool: string;
  ok: boolean;
  text: string;
}

test(
  "API engine, two people alternating in one chat: every tool call acts for the person whose turn it is",
  { timeout: 180_000 },
  async () => {
    const seen: Seen[] = [];
    const model: OpenSession = async (spec) => {
      const waiting = new Map<string, (r: { ok: boolean; content: unknown }) => void>();
      let n = 0;
      return {
        warm: true,
        async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
          const body = String(input.trigger?.body ?? "");
          const m = /^(goals_list|goals_get) (\{.*\})$/.exec(body);
          if (!m) {
            yield { type: "done" };
            return;
          }
          const run = async function* (
            tool: string,
            args: unknown,
          ): AsyncGenerator<DriverEvent, { ok: boolean; content: unknown }> {
            const id = `c${++n}`;
            const p = new Promise<{ ok: boolean; content: unknown }>((r) => waiting.set(id, r));
            yield { type: "tool_call", id, name: tool, input: args };
            return p;
          };
          yield* run("tool_search", { query: m[1] });
          const r = yield* run(m[1]!, JSON.parse(m[2]!));
          seen.push({
            asker: spec.asker,
            account: spec.account?.ref ?? "",
            tool: m[1]!,
            ok: r.ok,
            text: JSON.stringify(r.content),
          });
          yield { type: "text", text: `${m[1]} done` };
          yield { type: "done" };
        },
        sendToolResult(id: string, r: { ok: boolean; content: unknown }) {
          waiting.get(id)?.(r);
        },
        inject() {},
        async cancel() {},
        async close() {},
      } as EngineSession;
    };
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
      const goal = await ok("usr_olivia", "goals.create", {
        title: "Olivia's own goal",
        start: false,
        finish: { kind: "owner", line: "done" },
        deadline: Date.now() + 5 * 86_400_000,
        leadAgentId: agent,
        rhythm: { every: "day" },
        quiet: null,
        zone: "UTC",
      });
      const goalId = goal.goal.id as string;
      const ch = await ok("usr_olivia", "channels.create", {
        name: "intake",
        visibility: "public",
        memberIds: ["usr_mia"],
        agentIds: [agent],
      });
      const threadId = ch.channel.mainThreadId as string;
      const turn = async (who: string, tool: string, args: unknown, tid = threadId): Promise<Seen> => {
        const before = seen.length;
        await ok(who, "chat.post", {
          threadId: tid,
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
      const rows: Seen[] = [];
      for (const who of ["usr_olivia", "usr_mia", "usr_olivia", "usr_mia"]) {
        rows.push(await turn(who, "goals_list", { scope: "mine" }));
        rows.push(await turn(who, "goals_get", { goalId }));
      }
      console.log(
        `API EVIDENCE ${JSON.stringify(rows.map((r) => [r.asker, r.tool, r.account === teamRef ? "team" : r.account, r.ok, /Olivia's own goal/.test(r.text) ? "SEES OLIVIA'S" : "nothing of Olivia's"]))}`,
      );
      for (const r of rows) {
        assert.equal(
          r.ok,
          r.tool !== "goals_get",
          `Olivia's goal does not open in front of Mia, whoever asks: ${JSON.stringify(r).slice(0, 300)}`,
        );
        const hers = r.asker === "usr_olivia";
        if (hers && r.tool === "goals_list") assert.ok(!r.text.includes("leftOut"), "the agent is not told that the list asked in front of Mia is not whole");
        assert.equal(
          /Olivia's own goal/.test(r.text),
          false,
          `the ${r.tool} call of ${r.asker}'s turn saw ${/Olivia's/.test(r.text) ? "Olivia's data" : "nothing of Olivia's"}: ${r.text.slice(0, 300)}`,
        );
        assert.equal(
          r.account,
          r.asker === "usr_olivia" ? "#Olivia_Claude" : teamRef,
          `the turn of ${r.asker} ran on the account of ${r.asker}, not on the previous asker's`,
        );
      }
      const privately = async (who: string): Promise<string[]> => {
        const out: string[] = [];
        for (const th of (await api(who, "threads.list", {})).data.threads.filter((x: { title: string }) => x.title === "Private answers"))
          out.push(...((await listAll<{ body?: string }>(api, who, th.threadId)) ?? []).map((m) => m.body ?? ""));
        return out;
      };
      await waitFor(
        async () => {
          await d.hooks?.pump?.();
          return (await privately("usr_olivia")).some((b) => /left some things out/.test(b)) || null;
        },
        20_000,
        () => hostLog(d),
      );
      assert.deepEqual(await privately("usr_mia"), [], "Mia is told nothing privately");
      const solo = (await ok("usr_olivia", "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId as string;
      const alone = await turn("usr_olivia", "goals_list", { scope: "mine" }, solo);
      assert.match(alone.text, /Olivia's own goal/, "alone with the agent, Olivia's list holds her goal");
      const opened = await turn("usr_olivia", "goals_get", { goalId }, solo);
      assert.ok(opened.ok && /Olivia's own goal/.test(opened.text), `alone with the agent, her goal opens: ${opened.text.slice(0, 300)}`);
    } finally {
      globalThis.fetch = realFetch;
      await stop(d);
    }
  },
);
