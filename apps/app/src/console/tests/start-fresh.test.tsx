// Console > Space > Start fresh: what goes and what stays is read first, the owner types the company name, one press. It says that it runs and when it is done, and never offers a second press meanwhile.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { mountPage } from "./page-kit.tsx";
import { StartFreshPage } from "../pages/StartFresh.tsx";
import { setArmDelay } from "../../../../../ui/src/InlineConfirm/index.tsx";

setArmDelay(0);

const SPACE = (owner: string) => ({ space: { id: "spc_1", name: "Northwind", kind: "team", owner, createdAt: 1 } });
const PREVIEW = (over: Record<string, unknown> = {}) => ({
  space: "spc_1",
  agents: { go: 12, assistants: 4, inTrash: 2 },
  chat: { chats: 75, channels: 3, messages: 900 },
  memory: { stay: 8, go: 30, moveOut: 0 },
  computers: { folders: 2, people: 1 },
  filesGo: 5,
  files: [
    { fileId: "fil_1", ownerId: "usr_a", trashed: false, from: "Scout/plan.md", to: "Maya/plan.md" },
    { fileId: "fil_2", ownerId: "usr_b", trashed: false },
  ],
  ...over,
});
const ME = { me: { id: "usr_sample", name: "Me", role: "" } };
const wait = (ms: number): Promise<void> => act(async () => new Promise<void>((r) => setTimeout(r, ms)));

test("the lists are read first, the typed name unlocks one press, and it says when it is done", async () => {
  let last: Record<string, unknown> | undefined;
  const p = await mountPage(createRoot, <StartFreshPage pollMs={5} />, { "spaces.get": SPACE("usr_sample") }, (cap) => {
    if (cap === "agents.fresh_start.preview") return PREVIEW(last ? { last } : {});
    last = { startedAt: 1, backupId: "bak_1", agentsLeft: 12, chatsLeft: 75 };
    return { started: true, backupId: "bak_1" };
  }, ME);
  try {
    const t = p.text();
    for (const w of [
      "Everybody’s agents and chats go for good",
      "People, roles, sign-ins, files and records stay",
      "A backup is made and checked first",
      "12",
      "4 of them are Assistants",
      "75",
      "people’s own folders on agents’ computers",
    ])
      assert.ok(t.includes(w), `the page says ${w}`);
    assert.equal(p.called("agents.fresh_start.run").length, 0);
    await p.press("fresh-open");
    await p.type("fresh-name", "North");
    await p.press("fresh-confirm");
    assert.equal(p.called("agents.fresh_start.run").length, 0, "a half typed name does nothing");
    await p.type("fresh-name", "Northwind");
    await p.press("fresh-confirm");
    assert.deepEqual(
      p.called("agents.fresh_start.run").map((c) => c.input),
      [{ space: "spc_1", confirm: true }],
    );
    assert.ok(p.text().includes("Starting fresh"), "it says it runs");
    assert.ok(p.text().includes("12 agents and 75 chats still to go"));
    assert.equal(p.has("fresh-open"), false, "no second press while it runs");
    last = { startedAt: 1, doneAt: Date.UTC(2026, 11, 28), backupId: "bak_1", agentsLeft: 0, chatsLeft: 0 };
    await wait(30);
    assert.ok(p.text().includes("Started fresh on 28 December 2026"), p.text());
    const reads = p.called("agents.fresh_start.preview").length;
    await wait(30);
    assert.equal(p.called("agents.fresh_start.preview").length, reads, "it stops asking once done");
    assert.equal(p.called("agents.fresh_start.run").length, 1);
  } finally {
    p.restore();
  }
});

test("a refusal is said in the server’s words and the button stays", async () => {
  const p = await mountPage(createRoot, <StartFreshPage pollMs={5} />, { "spaces.get": SPACE("usr_sample") }, (cap) => {
    if (cap === "agents.fresh_start.preview") return PREVIEW();
    throw Object.assign(new Error("Choose where backups go first."), { code: "validation.precondition_failed" });
  }, ME);
  try {
    await p.press("fresh-open");
    await p.type("fresh-name", "Northwind");
    await p.press("fresh-confirm");
    assert.ok(p.text().includes("Choose where backups go first."), p.text());
    assert.ok(p.has("fresh-open"));
  } finally {
    p.restore();
  }
});

test("somebody who is not the owner gets one sentence and nothing is asked", async () => {
  const p = await mountPage(createRoot, <StartFreshPage />, { "spaces.get": SPACE("usr_maya") }, undefined, ME);
  try {
    assert.ok(p.text().includes("Only the owner can start fresh"));
    assert.equal(p.has("fresh-open"), false);
    assert.equal(p.called("agents.fresh_start.preview").length, 0);
  } finally {
    p.restore();
  }
});

test("one Assistant and one agent in Trash are said as one", async () => {
  const p = await mountPage(createRoot, <StartFreshPage pollMs={5} />, { "spaces.get": SPACE("usr_sample") }, () => PREVIEW({ agents: { go: 1, assistants: 1, inTrash: 1 } }), ME);
  try {
    assert.ok(p.text().includes("1 of them is an Assistant, 1 is in Trash"), p.text());
  } finally {
    p.restore();
  }
});
