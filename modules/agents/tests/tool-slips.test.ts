// A slip in an agent.toml that would loosen a limit is an error, so the last good limits keep running. A slip that opens nothing is only said.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkToml } from "../projections.ts";

const file = (body: string): string => `name = "Odile"\n${body}\n`;
const loosening = [
  [`[tools]\ndenied = ["Recrods"]`, /Recrods/],
  [`[tools]\ndenied = ["record"]`, /record/],
  [`[tools]\ndenied = ["records query"]`, /records query/],
  [`[tools]\ndenied = ["records.*"]`, /records\.\*/],
  [`[tools]\ndeny = ["records"]`, /tools\.deny/],
  [`[tools]\nDenied = ["records"]`, /tools\.Denied/],
  [`[tools]\nalowed = ["records"]`, /tools\.alowed/],
  [`[Tools]\ndenied = ["records"]`, /Tools/],
  [`[tool]\ndenied = ["records"]`, /tool/],
  [`toolsDenied = ["records"]`, /toolsDenied/],
  [`[limits]\ndenied = ["records"]`, /limits\.denied/],
  [`[computer]\ndenied = ["records"]`, /computer\.denied/],
  [`[helpers]\ndenied = ["records"]`, /helpers\.denied/],
  [`[limits.x]\ndenied = ["records"]`, /limits\.x\.denied/],
  [`[memory.a.b]\ndenied = ["records"]`, /memory\.a\.b\.denied/],
  [`memory = { more = { denied = ["records"] } }`, /memory\.more\.denied/],
  [`[computer]\nmore = { denied = ["records"] }`, /computer\.more\.denied/],
  [`[vault.keys]\ndenied = ["records"]`, /vault\.keys\.denied/],
  [`[vault]\ndenied = ["records"]`, /vault\.denied/],
  [`[memory]\nallowed = ["chats"]`, /memory\.allowed/],
  [`[approvals]\ndeny = ["records"]`, /approvals\.deny/],
  [`[[routines]]\nname = "Morning"\ndenied = ["records"]`, /routines\.denied/],
  [`[memory.tools]\ndenied = ["records"]`, /memory\.tools/],
  [`limits = { x = { denied = ["records"] } }`, /limits\.x\.denied/],
  [`[limits]\nx = { denied = ["records"] }`, /limits\.x\.denied/],
] as const;

for (const [body, said] of loosening)
  test(`refused, naming the word: ${body.replaceAll("\n", " ")}`, () => {
    const c = checkToml(file(body));
    assert.equal(c.ok, false);
    assert.match(c.errors.map((e) => e.message).join(" "), said);
  });

test("what still obeys or opens nothing is only said", () => {
  for (const body of [
    `[tools]\ndenied = ["Records", "records.query", "Bash", "records"]`,
    `[tools]\nallowed = ["recrods"]`,
    `[tools]\ndenied = ["web"]\n[limits]\nspend = 5`,
  ])
    assert.equal(checkToml(file(body)).ok, true, body);
});

test("a name the agent already had does not stop a later save", () => {
  assert.equal(checkToml(file(`[tools]\ndenied = ["nosuchtool"]`), { held: ["nosuchtool"] }).ok, true);
});

test("a wrong line that was already saved does not stop a later save, and is said; a new one is still refused", () => {
  for (const old of [`[computer]\ndenied = ["records"]`, `[tools]\ndeny = ["records"]`, `[limits]\ndenied = ["records"]`, `toolsDenied = ["records"]`]) {
    const later = checkToml(file(`description = "Books"\n${old}`), { before: file(old) });
    assert.equal(later.ok, true, old);
    assert.match(later.warnings.map((w) => w.message).join(" "), /limits nothing/, old);
    assert.equal(checkToml(file(`${old}\n[helpers]\ndenied = ["records"]`), { before: file(old) }).ok, false, old);
  }
});

test("an old wrong line that now says something else is refused like a new one", () => {
  const pairs = [
    [`[tools]\ndeny = ["web"]`, `[tools]\ndeny = ["records"]`],
    [`[tools]\ndeny = ["web"]`, `[tools]\ndeny = ["web", "records"]`],
    [`[memory]\ndenied = ["web"]`, `[memory]\ndenied = ["records"]`],
    [`[limits]\ndenied = ["web"]`, `[limits]\ndenied = ["records"]`],
    [`[computer]\nmore = { denied = ["web"] }`, `[computer]\nmore = { denied = ["records"] }`],
    [`toolsDenied = ["web"]`, `toolsDenied = ["records"]`],
  ] as const;
  for (const [before, now] of pairs) assert.equal(checkToml(file(now), { before: file(before) }).ok, false, now);
});
