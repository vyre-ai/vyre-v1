// Rules about a whole file or the branch: no-new-dependency, file-size, commit-message.
import { readFileSync } from "node:fs";
import { CSS, JS_LIKE, isGenerated } from "./common.mjs";

const DEP_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
/** Packages of this repository itself (workspaces); linking one is not a new dependency. */
const OWN_SCOPE = /^@vyre\//;

/** Dependencies the lead approved: a new one passes only when its name is listed with exactly this pinned version. */
const APPROVED = JSON.parse(readFileSync(new URL("./approved-deps.json", import.meta.url), "utf8"));

function depVersion(json, name) {
  for (const s of DEP_SECTIONS) if (json[s]?.[name] !== undefined) return json[s][name];
  return undefined;
}

function depNames(json) {
  const names = new Set();
  if (!json || typeof json !== "object") return names;
  for (const s of DEP_SECTIONS) for (const n of Object.keys(json[s] ?? {})) names.add(n);
  return names;
}

function parse(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function newDependencies(file, ctx) {
  if (!/(?:^|\/)package\.json$/.test(file.path) || file.path.includes("node_modules/")) return [];
  const now = parse(ctx.readHead(file.path));
  if (!now) return [];
  const before = depNames(parse(ctx.readBase(file.path)));
  const text = ctx.readHead(file.path);
  const out = [];
  for (const name of depNames(now)) {
    if (before.has(name) || OWN_SCOPE.test(name)) continue;
    const version = depVersion(now, name);
    const approved = (ctx.approvedDeps ?? APPROVED).some((a) => a.name === name && a.version === version);
    if (approved) continue;
    const idx = text.indexOf(`"${name}"`);
    const line = idx < 0 ? 1 : text.slice(0, idx).split("\n").length;
    const listed = (ctx.approvedDeps ?? APPROVED).some((a) => a.name === name);
    const why = listed ? `adds ${name} at ${version}, but the lead approved a different version (scripts/v2-standard/approved-deps.json)` : `adds ${name}; use what exists and write the need under Wanted in the ledger`;
    out.push({ line, rule: "no-new-dependency", message: why });
  }
  return out;
}

const SIZE_KINDS = new RegExp("(?:" + JS_LIKE.source + ")|\\.(?:css|html|sh)$");
const SIZE_SKIP = /(?:^|\/)(?:fixtures|generated|shots-evidence|vendor|public)\/|(?:^|\/)sample\.ts$/;
export const MAX_LINES = 400;

export function fileSize(file) {
  if (!file.isNew || file.total <= MAX_LINES) return [];
  if (!SIZE_KINDS.test(file.path) && !CSS.test(file.path)) return [];
  if (SIZE_SKIP.test(file.path) || isGenerated(file)) return [];
  return [{ line: 1, rule: "file-size", message: `new file of ${file.total} lines; stay under ${MAX_LINES}, split by job` }];
}

// A provider's name is product vocabulary in the engine ("the Anthropic adapter"), so a name alone is not flagged. What is flagged
// is a mark of authorship: made with, by or using an AI or a model, a generated-with line, the robot sign, an AI maker's address.
const MAKERS = "(?:an?\\s+)?(?:AI|A\\.I\\.|LLM|Claude|ChatGPT|GPT-?\\d*|Copilot|Codex|Gemini|Anthropic|OpenAI|Sonnet|Opus|Haiku|Fable|Mythos|language model)\\b";
const AI_WORDS = new RegExp(
  "\\b(?:generated|written|authored|created|drafted|made|assisted|co-?developed|reviewed|fixed|built)\\s+(?:with|by|using|from)\\s+" +
    MAKERS +
    "|\\bGenerated with\\b|\\bas an AI\\b|\\bAI[- ](?:generated|assisted|written)\\b|\\u{1F916}",
  "iu",
);
const CO_AUTHOR = /co-authored-by/i;
const AI_EMAIL = /@anthropic\.com|noreply@openai|copilot@/i;

export function commitMessages(commits) {
  const out = [];
  for (const c of commits) {
    const where = `commit/${c.sha.slice(0, 9)}`;
    const text = `${c.subject}\n${c.body}`;
    const add = (message) => out.push({ path: where, line: 1, rule: "commit-message", message });
    if (CO_AUTHOR.test(text)) add(`"${c.subject.slice(0, 50)}" has a co-author line; remove it`);
    else if (AI_WORDS.test(text) || AI_EMAIL.test(`${c.authorEmail} ${c.body}`)) add(`"${c.subject.slice(0, 50)}" mentions an AI or a model; say what changed in plain words`);
  }
  return out;
}
