// How often an agent's steps work the first time, from the real turns a Space keeps. Reads modules.db and logs.db, read only, and prints counts and tool names: no words from a chat, no inputs, no ids.
// It imports nothing of Vyre, so it runs on any installed version:
//   node scripts/agent-steps.mjs <data folder of the Space> [days=7] [--json]
//   docker exec -i <container> node --input-type=module - <data folder> [days] < scripts/agent-steps.mjs
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2).filter((a) => a !== "-");
const asJson = args.includes("--json");
const [dir, daysArg] = args.filter((a) => a !== "--json");
if (!dir || !existsSync(join(dir, "modules.db"))) {
  console.error("usage: node agent-steps.mjs <folder that holds modules.db and logs.db> [days] [--json]");
  process.exit(2);
}
const days = Number(daysArg ?? 7);
const since = Date.now() - days * 86_400_000; // standard-ok: a script a person runs by hand, no kernel clock there
const open = (name) => (existsSync(join(dir, name)) ? new DatabaseSync(join(dir, name), { readOnly: true }) : null);
const has = (db, table) =>
  db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
const parse = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const bump = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n);
const top = (o, n = 15) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
/** A tool's own name, without the prefix a program puts before it. A name that is not a plain tool name is not printed. */
const plain = (name) => {
  const n = String(name ?? "").replace(/^mcp__[a-z0-9-]+__/i, "");
  return /^[A-Za-z][\w.-]{0,80}$/.test(n) ? n : "(no name)";
};
/** Why a step failed: the error's name only (a fixed word of Vyre's own), never the sentence around it. */
const reasonOf = (b) =>
  /\b(?:permission|validation|rate_limit|connector|provider|internal|engine|budget|conflict)\.[a-z_]+\b/.exec(
    JSON.stringify(b ?? {}),
  )?.[0] ?? "(no error name)";
const LOOKUP = /^(tool_search|ToolSearch)$/;

const out = {
  days,
  turns: 0,
  turnsWithFailure: 0,
  turnsWithLookup: 0,
  steps: 0,
  worked: 0,
  failed: 0,
  noResult: 0,
  tools: {},
};

/** One tool's line: how often it ran, failed, and failed the first time it was used in an answer. */
const tool = (name) => (out.tools[name] ??= { ran: 0, failed: 0, firstFailed: 0, why: {} });

// answers in a deleted chat count too: their steps were real, and only numbers leave this script
const modules = open("modules.db");
if (has(modules, "chat_message")) {
  // a step can begin in one message and end in the next: calls wait here for their result across messages
  const waiting = new Map();
  const rows = modules
    .prepare("SELECT blocks FROM chat_message WHERE createdAt >= ? AND (blocks LIKE '%\"tool_%') ORDER BY createdAt")
    .iterate(since);
  for (const row of rows) {
    const blocks = parse(row.blocks);
    if (!Array.isArray(blocks)) continue;
    let unended = 0;
    let calls = 0;
    const seen = new Set();
    let failures = 0;
    let lookups = 0;
    let steps = 0;
    const ended = (rawName, ok, from) => {
      const name = plain(rawName);
      const t = tool(name);
      steps++;
      t.ran++;
      if (LOOKUP.test(name)) lookups++;
      if (!ok) {
        failures++;
        t.failed++;
        bump(t.why, reasonOf(from));
        if (!seen.has(name)) t.firstFailed++;
      }
      seen.add(name);
    };
    for (const block of blocks) {
      // stored as { type, v, data }
      const b = { ...block?.data, type: block?.type };
      if (b.type === "tool_steps") {
        // a long answer folds its steps into one block; each listed step keeps its name and how it ended
        const list = Array.isArray(b.list) ? b.list : [];
        for (const s of list) {
          if (s?.ended === true) ended(s.name, s.ok !== false, s);
          else unended++;
        }
        out.folded = (out.folded ?? 0) + Math.max(0, Number(b.calls ?? 0) - list.length);
      } else if (b.type === "tool_call") {
        waiting.set(b.id, b.name);
        calls++;
      } else if (b.type === "tool_result") {
        ended(b.name ?? waiting.get(b.id), b.ok !== false, b);
        waiting.delete(b.id);
      }
    }
    out.noResult += unended;
    if (steps + unended + calls === 0) continue;
    out.turns++;
    out.steps += steps;
    out.failed += failures;
    out.worked += steps - failures;
    if (failures > 0) out.turnsWithFailure++;
    if (lookups > 0) out.turnsWithLookup++;
  }
  out.noResult += waiting.size;
}

// cards: what was held for a yes, and what people answered. An action that is nearly always approved is a card to take away.
out.cards = {};
if (has(modules, "gate_holds"))
  for (const r of modules
    .prepare(
      "SELECT cap_name AS cap, state, COUNT(*) AS n FROM gate_holds WHERE created_at >= ? AND principal_kind = 'agent' GROUP BY 1, 2",
    )
    .all(since))
    bump((out.cards[r.cap] ??= {}), r.state, r.n);

// why steps were refused, from the log: the action and the error's name
out.refused = {};
const logs = open("logs.db");
if (has(logs, "logs")) {
  const first = logs.prepare("SELECT MIN(at) AS at FROM logs").get()?.at;
  out.logDays = first ? Math.min(days, Math.round((Date.now() - first) / 8_640_000) / 10) : 0; // standard-ok: a script a person runs by hand, no kernel clock there
  for (const r of logs
    .prepare(
      "SELECT cap, result, COUNT(*) AS n FROM logs WHERE at >= ? AND msg = 'invoke' AND actor LIKE 'agt_%' AND result IS NOT NULL AND result <> 'ok' GROUP BY 1, 2",
    )
    .all(since))
    bump(out.refused, `${r.cap ?? "?"} ${r.result}`, r.n);
  // who sent the refused calls: an agent's own step names its tool, a call Vyre made by itself in an agent's name has none. Counts, names of actions and times only.
  out.from = {};
  const rows = logs.prepare(
    "SELECT at, trace_id, actor, thread_id, run_id, server_version, attrs FROM logs WHERE at >= ? AND msg = 'invoke' AND actor LIKE 'agt_%' AND cap IS ? AND result = ? ORDER BY at",
  );
  const around = has(logs, "spans") ? logs.prepare("SELECT attrs FROM spans WHERE trace_id = ? LIMIT 200") : null;
  const table = ["chat_thread", "threads_thread"].find((t) => has(modules, t));
  const chats = table ? modules.prepare(`SELECT 1 FROM ${table} WHERE id = ?`) : null;
  for (const [key] of top(out.refused, 12)) {
    const [cap, result] = key.split(" ");
    const list = rows.all(since, cap === "?" ? null : cap, result);
    const f = { tools: {}, beside: {}, versions: {}, chat: {}, agents: 0, runs: 0, times: [] };
    for (const r of list) {
      const name = parse(r.attrs)?.tool;
      bump(f.tools, name ? plain(name) : "(no tool: Vyre itself)");
      bump(f.versions, r.server_version ?? "?");
      bump(f.chat, !r.thread_id ? "no chat" : !chats ? "?" : chats.get(r.thread_id) ? "chat is there" : "chat is gone");
      const beside = new Set((r.trace_id ? (around?.all(r.trace_id) ?? []) : []).map((s) => parse(s.attrs)?.cap));
      for (const c of beside) if (typeof c === "string" && c !== cap) bump(f.beside, c);
      f.times.push(new Date(r.at).toISOString().slice(5, 19)); // standard-ok: a script a person runs by hand
    }
    f.agents = new Set(list.map((r) => r.actor)).size;
    f.runs = new Set(list.map((r) => r.run_id).filter(Boolean)).size;
    out.from[key] = f;
  }
}

if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  const pct = (a, b) => (b === 0 ? "no data" : `${((100 * a) / b).toFixed(1)}%`);
  console.log(`Agent steps, last ${days} days`);
  console.log(`answers with steps: ${out.turns}`);
  console.log(`steps that worked: ${out.worked} of ${out.steps} (${pct(out.worked, out.steps)})`);
  console.log(
    `answers where every step worked: ${out.turns - out.turnsWithFailure} (${pct(out.turns - out.turnsWithFailure, out.turns)})`,
  );
  console.log(`answers that had to look for a tool: ${out.turnsWithLookup} (${pct(out.turnsWithLookup, out.turns)})`);
  console.log(`steps with no result: ${out.noResult}; steps counted only in a folded block: ${out.folded ?? 0}`);
  const bad = Object.entries(out.tools).filter(([, t]) => t.failed > 0);
  bad.sort((a, b) => b[1].failed - a[1].failed);
  console.log("\nfailed steps by tool (failed of ran, failed on first use in an answer)");
  for (const [n, t] of bad.slice(0, 25))
    console.log(`  ${n}: ${t.failed} of ${t.ran}, ${t.firstFailed} (${line(t.why)})`);
  console.log(`\nrefused calls by action and reason (the log goes back ${out.logDays ?? 0} days)`);
  for (const [k, n] of top(out.refused, 25)) console.log(`  ${k}: ${n}`);
  console.log("\nwhere the refused calls came from (times are UTC)");
  for (const [k, f] of Object.entries(out.from ?? {})) {
    console.log(`  ${k}: ${f.agents} agents, ${f.runs} runs`);
    console.log(`    sent by ${line(f.tools)}; ${line(f.chat)}; version ${line(f.versions)}`);
    console.log(`    in one go with ${line(f.beside) || "nothing else"}`);
    console.log(`    at ${f.times.slice(0, 20).join(", ")}`);
  }
  console.log("\ncards shown, by action and answer");
  const cards = Object.entries(out.cards).sort((a, b) => sum(b[1]) - sum(a[1]));
  for (const [cap, s] of cards.slice(0, 25))
    console.log(
      `  ${cap}: ${top(s)
        .map(([k, n]) => `${k} ${n}`)
        .join(", ")}`,
    );
}
function sum(o) {
  return Object.values(o).reduce((a, b) => a + b, 0);
}
function line(o) {
  return top(o, 8)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
}
