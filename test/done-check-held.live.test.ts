// An answer that is held back takes Vyre's own line with it: the line says names from the answer, so somebody who may not open the project must not read it. The person who asked gets both, privately.
import test from "node:test";
import assert from "node:assert/strict";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { key } from "./carried-words-kit.ts";

type J = any;
const SAID = "I added **Scout** to the project **Merger Acme**.";
const LINE = /^Not found in Vyre: .*Merger Acme/;

test("a closed project's name is not in the line under an answer that was sent privately", { timeout: 300_000 }, () =>
  modelled(async (d: J, owner: J, _l: J, v: J) => {
    const c = async (cap: string, i: J = {}, token = owner.token): Promise<J> => ok(d, token, cap as never, i as never);
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const make = async (name: string, sharing: string): Promise<string> => (await c("agents.create", { name, role: "Helps", sharing })).agent.agentId;
    const hand = await make("Hand", "everyone");
    await make("Scout", "everyone");
    const secret = await c("projects.create", { type: "project", title: "Merger Acme", ...key() });
    const projectId = secret.project?.projectId ?? secret.projectId;
    await c("access.audience_set", { resource: { type: "record", id: secret.recordId }, audience: "added" });
    const closed = (await c("tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: await make("Diary", "me") } })).task.id;
    const calls = [
      ["tasks_get", { taskId: closed }],
      ["projects_members_set", { projectId, principal: "agt_nobody", ...key() }],
    ].flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }]);
    v.script.shift = () => {
      const ms: J[] = JSON.parse(v.requests.at(-1) ?? "{}").messages ?? [];
      const at = ms.findLastIndex((m) => m.role === "user" && JSON.stringify(m.content ?? "").includes("GO:"));
      if (at < 0) return { text: "{}" };
      const next = calls[ms.slice(at).filter((m) => m.role === "tool").length];
      return next ? { tool: next } : { text: SAID };
    };
    const threadId = (await c("chat.start", { kind: "chat", agentIds: [hand] })).thread.threadId;
    await c("threads.set_mode", { threadId, mode: "never" });
    await c("threads.members.add", { threadId, personId: noah.id });
    assert.equal((await as(d, noah.token)("projects.get" as never, { projectId } as never)).status, 404, "Noah can not open the project");
    await c("chat.post", { threadId, body: "GO: please do it", mentions: [{ kind: "agent", id: hand }] });
    const agentSaid = async (th: string, token: string): Promise<J[]> => (await c("chat.messages.list", { threadId: th }, token)).messages.filter((m: J) => m.author.kind === "agent");
    await pumped(d, "the answer", async () => ((await agentSaid(threadId, noah.token)).some((m) => m.body !== "") ? true : null));
    assert.ok(!JSON.stringify(await agentSaid(threadId, noah.token)).includes("Merger"), "Noah reads the name nowhere");
    // the same key gives the chat the answer went to
    const own = (await c("chat.start", { kind: "chat", agentIds: [hand], title: "Private answers", idempotencyKey: `private-answers:${threadId}:${hand}:${owner.id ?? owner.personId}` })).thread.threadId;
    const copy = (await agentSaid(own, owner.token)).find((m) => m.body === SAID);
    assert.ok(copy, "the owner has the whole answer");
    assert.ok(copy.blocks.some((b: J) => LINE.test(b.data?.text ?? "")), "and the line under it");
  }));
