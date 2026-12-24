// A tool an agent may not use must be named right: a wrong name would be saved and forbid nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { onFileVersion } from "../handlers/crud.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Said = { agent: { agentId: string; toolsDenied: string[] } };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: object) => Promise<Said>>;
const said = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as { error: { message: string } }).error.message;
  }
  assert.fail("the call was accepted");
};

test("a name Vyre does not know is refused with the right one offered, and names it knows are saved", async () => {
  const hn = harness({ allow: () => true });
  const agentId = (await h["agents.create"]!(hn.ctx, { name: "Intake", idempotencyKey: "c1" })).agent.agentId;
  const deny = (name: string) => h["agents.update"]!(hn.ctx, { agentId, patch: { toolsDenied: [name] } });
  assert.equal(await said(deny("Records")), 'Vyre has no tool called "Records". Did you mean "records"?');
  assert.equal(await said(deny(" records ")), 'Vyre has no tool called " records ". Did you mean "records"?');
  // The 1.0 spelling of a tool Vyre has is not a slip: it is taken and saved the new way.
  assert.deepEqual((await deny("records.query")).agent.toolsDenied, ["records_query"]);
  assert.equal(await said(deny("mcp__vyre__records_query")), 'Vyre has no tool called "mcp__vyre__records_query". Did you mean "records_query"?');
  assert.equal(await said(deny("Bash")), 'Vyre has no tool called "Bash". Did you mean "terminal"?');
  assert.equal(await said(deny("nosuchtool")), 'Vyre has no tool called "nosuchtool".');
  assert.match(await said(h["agents.create"]!(hn.ctx, { name: "Other", idempotencyKey: "c2", tools: { allowed: ["Recrods"], denied: [] } })), /no tool called "Recrods"/);
  assert.match(await said(h["agents.update"]!(hn.ctx, { agentId, patch: { toolsAllowed: ["recrods"] } })), /no tool called "recrods"/);
  const out = await h["agents.update"]!(hn.ctx, { agentId, patch: { toolsDenied: ["records", "records_query", "terminal", "web", "web_fetch", "files_write"] } });
  assert.equal(out.agent.toolsDenied.length, 6);
});

test("limits copied from work leave out unknown names, say which, and never turn 'only these' into every tool", async () => {
  const hn = harness({ allow: () => true });
  const make = (key: string, tools: { allowed: string[]; denied: string[] }) =>
    h["agents.create"]!(hn.ctx, { name: key, idempotencyKey: key, tools, copiedTools: true }) as Promise<Said & { leftOut?: string[]; agent: { toolsAllowed: string[] } }>;
  const some = await make("Pricer", { allowed: ["chats", "nothing.like.this"], denied: ["Records", "no.such.tool"] });
  assert.deepEqual(some.agent.toolsAllowed, ["chats"]);
  assert.deepEqual(some.agent.toolsDenied, ["records"], "a name still obeyed stays forbidden");
  assert.deepEqual(some.leftOut, ["nothing.like.this", "no.such.tool"]);
  assert.match(await said(make("Wide", { allowed: ["nothing.like.this"], denied: [] })), /no tool that can be copied/);
});

test("a copy never turns on a 1.0 name that opened nothing on the agent it came from", async () => {
  const hn = harness({ allow: () => true });
  const make = (key: string, allowed: string[]) =>
    h["agents.create"]!(hn.ctx, { name: key, idempotencyKey: key, tools: { allowed, denied: ["records.create"] }, copiedTools: true }) as Promise<{ leftOut?: string[]; agent: { toolsAllowed: string[]; toolsDenied: string[] } }>;
  const some = await make("Copy", ["chats", "records.query"]);
  assert.deepEqual(some.agent.toolsAllowed, ["chats"]);
  assert.deepEqual(some.leftOut, ["records.query"]);
  assert.equal(some.agent.toolsDenied.length, 1, "what was forbidden the 1.0 way stays forbidden");
  assert.match(await said(make("Only", ["records.query"])), /no tool that can be copied/);
});

test("an agent whose saved file has a wrongly placed limit can still be changed in Settings", async () => {
  const hn = harness({ allow: () => true });
  const { agent } = (await h["agents.create"]!(hn.ctx, { name: "Books", idempotencyKey: "b1" })) as { agent: { agentId: string; tomlText?: string } };
  const row = hn.ctx.db.all("SELECT tomlText, tomlFileId FROM agents_agent WHERE id = ?", agent.agentId)[0] as { tomlText: string; tomlFileId: string };
  const saved = `${row.tomlText}\n[computer]\ndenied = ["records"]\n`;
  await hn.ctx.call("files.write", { fileId: row.tomlFileId, content: { text: saved } });
  hn.ctx.db.run("UPDATE agents_agent SET tomlText = ? WHERE id = ?", saved, agent.agentId);
  const role = (await h["agents.update"]!(hn.ctx, { agentId: agent.agentId, patch: { role: "Keeps the books" } })) as { agent: { toolsDenied: string[] } };
  assert.deepEqual(role.agent.toolsDenied, []);
  const limit = (await h["agents.update"]!(hn.ctx, { agentId: agent.agentId, patch: { toolsDenied: ["records"] } })) as { agent: { toolsDenied: string[] } };
  assert.deepEqual(limit.agent.toolsDenied, ["records"]);
});

test("a file with an old wrongly placed limit can still be edited by hand, and the edit takes effect", async () => {
  const hn = harness({ allow: () => true });
  const { agent } = (await h["agents.create"]!(hn.ctx, { name: "Books", idempotencyKey: "h1" })) as { agent: { agentId: string } };
  const row = () => hn.ctx.db.all("SELECT tomlText, tomlFileId, configError FROM agents_agent WHERE id = ?", agent.agentId)[0] as { tomlText: string; tomlFileId: string; configError: string | null };
  const saved = `${row().tomlText}\n[computer]\ndenied = ["records"]\n`;
  await hn.ctx.call("files.write", { fileId: row().tomlFileId, content: { text: saved } });
  hn.ctx.db.run("UPDATE agents_agent SET tomlText = ? WHERE id = ?", saved, agent.agentId);
  const edited = saved.replace("denied = []", 'denied = ["records"]');
  const { versionId } = (await hn.ctx.call("files.write", { fileId: row().tomlFileId, content: { text: edited } })) as { versionId: string };
  await onFileVersion(hn.ctx, { payload: { fileId: row().tomlFileId, versionId, by: "usr_writer" } } as never);
  assert.equal(row().configError, null);
  assert.equal(row().tomlText, edited);
});
