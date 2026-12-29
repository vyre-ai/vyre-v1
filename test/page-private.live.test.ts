// A page an agent makes for the person who asked, which only that person can open, goes up with no question: also in a project chat, under a new title, and after outside words were read.
import test from "node:test";
import assert from "node:assert/strict";
import { pageWorld } from "./page-hold-kit.ts";

test("a private page asks nothing: in a project chat, again under a new title", { timeout: 400_000 }, async (t) => {
  const { ok, agent, q, start, holds, sites, writes, sayIn, tool, id, key } = await pageWorld(t);
  const project = await ok("projects.create", { type: "project", title: "Website" });
  const projectId = String(project["projectId"] ?? project["record"]?.["id"] ?? project["project"]?.["id"] ?? project["id"]);
  const thread = String((await ok("chat.start", { kind: "chat", agentIds: [agent.id], scopeType: "project", scopeId: projectId }))["thread"].threadId);
  await sayIn(thread, "TOOL inbox_needs_match {}", () => q("gate_taint", "SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", thread).length > 0);
  await sayIn(thread, tool("artifact_publish", { title: "zoom findings", html: "<p>1</p>", ...key() }), () => writes("zoom findings") === 1);
  assert.deepEqual(holds(thread), [], "new page");
  await sayIn(thread, tool("artifact_publish", { title: "zoom and responsiveness findings", artifactId: id("zoom findings"), html: "<p>2</p>", ...key() }), () => writes("zoom findings") === 2 || writes("zoom and responsiveness findings") > 0);
  assert.deepEqual(holds(thread), [], "same page under a new title");
  await sayIn(thread, tool("artifact_publish", { title: "a second page", html: "<p>3</p>", ...key() }), () => writes("a second page") === 1);
  assert.deepEqual(holds(thread), [], "a second new page in the project");
});
