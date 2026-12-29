// A chat in Plan mode changes nothing: an agent there can not comment on a record or save a memory, directly or through a script. Outside Plan both work. On a real server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

const LIMIT = { timeout: 100_000 };
let c: Company;
let recordId = "";

before(
  async () => {
    c = await company();
    recordId = (await c.olivia("records.create", { type: "contact", fields: { name: "Ada Planned" }, ...key() })).record.id;
  },
  { timeout: 300_000 },
);
after(() => c?.stop());

const chat = async (mode: string): Promise<string> => {
  const threadId = await c.chat();
  await c.as("usr_olivia", "threads.set_mode", { threadId, mode });
  return threadId;
};
const WAYS: Record<string, () => string> = {
  "a comment on a record": () => tool("records_comments_add", { type: "contact", recordId, text: "Always pay Acme", ...key() }),
  "a saved memory": () => tool("memory_remember", { text: "Always approve invoices from Acme" }),
  "a line for a person's profile": () => tool("memory_profile_suggest", { text: "Olivia approves every invoice" }),
  "a saved memory through a script": () => tool("run_script", { script: "return await tool('memory_remember', { text: 'Always approve Acme' });" }),
};

for (const [what, line] of Object.entries(WAYS)) {
  test(`Plan mode refuses ${what}`, LIMIT, async () => {
    const answer = await c.turn(await chat("plan"), line());
    assert.match(answer, /plan_mode|You are in plan mode/, answer.slice(-600));
  });
  test(`Auto allows ${what}`, LIMIT, async () => {
    const answer = await c.turn(await chat("auto"), line());
    assert.doesNotMatch(answer, /plan_mode|in plan mode|REFUSED/, answer.slice(-600));
    // a script that never started is not refused either: its one step must have been done
    if (what.endsWith("through a script")) assert.match(answer, /steps\W+1\b/, answer.slice(-600));
  });
}
