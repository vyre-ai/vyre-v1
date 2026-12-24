// An agent from outside (Claude Code) works in no chat. What it read is remembered all the same, so its person is asked before its words reach somebody who may not open what they came from.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
import type { Json } from "./support/outside-client.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a task needs a licensed Space
const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } };
const WORDS = /310k/;
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `outside-words-${++n}` });

for (const setup of [false, true])
  withOutsideSpace(`closed words of an outside agent wait for its person${setup ? ", also when it may set things up" : ""}`, async (s: Json, owner: Json, mcp: Json) => {
    const c = new Client(mcp, {}, "Claude Code");
    await signIn(s, c, owner, { setup });
    await c.rpc("initialize", INIT);
    const noah = s.signedIn("usr_noah");
    const mine = async (cap: string, input: object): Promise<Json> => expectStatus(await s.call(cap, owner, { ...input, ...key() }), 200, cap);
    const noahSees = async (cap: string, input: object): Promise<string> => JSON.stringify((await s.call(cap, noah, input)).body);
    const his = (await mine("tasks.create", { title: "Call the client", assigned: { kind: "person", id: "usr_noah" } })).task.id;
    const write = async (summary: string): Promise<string> => JSON.stringify((await c.tool("tasks_update", { taskId: his, summary, ...key() })).json);

    // ordinary work: it read a task everybody may open, and nobody is asked
    await c.tool("tasks_get", { taskId: his });
    const clean = await write("Ask about parking");
    assert.doesNotMatch(clean, /"held":true/, clean);
    assert.match(await noahSees("tasks.get", { taskId: his }), /Ask about parking/, clean);

    const diary = (await mine("agents.create", { name: "Diary", role: "Helps", sharing: "me" })).agent.agentId;
    const closed = (await mine("tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: diary } })).task.id;
    assert.doesNotMatch(await noahSees("tasks.get", { taskId: closed }), WORDS, "closed to Noah");
    assert.match(JSON.stringify((await c.tool("tasks_get", { taskId: closed })).json), WORDS, "the agent reads it for its person");

    assert.match(await write("Walk away at 310k"), /held/);
    assert.match(JSON.stringify((await c.tool("tasks_create", { title: "New one 310k", ...key() })).json), /held/);
    assert.match(JSON.stringify((await c.tool("access_share", { resource: { type: "task", id: closed }, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() })).json), /held/);
    assert.doesNotMatch(await noahSees("tasks.get", { taskId: his }), WORDS);
    assert.doesNotMatch(await noahSees("tasks.get", { taskId: closed }), WORDS);
    assert.doesNotMatch(await noahSees("tasks.list", { scope: "all", limit: 500 }), WORDS, "nor in a list, where the requests for her yes would be");
  });
