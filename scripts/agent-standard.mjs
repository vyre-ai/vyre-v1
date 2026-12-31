// The count for the agent standard (team/v1/STANDARD-AGENTS.md, ticket 720): every action a person can take, read from the manifests (generated/registry.json) and from what the web app's screens name.
// It only measures what code can show. Run it again after a repair: node scripts/agent-standard.mjs [--all]
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { noToolReason } from "../packages/contracts/src/mcp-coverage.ts";

/** Module -> the area a person would name. A module not listed is its own area under "Other". */
const AREAS = {
  Chats: "chat threads forum huddles",
  Agents: "agents engine runs skills memory notes",
  "Projects and tasks": "goals tasks projects home",
  Records: "records contacts schema journeys forms numbers dashboard tv",
  "Files and documents": "files documents esign mounts sources search",
  "Mail, calls and meetings": "mail inbox telephony calendar meetings notifications",
  "People and access": "access members identity audit governance gate settings spaces",
  Automations: "automations scheduler watchdog hooks webhooks",
  "Connections and apps": "connectors plugins mcp google microsoft dropbox github git zoom hubspot stripe twilio resend mailgun",
  "Computers, browser, terminal": "computers terminal browser network devices machines previews sites",
  "Keys and billing": "vault license billing",
};
export const areaOf = (module) => Object.entries(AREAS).find(([, m]) => m.split(" ").includes(module))?.[0] ?? "Other";

// A reason an agent can not do something holds when it protects a person's own act, a secret, or names another way in. These do not: they only say nobody thought an agent would want it, or call it plumbing.
const SOFT = [/^A reading no agent needs/, /^App plumbing/, /^Plumbing between the server/, /^The app's own (read|call)/];

/** Rule 1. `screen`: a screen of the app names it, so a person does it there. */
export function reach(cap, screen) {
  if (cap.surfaces?.mcp || cap.surfaces?.agent) return null;
  const why = noToolReason(cap.name);
  if (why === null) return "no agent action and no reason";
  return screen && SOFT.some((re) => re.test(why)) ? `a person presses it, the reason says: ${why.split(":")[0].split(".")[0]}` : null;
}

const HANDLE = /(^|_)(id|ids|ref|refs|url|href|path|key|code|token|name|slug)$|(Id|Ids|Ref|Url|Path|Key|Code|Token|Name)$/;
const hasHandle = (schema, defs, depth = 0) => {
  if (!schema || typeof schema !== "object" || depth > 5) return false;
  if (schema.$ref) return hasHandle(defs[String(schema.$ref).split("/").pop()], defs, depth + 1);
  for (const [k, v] of Object.entries(schema.properties ?? {})) if (HANDLE.test(k) || hasHandle(v, defs, depth + 1)) return true;
  if (schema.additionalProperties === true) return true;
  return [schema.items, ...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])].some((s) => hasHandle(s, defs, depth + 1));
};
const MAKES = /(^|[._])(create|add|new|upload|connect|install|start|make|import|duplicate|invite)($|_)/;

/** Rule 2. Something that makes a thing must say which thing it made, or nothing else can use it. */
export function combine(cap, defs) {
  if (cap.effects === "read" || !MAKES.test(cap.name)) return null;
  return hasHandle(cap.output, defs) ? null : "makes something and returns nothing that names it";
}

const REMOVES = /(^|[._])(delete|remove|purge|erase|revoke|wipe|destroy|disconnect|uninstall)($|_)/;
/** Rule 5. Deleting is guarded by a gate, by a reason a person wrote, or nobody has looked yet. */
export function guard(cap, decisions) {
  if (cap.effects === "read") return null;
  if (decisions.unreviewed.includes(cap.name)) return "nobody has decided whether an agent's call waits for a person";
  if (!cap.gate && REMOVES.test(cap.name) && !(cap.name in decisions.none)) return "deletes with no gate and no written reason";
  return null;
}

// Words that tell the reader what to do next. A second sentence or a "then/or ... instead" also counts.
const NEXT_STEP =
  /[.?!;:]\s+\S|\b(try|ask|choose|pick|open|add|turn|check|sign in|connect|use|remove|send|wait|change|set|enter|type|start|make|save|update|close|stop|reload|install|upload|give|name|finish|answer|restore|create|pass|move|copy|reconnect|first|instead)\b/i;
/** Rule 3. Every refusal written in a handler: the sentence a person or agent reads. */
export function deadEnds(source) {
  const found = [];
  const re = /\b(?:fail|err|raise|refuse|bad)\w*\(\s*(?:[\w.]+,\s*)?"((?:validation|provider|permission)\.[a-z_]+)"[^;]{0,120}?(?:message:\s*|,\s*)(["`])((?:(?!\2)[^\\\n]|\\.){8,}?)\2/g;
  for (const m of source.matchAll(re)) {
    const text = m[3];
    if (!/\s/.test(text)) continue;
    found.push({ text, line: source.slice(0, m.index).split("\n").length, ok: NEXT_STEP.test(text) });
  }
  return found;
}

const walk = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!["node_modules", "tests", "fixtures", "dist", "testkit"].includes(e.name)) walk(p, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.(test|d)\./.test(e.name)) out.push(p);
  }
  return out;
};

export function count(root) {
  const reg = JSON.parse(readFileSync(join(root, "generated/registry.json"), "utf8"));
  const decisions = JSON.parse(readFileSync(join(root, "kernel/conformance/authority-decisions.json"), "utf8"));
  const caps = Object.values(reg.capabilities).filter((c) => c.caller !== "anonymous" && c.caller !== "pending");
  const names = new Set(caps.map((c) => c.name));
  const screens = new Map(); // capability -> the screen files that name it
  for (const f of walk(join(root, "apps/app/src")))
    for (const m of readFileSync(f, "utf8").matchAll(/["'`]([a-z][a-z_0-9]*(?:\.[a-z_0-9]+)+)["'`]/g))
      if (names.has(m[1])) (screens.get(m[1]) ?? screens.set(m[1], new Set()).get(m[1])).add(relative(root, f));
  const actions = caps.map((c) => {
    const on = screens.get(c.name)?.size ?? 0;
    return { name: c.name, area: areaOf(c.module), screens: on, summary: c.summary,
      reach: reach(c, on > 0), combine: combine(c, reg.$defs ?? {}), guard: guard(c, decisions) };
  });
  const refusals = [];
  for (const f of walk(join(root, "modules")))
    for (const r of deadEnds(readFileSync(f, "utf8"))) {
      const module = relative(join(root, "modules"), f).split("/")[0];
      refusals.push({ ...r, area: areaOf(module), at: `${relative(root, f)}:${r.line}` });
    }
  return { actions, refusals };
}

export function report({ actions, refusals }, all = false) {
  const areas = [...new Set(actions.map((a) => a.area))].sort();
  const cell = (bad, total) => `${total - bad} / ${bad}`;
  const row = (name, a, r) =>
    `| ${name} | ${a.length} | ${a.filter((x) => x.screens).length} | ${cell(a.filter((x) => x.reach).length, a.length)} | ${cell(a.filter((x) => x.combine).length, a.length)} | ${cell(r.filter((x) => !x.ok).length, r.length)} | ${cell(a.filter((x) => x.guard).length, a.length)} |`;
  const out = [
    "Each cell is: hold / do not hold.",
    "",
    "| Area | Actions | On a screen | 1 Reach | 2 Combine | 3 Refusals | 5 Guard |",
    "|---|---|---|---|---|---|---|",
    ...areas.map((n) => row(n, actions.filter((a) => a.area === n), refusals.filter((r) => r.area === n))),
    row("**All**", actions, refusals),
    "",
    "Rule 4 (keep what worked) is about skills, not about single buttons, so a script can not count it.",
  ];
  const list = (title, rows) => {
    out.push("", `## ${title} (${rows.length})`, ...(all ? rows : rows.slice(0, 25)));
  };
  const bySeen = [...actions].sort((a, b) => b.screens - a.screens || a.name.localeCompare(b.name));
  for (const k of ["reach", "combine", "guard"])
    list(`Not holding: ${k}`, bySeen.filter((a) => a[k]).map((a) => `- ${a.area}: ${a.name} (on ${a.screens} screen files), ${a.summary}. ${a[k]}`));
  list("Not holding: refusals with no next step", refusals.filter((r) => !r.ok).map((r) => `- ${r.area}: "${r.text}" ${r.at}`));
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log(report(count(join(fileURLToPath(import.meta.url), "../..")), process.argv.includes("--all")));
