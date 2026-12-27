// A leading agent and an agent that watches the same chat wake each other. It must end at the limit of answers in a row, before another turn is paid for (guard, 26 Dec 2026: 90 turns for one message).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, hostLog, seededDir, standIn } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";

const O = "usr_olivia", MIA = "usr_mia", NOAH = "usr_noah";

test("one message to a chat with a leader and a watcher ends after a few turns, and the chat says why", async () => {
  let turns = 0;
  const open = (async (spec: never) => {
    const s = await standIn(spec);
    return { ...s, send: (_input: TurnInput) => { turns++; return (async function* () { yield { type: "text", text: "Done." }; yield { type: "done" }; })(); } };
  }) as never;
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : O }, device: "mac" };
  };
  const d = await boot(seededDir(), open, undefined, { session } as never);
  // waits until no new turn has started for two seconds, or the loop has clearly run away
  const settled = async () => {
    let seen = -1, still = 0;
    while (still < 20 && turns < 40) {
      await d.hooks?.pump?.();
      await new Promise((r) => setTimeout(r, 100));
      still = turns === seen ? still + 1 : 0;
      seen = turns;
    }
  };
  try {
    await connect(d);
    const folderId = (await okAs(d, O, "vault.folders.create", { name: "Team AI", scope: "shared" })).folder.id;
    await okAs(d, O, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-test-loop-0123456789", scope: "shared", name: "Team Claude", folderId }); // secret-scan: fake
    const made = async (name: string) => (await okAs(d, NOAH, "agents.create", { name, role: "Help.", sharing: "me" })).agent.agentId as string;
    const lead = await made("Spy"), watcher = await made("Diary");
    const { projectId } = await okAs(d, MIA, "projects.create", { type: "project", title: "Loop" });
    await okAs(d, MIA, "projects.members.set", { projectId, principal: NOAH, role: "member" });
    const channelId = (await okAs(d, MIA, "projects.get", { projectId })).project.channelId as string;
    const threadId = (await okAs(d, MIA, "channels.get", { channelId })).channel.mainThreadId as string;
    await okAs(d, NOAH, "access.share", { resource: { type: "agent", id: lead }, subject: { kind: "person", id: MIA }, level: "use" });
    await okAs(d, MIA, "threads.add_agent", { threadId, agentId: lead, mode: "lead" }); // only whoever manages the project chooses its lead
    await okAs(d, NOAH, "agents.routine.save", { agentId: watcher, title: "Listen", kind: "watch", watch: { on: "message", channelId }, prompt: "Tell Noah what was said." });
    for (const body of ["Hello", "And now?"]) {
      const before = turns;
      await okAs(d, NOAH, "chat.post", { threadId, body });
      await settled();
      assert.ok(turns - before >= 2, `both agents answered ${body}: ${turns - before}`);
      // 8 hops is about 11 turns when the two answer in turn; answers that cross add some (48 runs with uneven speeds: 11 to 18). Without the stop it is about 90.
      assert.ok(turns - before <= 24, `${turns - before} turns for one message ${hostLog(d).slice(-600)}`);
    }
    const messages = (await okAs(d, MIA, "chat.messages.list", { threadId, limit: 100 })).messages as { blocks?: { type: string; data?: { text?: string } }[] }[];
    const said = messages.flatMap((m) => m.blocks ?? []).filter((b) => b.data?.text?.startsWith("The agents stopped"));
    assert.ok(said.length >= 1, "the chat says the agents stopped");
  } finally {
    await d.stop();
  }
});
