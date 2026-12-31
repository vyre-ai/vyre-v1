// Run every rule over the parsed diff, apply waivers, and return findings, counts and waivers. Pure: all git access comes in through ctx.
import { isGeneratedPath } from "./common.mjs";
import { cssTokens, scopedCss } from "./rules-css.mjs";
import { bareNumber, cutBeforeHide, fixedWait, folderLeft, lineBreaks } from "./rules-found.mjs";
import { htmlFromData, iconButtons } from "./rules-html.mjs";
import { lineRules } from "./rules-line.mjs";
import { commitMessages, fileSize, newDependencies } from "./rules-repo.mjs";
import { growingBig, oldScreen, rawId, secondHelper } from "./rules-shared.mjs";
import { emptyCatch, manifestComplete, secretInLog } from "./rules-text.mjs";

const WAIVER = /(?:\/\/|\/\*|<!--)\s*standard-ok:(.*?)(?:\*\/|-->)?\s*$/;
/** Waivers are read in code, style, markup and shell files; a document that explains the comment is not a waiver. */
const WAIVABLE = /\.(?:[mc]?[jt]sx?|css|html|sh)$/;
/** A package.json has no comments, so a dependency cannot be waived. */
const NOT_WAIVABLE = new Set(["no-new-dependency", "commit-message", "file-size", "no-raw-effect"]);
/** Known, temporary exceptions to a rule that cannot be waived. Each has an owner and the gap it waits on; remove the entry when the gap closes. */
export const KNOWN_EXCEPTIONS = [
  { path: "ui/src/v2/work/liveview.ts", rule: "no-raw-effect", owner: "s8-work", gap: "ctx.data.stream from s0-host" },
];

export const RULES = [
  "no-any",
  "no-ts-ignore",
  "no-default-export",
  "no-new-dependency",
  "no-raw-effect",
  "no-raw-clock",
  "no-html-from-data",
  "tokens-only",
  "scoped-css",
  "no-empty-catch",
  "no-console",
  "no-todo",
  "file-size",
  "labelled-icon-button",
  "manifest-complete",
  "no-secret-in-log",
  "no-cut-before-hide",
  "no-folder-left",
  "no-fixed-wait",
  "all-line-breaks",
  "no-bare-number",
  "no-old-screen",
  "no-second-helper",
  "no-raw-id",
  "no-growing-big-file",
  "commit-message",
];

function checkFile(file, ctx) {
  return [
    ...lineRules(file, ctx),
    ...cssTokens(file),
    ...scopedCss(file, ctx),
    ...htmlFromData(file),
    ...iconButtons(file),
    ...emptyCatch(file),
    ...secretInLog(file),
    ...cutBeforeHide(file),
    ...folderLeft(file, ctx),
    ...fixedWait(file, ctx),
    ...lineBreaks(file),
    ...bareNumber(file),
    ...manifestComplete(file, ctx),
    ...fileSize(file),
    ...newDependencies(file, ctx),
    ...oldScreen(file),
    ...secondHelper(file, ctx),
    ...rawId(file),
    ...growingBig(file, ctx),
  ];
}

export function evaluate({ files, commits = [], ctx }) {
  const findings = [];
  const waivers = [];
  const exceptions = [];
  let checked = 0;
  for (const file of files) {
    if (isGeneratedPath(file.path)) continue;
    checked++;
    const waived = new Map();
    for (const l of WAIVABLE.test(file.path) ? file.added : []) {
      const m = WAIVER.exec(l.text);
      if (!m) continue;
      const reason = m[1].trim();
      if (!reason) findings.push({ path: file.path, line: l.n, rule: "waiver-reason", message: "standard-ok needs a reason after the colon" });
      else waived.set(l.n, { path: file.path, line: l.n, reason, rules: new Set() });
    }
    const seen = new Set();
    for (const f of checkFile(file, ctx)) {
      const key = `${f.line}:${f.rule}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const known = KNOWN_EXCEPTIONS.find((x) => x.path === file.path && x.rule === f.rule);
      if (known) {
        exceptions.push({ path: file.path, line: f.line, rule: f.rule, owner: known.owner, gap: known.gap });
        continue;
      }
      const w = waived.get(f.line);
      if (w && !NOT_WAIVABLE.has(f.rule)) w.rules.add(f.rule);
      else findings.push({ path: file.path, ...f, ...(w ? { message: `${f.message} (this rule cannot be waived)` } : {}) });
    }
    for (const w of waived.values()) waivers.push({ ...w, rules: [...w.rules].sort() });
  }
  findings.push(...commitMessages(commits));
  findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || (a.rule < b.rule ? -1 : 1)));
  const counts = {};
  for (const f of findings) counts[f.rule] = (counts[f.rule] ?? 0) + 1;
  const waiverCounts = {};
  for (const w of waivers) for (const r of w.rules) waiverCounts[r] = (waiverCounts[r] ?? 0) + 1;
  return { checked, findings, counts, waivers, waiverCounts, exceptions };
}
