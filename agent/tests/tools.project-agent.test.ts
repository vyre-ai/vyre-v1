// An agent made with agents.create and a project's id shows on the project, yet is not one of its members. So a model is not offered that field: projects.teammates.create does both.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modelSchema } from "../src/tools/catalog.ts";

const tools = (JSON.parse(readFileSync(new URL("../../generated/mcp-tools.json", import.meta.url), "utf8")) as { tools: { name: string; inputSchema: unknown }[] }).tools;
const fields = (name: string, cap: string): string[] => {
  const tool = tools.find((t) => t.name === name);
  assert.ok(tool, `${name} is a tool`);
  return Object.keys((modelSchema(tool.inputSchema, cap).schema as { properties: Record<string, unknown> }).properties);
};

test("a model makes an agent for a project in the one way that also puts it in, and can not tie one to a chat", () => {
  assert.ok(!fields("agents_create", "agents.create").includes("projectId"));
  assert.ok(!fields("agents_create", "agents.create").includes("threadId"), "a chat on it would make the person's agent that chat's hidden helper");
  assert.ok(fields("projects_teammates_create", "projects.teammates.create").includes("projectId"));
});
