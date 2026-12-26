// About twenty everyday requests in plain words, typos included, on a fresh company: each is done, or one press away. The model is a stand-in that picks the right tool; the check reads the company's own data, never the agent's words.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok } from "./support/model-space.ts";
import { until } from "./support/mail-world.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { ASKS, given } from "./support/everyday-asks.ts";
import type { Row } from "./support/everyday-asks.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Hold = { taskId: string };
/** Ten seconds is plenty for one request; a longer wait only makes a red run slow. */
const soon = <T>(d: Daemon, why: string, f: () => Promise<T | null>): Promise<T> => until(async () => { await d.hooks?.pump?.(); return f(); }, why, 10_000);

test("everyday requests on a fresh company: each is done, or one press away", { timeout: 600_000 }, async (t) =>
  modelled(async (d, owner, agent, model) => {
    const gave = new Map<string, string>();
    const found = new Map<string, boolean>();
    const searched = new Map<string, number>();
    const orders = new Map<string, { find: string; name: string; args: Row }>();
    // the stand-in: searches in plain words when the tool is not listed, then calls it, then says it is done
    model.script.shift = () => {
      const r = JSON.parse(model.requests.at(-1)!) as { messages: { role: string; content?: unknown }[]; tools?: unknown[] };
      const text = (m: { content?: unknown }): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
      const at = r.messages.findLastIndex((m) => m.role === "user" && /Order \d+ please/.test(text(m)));
      if (at < 0) return { text: "{}" };
      const id = /Order (\d+) please/.exec(text(r.messages[at]!))![1]!;
      const { find, name, args } = orders.get(id)!;
      const results = r.messages.slice(at).filter((m) => m.role === "tool").map(text);
      if (!found.has(id)) {
        if (JSON.stringify(r.tools ?? []).includes(`"name":"${name}"`)) found.set(id, true);
        else if (results.length === 0) return { tool: { name: "tool_search", args: { query: find } } };
        else found.set(id, results[0]!.replaceAll("\\", "").includes(`"name":"${name}"`));
        searched.set(id, results.length);
      }
      // not found by plain words: searched by its name, so the rest of the request is still tried
      if (found.get(id) === false && results.length === 1) return { tool: { name: "tool_search", args: { query: name } } };
      const before = found.get(id) ? searched.get(id)! : 2;
      if (results.length <= before) return { tool: { name, args } };
      gave.set(id, results.at(-1)!);
      return { text: "Done." };
    };
    const has = await given(d, owner, agent);
    const held = async (): Promise<Hold[]> => ((await ok(d, owner.token, "gate.holds.list", { states: ["held"] })) as unknown as { holds: Hold[] }).holds;
    let n = 0;
    for (const [name, ask] of Object.entries(ASKS))
      await t.test(`${name}: "${ask.say}"`, async () => {
        const order = String(++n);
        for (const c of await held()) await ok(d, owner.token, "tasks.act", { taskId: c.taskId, action: "reject", note: "Left over." });
        const { threadId } = (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread;
        const h = { ...has, chat: threadId };
        const there = async (): Promise<boolean> => {
          const [cap, input, re] = ask.look!(h);
          return re.test(JSON.stringify(await ok(d, owner.token, cap, input)));
        };
        if (ask.look) assert.equal(await there(), false, "not there before the request");
        orders.set(order, { find: ask.find, name: ask.tool, args: { idempotencyKey: `day-${order}`, ...ask.args(h) } });
        await ok(d, owner.token, "chat.post", { threadId, body: `${ask.say}\n\nOrder ${order} please`, mentions: [{ kind: "agent", id: agent }] });
        const cards = await soon(d, "a card or an end", async () => {
          const c = await held();
          return c.length > 0 || gave.has(order) ? c : null;
        }).catch((e: unknown) => {
          throw new Error(`the agent never answered; the last request ends ${(model.requests.at(-1) ?? "").slice(-700)}`, { cause: e });
        });
        const answer = (): string => (gave.get(order) ?? "nothing yet").slice(-900);
        assert.equal(cards.length, ask.ends === "card" ? 1 : 0, `${cards.length} cards; the tool answered ${answer()}`);
        if (ask.reads) assert.match(gave.get(order)!, ask.reads);
        if (cards[0]) {
          assert.equal(await there(), false, "nothing is made before the press");
          const { task } = (await ok(d, owner.token, "tasks.get", { taskId: cards[0].taskId })) as unknown as { task: { digest?: string } };
          await ok(d, owner.token, "tasks.act", { taskId: cards[0].taskId, action: "approve", ...(task.digest ? { digest: task.digest } : {}) });
        }
        if (ask.look) await soon(d, "it to be there", async () => ((await there()) ? true : null)).catch((e: unknown) => {
          throw new Error(`not in the company's data; the tool answered ${answer()}`, { cause: e });
        });
        assert.deepEqual(await held(), [], "one press was enough");
        assert.ok(found.get(order), `the search for "${ask.find}" does not give ${ask.tool}`);
      });
  }),
);
