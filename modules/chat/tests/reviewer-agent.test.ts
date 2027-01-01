// "Who reviews": the chosen agent does the check, still under the reviewer title (plan mode). A gone one falls back to the built-in, and says so.
import test from "node:test";
import assert from "node:assert/strict";
import { startReviewer } from "../handlers/reviewer-call.ts";
import { REVIEW_TITLE } from "../../../lib/reviewer.ts";
import type { ChatCtx } from "../projections.ts";

const run = async (chosen: string, o: { members?: string[]; channelId?: string; owner?: string; reach?: string; scopeType?: string } = {}) => {
  const started: Array<{ title: string; agentId?: string }> = [];
  const notes: string[] = [];
  const ctx = {
    db: { all: (sql: string) => (sql.includes("chat_thread_member") ? (o.members ?? ["usr_1"]).map((principal) => ({ principal })) : []), get: () => undefined },
    call: async (name: string, input: { key?: string; title: string; agentId?: string }) => {
      if (name === "settings.get") return { row: { value: input.key === "chat.reviewer_agent" ? chosen : "" } };
      if (name === "agents.list") return { agents: [{ agentId: "agt_mine", name: "Mira", ownerId: o.owner ?? "usr_1" }] };
      started.push(input);
      return {};
    },
    log: { warn: () => {} },
  } as unknown as ChatCtx;
  assert.equal(await startReviewer(ctx, { id: "thr_1", kind: "chat", starter: "usr_1", ...(o.channelId ? { channelId: o.channelId } : {}), ...(o.reach ? { reach: o.reach, projectId: "prj_1" } : {}), ...(o.scopeType ? { scopeType: o.scopeType } : {}) } as never, "usr_1", (w) => notes.push(w)), "");
  assert.equal(started.length, 1);
  assert.equal(started[0]!.title, REVIEW_TITLE);
  return { agentId: started[0]!.agentId, notes };
};

test("the built-in reviewer names no agent", async () => {
  assert.deepEqual(await run(""), { agentId: undefined, notes: [] });
});

test("the chosen agent does the review", async () => {
  assert.deepEqual(await run("agt_mine"), { agentId: "agt_mine", notes: [] });
});

test("a chosen agent that is gone is said, and the built-in one checks", async () => {
  const r = await run("agt_gone");
  assert.equal(r.agentId, undefined);
  assert.match(r.notes[0]!, /not there any more/);
});

test("where anyone else can read, the built-in one checks and says why", async () => {
  for (const o of [{ members: ["usr_1", "usr_2"] }, { members: ["usr_1", "grp_ops"] }, { channelId: "chn_1" }, { reach: "project" }, { scopeType: "task" }]) {
    const r = await run("agt_mine", o);
    assert.equal(r.agentId, undefined, JSON.stringify(o));
    assert.match(r.notes[0]!, /Other people can read this chat/);
  }
});

test("somebody else's agent never reviews for you", async () => {
  const r = await run("agt_mine", { owner: "usr_2" });
  assert.equal(r.agentId, undefined);
  assert.match(r.notes[0]!, /belongs to somebody else/);
});
