// The capability map: every tool and kind it names exists, every area of the catalog has one, it stays short, and it rides in the stable rules section of every turn.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAPABILITY_MAP } from "../capability-map.ts";
import { estimateTokens } from "../../../lib/reply-format.ts";

const tools = (
  JSON.parse(readFileSync(new URL("../../../generated/mcp-tools.json", import.meta.url), "utf8")) as {
    tools: { name: string; toolset: string }[];
  }
).tools;
const names = new Set(tools.map((t) => t.name));

/** What the map names: whole tools ("search_query") and the beginnings of a kind ("mail_"). */
const said = [...new Set(CAPABILITY_MAP.match(/\b[a-z]+(?:_[a-z]+)*_?(?=[\s,.;:)])/g) ?? [])].filter((w) => w.includes("_"));
const kinds = said.filter((w) => w.endsWith("_"));
/** The client's own way to call a found tool (agent/src/mcp/server.ts), not one of the catalog. */
const CLIENT = "use_tool";

test("every tool and every kind the map names is real", () => {
  assert.ok(kinds.length > 40, `${kinds.length} kinds`);
  assert.deepEqual(
    said.filter((w) => w !== CLIENT && !(w.endsWith("_") ? tools.some((t) => t.name.startsWith(w)) : names.has(w))),
    [],
  );
});

test("it is short: under 450 tokens", () => {
  const t = estimateTokens(CAPABILITY_MAP);
  assert.ok(t > 200 && t < 450, `${t} tokens`);
});

test("every area an agent works in has a kind named", () => {
  for (const set of ["inbox", "files", "records", "memory", "tasks", "vault", "chats", "agents", "automations", "computer", "terminal", "sites"])
    assert.ok(
      tools.some((t) => t.toolset === set && kinds.some((k) => t.name.startsWith(k))),
      `no kind of ${set}`,
    );
});

test("it is in the stable rules section of a turn's context", async () => {
  const src = readFileSync(new URL("../context.ts", import.meta.url), "utf8");
  // the text of the add("rules", true, ...) call itself, to its own closing parenthesis, so CAPABILITY_MAP in a later section does not count
  const open = src.search(/add\(\s*"rules",\s*true,/);
  assert.ok(open >= 0, 'an add("rules", true, ...) call');
  const start = src.indexOf("(", open);
  let depth = 0;
  let end = -1;
  let quote = "";
  for (let i = start; i < src.length && end < 0; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) end = i;
  }
  assert.ok(end > start, "the rules call closes");
  const call = src
    .slice(start + 1, end)
    .trimEnd()
    .replace(/,$/, "");
  assert.match(call, /(?:^|[\s+])CAPABILITY_MAP$/, "CAPABILITY_MAP is the last part of the rules text");
});

test("the stable rules ask for independent tool calls to be made together", () => {
  const src = readFileSync(new URL("../context.ts", import.meta.url), "utf8");
  assert.match(src, /When steps do not depend on each other, call their tools together in one step/);
});
