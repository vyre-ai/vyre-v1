// The document-service skill names only tools that exist, keeps its steps in order, and stays industry-neutral.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { registry } from "../../generated/registry.ts";

const text = fs.readFileSync(new URL("./draft-from-document-service/SKILL.md", import.meta.url), "utf8");
const toolName = (c: { name: string; surfaces?: { mcp?: { name?: string } } }): string =>
  c.surfaces?.mcp?.name ?? c.name.replaceAll(".", "_");
const tools = new Set(
  (registry.capabilities as unknown as { name: string; surfaces?: { mcp?: { name?: string } } }[])
    .filter((c) => c.surfaces?.mcp)
    .map(toolName),
);
// the five tools the connected service offers; they live on that server, not in Vyre
const service = ["find_matter", "list_documents", "matter_details", "save_details", "generate_documents"];

test("the Vyre tools it names exist", () => {
  const named = [...new Set([...text.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1] as string))].filter(
    (n) => !service.includes(n) && n !== "idempotencyKey",
  );
  assert.ok(named.length >= 5);
  assert.deepEqual(
    named.filter((n) => !tools.has(n)),
    [],
  );
});

test("it describes every service tool, in the order a draft needs them", () => {
  const at = service.map((n) => text.indexOf(`\`${n}\``, text.indexOf("## Steps")));
  assert.ok(
    at.every((i) => i > 0),
    "each service tool appears in the steps",
  );
  assert.ok(at[0]! < at[2]! && at[2]! < at[3]! && at[3]! < at[4]!, "find, read missing, save, generate");
});

test("it asks once, files the result in the record's folder and names what is blank", () => {
  assert.match(text, /Ask once/);
  assert.match(text, /`projects_files_folder`/);
  assert.match(text, /`files_create`/);
  assert.match(text, /still blank/i);
  assert.match(text, /more than one match/i);
});

test("it is industry-neutral and carries no secret or address", () => {
  const words = /\b(law|legal|attorney|lawyer|estate|trust|deed|probate|court|client file)\b/i;
  assert.equal(words.exec(text)?.[0] ?? null, null);
  assert.doesNotMatch(text, /https?:\/\//);
  assert.match(text, /^---\nname: draft-from-document-service\n/);
});
