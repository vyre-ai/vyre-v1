// sessions.propose_project: the list a person is shown before a brought chat becomes a project. It makes nothing, keeps to its limits, and offers only files the chat really touched.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness, NOW } from "../fixtures/harness.ts";
import { sessionsImport, sessionsList } from "../handlers/sessions.ts";
import { sessionsMakeProject, sessionsProposeProject, shaped } from "../handlers/chat-project.ts";

const bring = async (h: ReturnType<typeof harness>): Promise<string> => {
  const out = (await sessionsImport(h.ctx, {
    provider: "claude_code",
    sourceKey: "claude_code:p",
    consent: { previewedAt: NOW, confirmedAt: NOW },
    sessions: [{ sourceSessionId: "p", title: "The shop", startedAt: NOW, messages: [{ sourceMessageId: "u", role: "user", text: "Open the shop in May", at: NOW }] }],
  })) as { sessions: { conversationId: string }[] };
  return out.sessions[0]!.conversationId;
};
const ai = (h: ReturnType<typeof harness>, text: () => string): string[] => {
  const asked: string[] = [];
  h.world.handlers["engine.models_catalog"] = () => ({ accounts: [{ ref: "acc_1", kind: "subscription", usable: true, models: [{ id: "mid", tier: "standard", allowed: true, available: "ok" }] }] });
  h.world.handlers["engine.complete"] = (input: unknown) => {
    asked.push(String((input as { prompt: string }).prompt));
    return { text: text(), tokensIn: 1, tokensOut: 1 };
  };
  for (const made of ["projects.create", "goals.create", "access.audience_set"]) h.world.handlers[made] = () => assert.fail(`proposing called ${made}`);
  return asked;
};

test("the proposal is what the AI said, without files the chat never touched, and nothing is made", async () => {
  const h = harness();
  const conversationId = await bring(h);
  const asked = ai(h, () => `Here: ${JSON.stringify({ name: "Shop opening", goals: [{ title: "The shop is open", done: "First sale" }, { title: "  " }], tasks: ["Sign the lease", "Sign the lease"], files: ["made/up.md"] })}`);
  assert.deepEqual(await sessionsProposeProject(h.ctx, { conversationId }), { name: "Shop opening", goals: [{ title: "The shop is open", done: "First sale" }], tasks: ["Sign the lease"], files: [] });
  assert.match(asked[0]!, /Open the shop in May/);
});

test("an answer with nothing in it, and a chat that is not there, are said so", async () => {
  const h = harness();
  const conversationId = await bring(h);
  ai(h, () => "I cannot help with that.");
  await assert.rejects(sessionsProposeProject(h.ctx, { conversationId }), (e) => codeOf(e) === "provider.unavailable");
  await assert.rejects(sessionsProposeProject(h.ctx, { conversationId: "isc_nobody" }), (e) => codeOf(e) === "validation.not_found");
});

test("a missing license is said as that, not as a broken AI account", async () => {
  const h = harness();
  const conversationId = await bring(h);
  ai(h, () => {
    throw Object.assign(new Error("No agent works without a license code."), { code: "permission.license_required" });
  });
  await assert.rejects(sessionsProposeProject(h.ctx, { conversationId }), (e) => codeOf(e) === "permission.license_required");
});

test("a list from a page is cut to its limits", () => {
  const p = shaped({ name: "x".repeat(200), goals: Array.from({ length: 30 }, (_, i) => ({ title: `Goal ${i}` })), tasks: Array.from({ length: 30 }, (_, i) => `Task ${i}`) }, "Old chat");
  assert.deepEqual([p.name.length, p.goals.length, p.tasks.length], [80, 8, 12]);
  assert.equal(shaped({}, "Old chat").name, "Old chat");
});

test("a chat that is already a project with goals is named, and the AI is not asked again", async () => {
  const h = harness();
  const conversationId = await bring(h);
  const asked = ai(h, () => assert.fail("asked the AI"));
  h.ctx.db.run("UPDATE import_conversation SET projectId = ? WHERE conversationId = ?", "prj_1", conversationId);
  h.world.handlers["goals.list"] = () => ({ goals: [{ id: "gol_1", title: "The shop is open" }] });
  assert.equal(((await sessionsProposeProject(h.ctx, { conversationId })) as { made?: string }).made, "prj_1");
  assert.deepEqual(asked, []);
});

test("the project is closed to \"Only me\" before anything of the chat goes into it", async () => {
  const h = harness();
  const conversationId = await bring(h);
  const order: string[] = [];
  const note = (name: string, answer: unknown) => {
    h.world.handlers[name] = () => (order.push(name), answer);
  };
  note("projects.create", { projectId: "prj_1", recordId: "rec_1" });
  note("projects.get", { project: { recordId: "rec_1", folderId: "fld_1" } });
  h.world.handlers["access.audience_set"] = () => {
    order.push("access.audience_set");
    assert.equal((h.ctx.db.all("SELECT projectId FROM import_conversation WHERE conversationId = ?", conversationId)[0] as { projectId: string | null }).projectId, null, "the chat went in before the project was closed");
    return {};
  };
  note("goals.list", { goals: [] });
  note("goals.create", { goal: { id: "gol_1" } });
  await sessionsMakeProject(h.ctx, { conversationId, agentId: "agt_1", name: "Shop", goals: [{ title: "Open", done: "" }], tasks: [], files: [] });
  const closed = order.lastIndexOf("access.audience_set");
  assert.ok(closed >= 0, `never closed: ${order}`);
  assert.ok(closed < order.indexOf("goals.create"), `a goal was made before it was closed: ${order}`);
  const { sessions } = (await sessionsList(h.ctx, {})) as { sessions: { projectId?: string }[] };
  assert.equal(sessions[0]!.projectId, "prj_1");
});
