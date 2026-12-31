// What a person reads about their chats and teammates, their agent can read too (ticket 720): where each thread of a project stands, a teammate's hours and pronouns, and today's learning. Only the model vendor is a stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { obey } from "./support/obey.ts";
import { ownAgent } from "../fixtures/own-agent.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `reads-${++n}` });

for (const who of ["a team agent", "the owner's Assistant"] as const)
  test(`${who} reads where threads stand, a teammate's hours and today's learning, and no more than its person may`, { timeout: 600_000 }, () =>
    modelled(async (d, owner, _lead, v) => {
      const orders = obey(v);
      // the whole of the last tool result: what the stand-in says back is cut short
      let last = "";
      const answer = v.script.shift!;
      v.script.shift = () => {
        const told = ((JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Any[] }).messages ?? []).filter((m) => m.role === "tool").at(-1)?.content;
        if (told) last = typeof told === "string" ? told : JSON.stringify(told);
        return answer();
      };
      const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, i as never)) as Any;
      const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
      for (const [k, value] of [["profile.timezone", "Europe/Oslo"], ["profile.pronouns", "she/her"]]) await call("settings.set", { key: k, value }, noah.token);
      const agent: string =
        who === "a team agent"
          ? (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId
          : await ownAgent(call);
      const projectId: string = (await call("projects.create", { type: "project", title: "Fox plan", ...key() })).projectId;
      await call("chat.start", { kind: "chat", scopeType: "project", scopeId: projectId, title: "Fox kickoff", agentIds: [agent] });
      const noahs: string = (await call("projects.create", { type: "project", title: "Noah only", ...key() }, noah.token)).projectId;
      await call("chat.start", { kind: "chat", scopeType: "project", scopeId: noahs, title: "Zanzibar", agentIds: [await ownAgent((c, i) => call(c, i, noah.token))] }, noah.token);
      const own: string = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
      const run = async (tool: string, args: Record<string, unknown>): Promise<string> => {
        const id = String(++n);
        orders.set(id, [[tool, args]]);
        const told = async (): Promise<string[]> => ((await call("chat.messages.list", { threadId: own })).messages as Any[]).map((m) => String(m.body ?? "")).filter((x) => x.includes("TOOL RESULT"));
        const had = (await told()).length;
        await call("chat.post", { threadId: own, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
        const said = await pumped(d, `the answer of ${tool}`, async () => { const now = await told(); return now.length > had ? now.at(-1)! : null; });
        console.log(`READ ${who} ${tool} :: ${last.replace(/\n/g, " ").slice(0, 1200)}`);
        return said && last;
      };
      assert.match(await run("threads_state", { projectId }), /Fox plan/);
      const hidden = await run("threads_state", { projectId: noahs });
      if (who === "a team agent") assert.doesNotMatch(hidden, /Noah only|Zanzibar/);
      const about = await run("teammate_about", { personId: noah.personId ?? noah.id });
      assert.match(about, /Europe\/Oslo/);
      assert.match(about, /she\/her/);
      assert.match(await run("learning_today", {}), /capPasses/);
      assert.equal(((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve").length, 0, "nobody was asked");
    }));
