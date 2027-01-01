// Reading a GitHub link before an install: no card in the asker's own chat, and a card everywhere the answer could reach somebody else or a stranger could have ordered it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorityWhens } from "../src/daemon/authority-whens.ts";

const ANA = "usr_ana";
const LINK = "https://github.com/anthropics/skills/tree/main/skills/internal-comms";
type World = { outside?: string[]; thread?: Record<string, unknown>; messages?: unknown[]; hasMore?: boolean };
async function asks(w: World = {}, o: { url?: string; kind?: string; thread?: string | undefined; person?: string | undefined; up?: string[] } = {}): Promise<boolean> {
  const call = async (cap: string) => (cap === "gate.text.outside" ? { outside: w.outside ?? [] } : {});
  const callAs = async (cap: string, i: unknown) => {
    const id = (i as { threadId: string }).threadId;
    if (cap === "threads.get") return { thread: id === "thr_up" ? { members: [{ id: ANA }, { id: "usr_ben" }] } : (w.thread ? { kind: "chat", ...w.thread } : { kind: "chat", members: [{ id: ANA }, { id: "agt_juno" }] }) };
    return { messages: w.messages ?? [{ author: { id: ANA } }, { author: { id: "agt_juno" } }], hasMore: w.hasMore ?? false };
  };
  const when = authorityWhens(call, (s) => s.principal.kind !== "person", () => o.up ?? ["thr_a"], callAs)["install.link_held"]!;
  const seed = { principal: { kind: o.kind ?? "agent", id: "agt_juno" }, actingFor: "person" in o ? o.person : ANA, thread: "thread" in o ? o.thread : "thr_a" };
  return when({ url: o.url ?? LINK }, seed as never);
}

test("the asker's own chat with nothing from outside: no card", async () => {
  assert.equal(await asks(), false);
});
test("a chat that read outside words asks", async () => assert.equal(await asks({ outside: ["thr_a"] }), true));
test("no chat to check asks", async () => assert.equal(await asks({}, { thread: undefined }), true));
test("nobody it is done for asks", async () => assert.equal(await asks({}, { person: undefined }), true));
test("another person in the chat, or above it, asks", async () => {
  assert.equal(await asks({ thread: { members: [{ id: ANA }, { id: "usr_ben" }] } }), true);
  assert.equal(await asks({}, { up: ["thr_a", "thr_up"] }), true);
});
test("somebody who left and whose words are still there asks, and so does a chat too long to look through", async () => {
  assert.equal(await asks({ messages: [{ author: { id: "usr_ben" } }] }), true);
  assert.equal(await asks({ hasMore: true }), true);
});
test("a channel or a project chat asks", async () => {
  assert.equal(await asks({ thread: { channelId: "chn_1", members: [{ id: ANA }] } }), true);
  assert.equal(await asks({ thread: { projectId: "prj_1", members: [{ id: ANA }] } }), true);
});
test("a chat that others read through what it belongs to asks, and so does one the asker is not in", async () => {
  for (const more of [{ scopeType: "task" }, { scopeType: "run" }, { scopeType: "goal" }, { recordId: "rec_1" }, { folderId: "fld_1" }, { kind: "thread" }, { kind: "run" }, { parentThreadId: "thr_gone" }])
    assert.equal(await asks({ thread: { members: [{ id: ANA }], ...more } }), true, JSON.stringify(more));
  assert.equal(await asks({ thread: { members: [] } }), true);
  assert.equal(await asks({ thread: { kind: "ask", starter: ANA, members: [] } }), false);
});
test("any address that is not a GitHub repository asks", async () => {
  assert.equal(await asks({}, { url: "https://example.com/mcp" }), true);
  assert.equal(await asks({}, { url: "https://github.com/a/b/blob/main/SKILL.md" }), true);
});
test("an outside app or a service still asks, and a person is never held", async () => {
  assert.equal(await asks({}, { kind: "actor" }), true);
  assert.equal(await asks({}, { kind: "service" }), true);
  assert.equal(await asks({}, { kind: "person" }), false);
});
