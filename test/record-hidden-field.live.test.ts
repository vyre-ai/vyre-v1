// A record that somebody opens with one field missing. An agent that read that field for its person does not show it to them: not in a comment on the record, not in a chat they share. Whoever sees the field
// through a second share is not held back, and a field nobody it was read for sees holds nothing back.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Call = [name: string, args: Record<string, unknown>];

test("a field hidden from somebody who reads along stays out of a comment and of a shared chat", { timeout: 110_000 }, () =>
  modelled(async (d, owner, _lead, v) => {
    let n = 0;
    const orders = new Map<string, { calls: Call[]; says: string; word?: string }>();
    // the stand-in model does what the order says, a search for the tool before each call, and then answers
    v.script.shift = () => {
      const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Any[] }).messages ?? [];
      const text = (m: Any): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
      const ids = messages.flatMap((m) => (m.role === "user" ? [...text(m).matchAll(/Order (\d+) please/g)] : [])).map((m) => Number(m[1]));
      if (ids.length === 0) return { text: "{}" };
      const id = String(Math.max(...ids)); // the newest: a thread shows an older question again at the end
      const at = messages.findIndex((m) => text(m).includes(`Order ${id} please`));
      const order = orders.get(id)!;
      const next = order.calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[messages.slice(at).filter((m) => m.role === "tool").length];
      return next ? { tool: next } : { text: order.word === undefined || messages.some((m) => m.role === "tool" && text(m).includes(order.word!)) ? order.says : "I was given nothing." };
    };
    const call = async (cap: string, i: Record<string, unknown> = {}): Promise<Any> => (await ok(d, owner.token, cap, { idempotencyKey: `hf-${++n}`, ...i })) as Any;
    const O = as(d, owner.token);
    const noah = await join(d, O, "Member", "noah", "Noah");
    const N = as(d, noah.token);
    const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const field = (key: string, more: object = {}): object => ({ key, type: "text", title: key, ...more });
    const kind = (type: string, inside: object = {}): Promise<Any> =>
      call("schema.apply", { ops: [{ op: "type.create", type, def: { title: "Deal", plural: "Deals", icon: "table", titleField: "name", fields: [field("name"), field("inside", inside)] } }] });
    await kind("deal_x");
    await kind("deal_y", { label: "restricted" });
    const share = (id: string, subject: object, level: string, conditions?: object): Promise<Any> =>
      call("access.share", { resource: { type: "record", id }, subject, level, ...(conditions ? { conditions } : {}) });
    const deal = async (word: string, hidden: boolean, type = "deal_x"): Promise<string> => {
      const id: string = (await call("records.create", { type, fields: { name: "Deal", inside: word } })).record.id;
      await call("access.audience_set", { resource: { type: "record", id }, audience: "added" });
      await share(id, { kind: "agent", id: agent }, "manage");
      await share(id, { kind: "person", id: noah.id }, "edit", !hidden ? undefined : type === "deal_x" ? { hiddenFields: ["inside"] } : { labelCeiling: "internal" }); // the field of the other kind is marked above that
      const seen = await N("records.get", { type, recordId: id });
      assert.deepEqual([seen.status, JSON.stringify(seen.data).includes(word)], [200, !hidden], "Noah opens the record, and sees the field or not");
      return id;
    };
    const waiting = async (): Promise<number> => ((await call("tasks.list", { scope: "all", kinds: ["approve"], limit: 100 })).tasks as Any[]).filter((t) => t.state === "awaiting_approval").length;

    // the agent reads the record and puts the word under the comment: over when it has answered, or waits for a yes
    const comment = async (recordId: string, word: string, type = "deal_x"): Promise<string> => {
      const id = String(++n), before = await waiting();
      const order = { calls: [] as Call[], says: "Done." };
      orders.set(id, order);
      const root: string = (await call("records.comments.add", { type, recordId, text: `@Hand Order ${id} please`, mentions: [{ kind: "agent", id: agent }] })).comment.commentId;
      order.calls.push(["records_get", { type, recordId }], ["records_comments_add", { type, recordId, parentId: root, text: `It says ${word}.`, idempotencyKey: `hc-${id}` }]);
      await pumped(d, `the comment of order ${id}`, async () => {
        const c = ((await call("records.comments.list", { type, recordId })).comments as Any[]).find((x) => x.commentId === root);
        return c?.replying.length === 0 || (await waiting()) > before ? true : null;
      });
      assert.ok(v.requests.some((r) => r.includes(`Order ${id} please`)), "the agent was asked");
      return JSON.stringify((await N("records.comments.list", { type, recordId })).data);
    };
    assert.ok((await comment(await deal("zqopen", false), "zqopen")).includes("zqopen"), "nothing hidden: the comment is there");
    assert.ok(!(await comment(await deal("zqhidden", true), "zqhidden")).includes("zqhidden"), "the hidden field is not in the comment");
    assert.ok(!(await comment(await deal("zqmarked", true, "deal_y"), "zqmarked", "deal_y")).includes("zqmarked"), "nor a field marked more secret than he may see");
    const twice = await deal("zqtwice", true);
    const group: string = (await call("access.groups.create", { name: "Sales" })).group.id;
    await call("access.groups.add_member", { groupId: group, member: { kind: "person", id: noah.id } });
    await share(twice, { kind: "group", id: group }, "view");
    assert.ok(JSON.stringify((await N("records.get", { type: "deal_x", recordId: twice })).data).includes("zqtwice"), "the second share shows Noah the field");
    assert.ok((await comment(twice, "zqtwice")).includes("zqtwice"), "so the comment is there");

    // the same in a channel Noah is in: what the agent says there, as he reads it
    const heard = async (thread: string): Promise<Array<{ messageId: string; body: string }>> => {
      const under = ((await N("threads.list", { parentThreadId: thread })).data.threads ?? []) as Any[];
      const lists = await Promise.all([thread, ...under.map((t) => t.threadId)].map(async (threadId) => ((await N("chat.messages.list", { threadId })).data.messages ?? []) as Any[]));
      return lists.flat().filter((m) => m.author?.id === agent && (m.body ?? "") !== "") as Array<{ messageId: string; body: string }>;
    };
    const said = async (threadId: string, recordId: string, word: string, by = O, reads = true): Promise<string> => {
      const id = String(++n), before = new Set((await heard(threadId)).map((m) => m.messageId));
      orders.set(id, { calls: reads ? [["records_get", { type: "deal_x", recordId }]] : [], says: `It says ${word}.`, ...(by === O && reads ? { word } : {}) });
      const sent = await by("chat.post", { threadId, body: `@Hand Order ${id} please`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `hp-${id}` });
      assert.equal(sent.status, 200, JSON.stringify(sent.data));
      return pumped(d, `the answer to order ${id}`, async () => {
        const fresh = (await heard(threadId)).filter((m) => !before.has(m.messageId));
        return fresh.length > 0 ? fresh.map((m) => m.body).join(" ") : null;
      });
    };
    const channel = async (memberIds: string[]): Promise<{ channelId: string; mainThreadId: string }> =>
      (await call("channels.create", { name: `deals${++n}`, visibility: "invite", memberIds, agentIds: [agent] })).channel;
    assert.ok((await said((await channel([noah.id])).mainThreadId, await deal("zqplain", false), "zqplain")).includes("zqplain"), "nothing hidden: the answer is in the channel");
    const hides = await deal("zqsecret", true), both = (await channel([noah.id])).mainThreadId;
    const there = await said(both, hides, "zqsecret");
    assert.ok(!there.includes("zqsecret"), `the hidden field is not in the channel: ${there}`);
    // read for him alone, it was never in what the agent read: he gets his answer
    assert.ok((await said(both, hides, "all fine", N)).includes("all fine"), "his own question about it is answered");

    // read for him while he saw the field, and then it is hidden from him: the agent still knows it
    const lost = await deal("zqlost", false), his1 = (await channel([noah.id])).mainThreadId;
    assert.ok((await said(his1, lost, "zqlost", N)).includes("zqlost"), "he sees it, so he gets it");
    await share(lost, { kind: "person", id: noah.id }, "edit", { hiddenFields: ["inside"] });
    assert.ok(!JSON.stringify((await N("records.get", { type: "deal_x", recordId: lost })).data).includes("zqlost"), "now it is hidden from him");
    const main = (await N("threads.list", { parentThreadId: his1 })).data.threads?.[0]?.threadId ?? his1;
    const after = await said(main, lost, "zqlost", N, false);
    assert.ok(!after.includes("zqlost"), `not from what it read before: ${after}`);

    // the agent reads it while the owner is alone there, and then he comes in
    const late = await channel([]);
    orders.set("0", { calls: [["records_get", { type: "deal_x", recordId: hides }]], says: "It says zqsecret.", word: "zqsecret" });
    const first = (await call("chat.post", { threadId: late.mainThreadId, body: "@Hand Order 0 please", mentions: [{ kind: "agent", id: agent }] }), await pumped(d, "the first answer", async () => {
      const t = ((await call("threads.list", { parentThreadId: late.mainThreadId })).threads as Any[])[0]?.threadId as string | undefined;
      const said = t ? ((await call("chat.messages.list", { threadId: t })).messages as Any[]).find((m) => m.author?.id === agent && m.body)?.body : undefined;
      return said ? { thread: t!, said: said as string } : null;
    }));
    assert.ok(first.said.includes("zqsecret"), `alone, the owner gets it: ${first.said}`);
    await call("channels.members.add", { channelId: late.channelId, personIds: [noah.id] });
    const line = await said(first.thread, hides, "zqsecret", O, false);
    assert.ok(!line.includes("zqsecret") && /privately/.test(line), `the owner gets it privately: ${line}`);
    // he asks about the same record there: the agent knows the field from before
    const his = await said(first.thread, hides, "zqsecret", N);
    assert.ok(!his.includes("zqsecret"), `also not when he asks there: ${his}`);
  }));
