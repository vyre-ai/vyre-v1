// live.ts over a fake capability client and the real live provider: one capability for each name, and a refusal, never an invention, for the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import type { Done, Item, Probe, Version } from "./queries.ts";
const perms = { scripts: [], mcpServers: [], network: ["api.example.com"], vaultKeys: ["#Notion_key"] };
const page = {
  me: "usr_1",
  agents: [{ agentId: "agt_1", name: "Mira" }, { agentId: "agt_2", name: "Otto" }],
  mine: [{ skillId: "sko_1", name: "pdf", description: "Read a PDF.", source: "upload", origin: "me", agents: ["*"], enabled: true, perms, sharedWith: [], updatedAt: 1700000000000 },
    { skillId: "sko_2", name: "old", description: "Old one.", source: "upload", origin: "me", agents: ["agt_1"], enabled: false, perms, sharedWith: ["*"], updatedAt: 1700000000000 }],
  waiting: [{ skillId: "sko_3", name: "cold", description: "From a link.", sharerName: "Sage", toSpace: false, source: "link:https://x.example/s", perms, state: "waiting", growth: [], agents: [], enabled: false, updatedAt: 1 }],
  shared: [{ skillId: "sko_5", name: "brief", description: "Write a brief.", sharerName: "Sage", toSpace: false, source: "upload", perms, state: "added", growth: [], agents: ["*"], enabled: true, updatedAt: 1 },
    { skillId: "sko_6", name: "noise", description: "Dismissed.", sharerName: "Sage", toSpace: false, source: "upload", perms, state: "not_now", growth: [], agents: ["*"], enabled: true, updatedAt: 1 }], space: [{ skillId: "sko_4", name: "voice", description: "How we sound.", source: "upload", enabled: true, perms }],
};
const home = { mine: [{ key: "notion", kind: "mcp", name: "notion", title: "Notion", scope: "mine", connectionId: "mcs_1", owner: "usr_9f", share: [], address: "https://mcp.notion.com/mcp", enabled: true, health: "needs_signin", tools: 12, usedBy: ["agt_1"], keys: ["#Notion_key"], canManage: true }], space: [], agents: [] };


function fake() {
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      if (cap === "skills.page") return page;
      if (cap === "plugins.connections.home") return home;
      if (cap === "skills.history") return { revisions: [{ rev: 2, by: "Mira", authorKind: "agent", summary: "Shorter.", at: 1700000000000 }, { rev: 1, by: "You", authorKind: "person", summary: "First.", at: 1690000000000 }] };
      if (cap === "plugins.connection.add_mine") return { connection: { connectionId: "mcs_9" } };
      if (cap === "plugins.registry.search") return { entries: [{ remote: { url: "https://mcp.asana.com/sse" } }] };
      return {};
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock()) };
}
const ctxOf = (data: ReturnType<typeof fake>["data"]) => ({ theme: "light" as const, now: () => 0, later: () => () => {}, data, onAction: () => {}, onOpen: () => {} });

test("the skills and the connectors are two reads, with state from enabled and from where it came", async () => {
  const { data, calls } = fake();
  const items = [...((await data.get("learn.skills", {})) as Item[]), ...((await data.get("learn.connectors", {})) as Item[])];
  assert.deepEqual(calls.map((c) => c.cap), ["skills.page", "plugins.connections.home"]);
  const by = (id: string) => items.find((x) => x.id === id)!;
  assert.equal(by("sko_1").state, "inuse");
  assert.equal(by("sko_1").last, "2023-11-14");
  assert.equal(by("sko_2").state, "retired");
  assert.equal(by("sko_2").reach, "everyone");
  assert.equal(by("sko_3").state, "held");
  assert.equal(by("sko_3").origin, "outside");
  assert.equal(by("sko_4").reach, "everyone");
  assert.equal(by("mcs_1").kind, "connection");
  assert.equal(by("mcs_1").by.name, "You", "your own connector says You, not the code of your account");
  assert.deepEqual(by("mcs_1").needs.hosts, ["mcp.notion.com"]);
  assert.deepEqual(by("mcs_1").needs.keys, ["#Notion_key"]);
  assert.match(by("mcs_1").line, /needs signin/);
  assert.equal(by("sko_1").agents.every((a) => a.on), true);
});

test("a skill somebody shared stays in the list after it was added, and a dismissed one does not", async () => {
  const items = (await fake().data.get("learn.skills", {})) as Item[];
  const added = items.find((x) => x.id === "sko_5");
  assert.equal(added?.state, "inuse");
  assert.equal(added?.by.name, "Sage");
  assert.ok(!items.some((x) => x.id === "sko_6"));
});

test("a skill from a link says what it asks for, nothing it does not know, and Deny leaves no Undo that would add it", async () => {
  const { data, calls } = fake();
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(data), view: "know" });
  await flush();
  el.press("open", "sko_3");
  await flush();
  assert.match(el.text, /came from outside, from a link: https:\/\/x\.example\/s/);
  assert.match(el.text, /It asks to reach api\.example\.com and to use the key #Notion_key\./);
  assert.match(el.text, /all your agents can use it/);
  assert.doesNotMatch(el.text, /Leads table|held|once|Not used yet|testing/i);
  el.press("retire", "sko_3");
  await flush();
  assert.deepEqual(calls.filter((c) => c.cap === "skills.shared.decide").map((c) => c.input), [{ skillId: "sko_3", decision: "not_now" }]);
  assert.ok(!el.has("undo"));
});

test("one skill's versions come from skills.history", async () => {
  const { data, calls } = fake();
  const vs = (await data.get("learn.versions", { id: "sko_1" })) as Version[];
  assert.deepEqual(calls.at(-1), { cap: "skills.history", input: { skillId: "sko_1" } });
  assert.deepEqual(vs.map((v) => v.id), ["v2", "v1"]);
  assert.equal(vs[0]!.by.agent, true);
});

test("archive, bring back, allow, share and agents reach their capabilities", async () => {
  const { data, calls } = fake();
  await data.act("learn.skill.state", { id: "sko_1", state: "retired" });
  assert.deepEqual(calls.at(-1), { cap: "skills.mine.set", input: { skillId: "sko_1", enabled: false } });
  await data.act("learn.skill.decide", { id: "sko_3", state: "trial" });
  assert.deepEqual(calls.at(-1), { cap: "skills.shared.decide", input: { skillId: "sko_3", decision: "add" } });
  await data.act("learn.skill.decide", { id: "sko_3", state: "retired" });
  assert.deepEqual(calls.at(-1), { cap: "skills.shared.decide", input: { skillId: "sko_3", decision: "not_now" } });
  await data.act("learn.connector.state", { id: "mcs_1", state: "retired" });
  assert.deepEqual(calls.at(-1), { cap: "plugins.connection.update", input: { connectionId: "mcs_1", enabled: false } });
  await data.act("learn.skill.reach", { id: "sko_1", reach: "everyone" });
  assert.deepEqual(calls.at(-1), { cap: "skills.share", input: { skillId: "sko_1", space: true } });
  await data.act("learn.skill.reach", { id: "sko_2", reach: "me" });
  assert.deepEqual(calls.at(-1), { cap: "skills.share", input: { skillId: "sko_2", stop: true } });
  await data.act("learn.connector.reach", { id: "mcs_1", reach: "everyone" });
  assert.deepEqual(calls.at(-1), { cap: "plugins.connection.update", input: { connectionId: "mcs_1", share: ["everyone"] } });
  await data.act("learn.skill.agent", { id: "sko_1", agents: ["agt_1"] });
  assert.deepEqual(calls.at(-1), { cap: "skills.mine.set", input: { skillId: "sko_1", agents: ["agt_1"] } });
  await data.act("learn.skill.restore", { id: "sko_1", version: "v1", previous: true });
  assert.deepEqual(calls.at(-1), { cap: "skills.undo", input: { skillId: "sko_1" } });
});

test("a change the product cannot make is refused in plain words and calls nothing", async () => {
  const { data, calls } = fake();
  const n = calls.length;
  await assert.rejects(() => data.act("learn.skill.reach", { id: "sko_1", reach: "people" }), /Sharing with some people from here is not possible\./);
  await assert.rejects(() => data.act("learn.skill.state", { id: "sko_1", state: "trial" }), /Testing is not possible\./);
  await assert.rejects(() => data.act("learn.skill.restore", { id: "sko_1", version: "v1", previous: false }), /Restoring an older version/);
  assert.equal(calls.length, n);
});

test("connect reads a catalog address, then adds it for you only, sign-in by OAuth; no key value is sent", async () => {
  const { data, calls } = fake();
  const p = (await data.get("learn.probe", { name: "Asana" })) as Probe;
  assert.equal(p.addr, "https://mcp.asana.com/sse");
  assert.equal(p.unknown, true);
  const r = (await data.act("learn.connect", { name: "Asana", addr: p.addr, agents: [] })) as Done;
  assert.equal(r.id, "mcs_9");
  assert.deepEqual(calls.at(-1)!.input, { name: "asana", title: "Asana", url: "https://mcp.asana.com/sse", auth: "oauth", source: "paste" });
});

test("what has no capability behind it is not mapped: refused, never invented", async () => {
  const { data, calls } = fake();
  const n = calls.length;
  for (const [a, i] of [["learn.tool", { id: "mcs_1", index: 0, on: true }], ["learn.suggestion", { id: "sko_1", suggestion: "s", take: true }], ["learn.say", { id: "sko_1", text: "x" }], ["learn.send", { id: "sko_1", mode: "copy" }], ["learn.teach", { agent: "agt_1", what: "x" }]] as const) {
    await assert.rejects(() => data.act(a, i), /not available/, a);
  }
  assert.equal(await data.get("learn.place", {}), null);
  assert.equal(calls.length, n);
});

test("a connection's record is plain: who connected it, who used it, where its sign-in lives", async () => {
  const { data } = fake();
  const r = (await data.get("learn.record", { id: "mcs_1" })) as { head: string; vault: string; use: { id: string }[] } | null;
  assert.equal(r?.head, "Connected by You");
  assert.equal(r?.vault, "The sign-in is in the Vault.");
  assert.deepEqual(r?.use.map((u) => u.id), ["agt_1"]);
  assert.equal(await data.get("learn.record", { id: "nope" }), null);
});

test("the surface renders and works from the live provider", async () => {
  const { data, calls } = fake();
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(data), view: "know" });
  await flush();
  assert.match(el.text, /follows 3 skills and has 1 connector\s?: 0 apps its agents learned and 1 MCP server\./);
  assert.match(el.text, /Cold email checklist|cold/);
  el.press("open", "sko_1");
  await flush();
  assert.match(el.text, /v2 .*Mira\. Shorter\./);
  el.press("retire", "sko_1");
  await flush();
  assert.ok(calls.some((c) => c.cap === "skills.mine.set"));
  assert.ok(!JSON.stringify(calls).includes("secret"));
});

test("sending to a person never says Sent when the product cannot do it", async () => {
  const { data } = fake();
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(data), view: "item", id: "sko_1" });
  await flush();
  el.press("owncopy", "sko_1"); await flush();
  assert.doesNotMatch(el.text, /Sent to/);
  assert.match(el.text, /This does not work here\./);
});
