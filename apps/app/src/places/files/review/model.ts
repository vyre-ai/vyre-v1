// The review surfaces without a renderer (spec 3.5 Files, 2.16 Changesets, 2.14 History): the words of the changeset header, when approve is blocked by a protected branch's gate,
// how a capability's diff becomes the hunks ui/DiffTab draws, how versions become ui/HistoryTab rows, what the lint bar shows, and the small agent.toml reader behind the Form view.
import type { CapMap } from "../../../../../../generated/types.ts";
import type { DiffBody, DiffComment, DiffFile, DiffHunk } from "../../../../../../ui/src/DiffTab/index.tsx";
import type { HistoryVersion } from "../../../../../../ui/src/HistoryTab/index.tsx";

export type ChangesetOut = CapMap["changesets.get"]["out"];
export type Changeset = ChangesetOut["changeset"];
export type ChangesetFile = ChangesetOut["files"][number];
export type StatusOut = CapMap["git.status"]["out"];
export type BranchesOut = CapMap["git.list_branches"]["out"];
export type BranchRow = BranchesOut["branches"][number];
export type DiffOut = CapMap["files.diff"]["out"];
export type RawHunk = DiffOut["hunks"][number];
export type VersionRow = CapMap["files.versions"]["out"]["versions"][number];
export type LintOut = CapMap["files.lint"]["out"];
export type CommentRow = CapMap["changesets.comments.list"]["out"]["comments"][number];

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/* ---------- the changeset header ---------- */

/** "Docs changed 3 files": who made the changes and how many files. */
export function changedLine(by: string, fileCount: number): string {
  return `${by} changed ${plural(fileCount, "file", "files")}`;
}

/** The totals under the title: "+42 -9" as two words, the minus sign is the real one. */
export function totalsWords(added: number, removed: number): { added: string; removed: string } {
  return { added: `+${added}`, removed: `−${removed}` };
}

/** Only an open changeset (or one sent back and edited again) can be approved, discarded or sent back. */
export function isOpen(state: Changeset["state"]): boolean {
  return state === "open" || state === "changes_requested";
}

/** What the header says once the changeset is no longer open. */
export function settledWords(cs: Pick<Changeset, "state">): string {
  if (cs.state === "approved") return "Committed. These changes are in the folder now.";
  if (cs.state === "discarded") return "Discarded. Nothing was changed.";
  if (cs.state === "changes_requested") return "Sent back. The agent is working on your notes.";
  return "";
}

/** The line under the title: what version the changes are based on. What happens if a file moved on since is BASE_HELP, on hover. */
export function baseLine(cs: Pick<Changeset, "baseVersion">): string {
  return cs.baseVersion ? `Based on version ${cs.baseVersion} of each file` : "";
}

/** The three-way merge, said once, on hover and for a screen reader. */
export const BASE_HELP =
  "If a file changed since, Vyre merges both edits in three parts (base, theirs, yours) and asks only where the same lines changed.";

export const APPROVE_LABEL = "Approve and commit";

/** The label with the number of unsent comments: "Request changes (2)". */
export function requestLabel(unsent: number): string {
  return unsent > 0 ? `Request changes (${unsent})` : "Request changes";
}

/* ---------- the gate on a protected branch ---------- */

export type GateState = "waiting" | "cleared" | "cancelled";

export interface GateView {
  branch: string;
  state: GateState;
}

/** A protected branch is not pushed to without the Gate: the row shows while the folder is a repository on a protected branch. */
export function needsGate(status: Pick<StatusOut, "isRepo" | "protected"> | undefined): boolean {
  return status !== undefined && status.isRepo && status.protected;
}

export function gateWords(g: GateView): string {
  if (g.state === "cleared") return `Push to ${g.branch} is approved`;
  if (g.state === "cancelled") return `Push to ${g.branch} was cancelled`;
  return `Push to ${g.branch} waits for approval in Needs you`;
}

/** Approve is blocked while the gate waits. A folder with no protected branch has no gate and is never blocked. */
export function approveBlocked(gate: GateView | null): boolean {
  return gate !== null && gate.state !== "cleared";
}

export function blockedReason(gate: GateView | null): string {
  if (gate === null || gate.state === "cleared") return "";
  return gate.state === "cancelled"
    ? `Approve the push to ${gate.branch} first, or commit without pushing`
    : `Waiting for the Gate on ${gate.branch}`;
}

/* ---------- the git row ---------- */

/** "main" with what is ahead or behind: "2 ahead, 1 behind". */
export function aheadBehind(s: Pick<StatusOut, "ahead" | "behind">): string {
  const parts: string[] = [];
  if (s.ahead > 0) parts.push(`${s.ahead} ahead`);
  if (s.behind > 0) parts.push(`${s.behind} behind`);
  return parts.join(", ");
}

export function changesWords(s: Pick<StatusOut, "changes" | "clean">): string {
  return s.clean || s.changes.length === 0 ? "No changes" : plural(s.changes.length, "change", "changes");
}

/** The branches to switch to: local ones first, the current one marked. */
export function branchChoices(
  b: BranchesOut,
): readonly { name: string; current: boolean; protected: boolean; remote: boolean }[] {
  const local = b.branches.filter((x) => !x.remote);
  const remote = b.branches.filter((x) => x.remote && !local.some((l) => l.name === x.name));
  return [...local, ...remote].map((x) => ({
    name: x.name,
    current: x.name === b.current,
    protected: x.protected,
    remote: x.remote,
  }));
}

/* ---------- diffs ---------- */

/** A note or a letter reads as prose (word marks inline), not as code lines. The capability says paragraph for a docx; a markdown or text file is read the same way. */
function bodyOf(kind: DiffOut["kind"], path = ""): DiffBody {
  if (kind === "binary") return "text";
  if (kind === "text" && /\.(md|markdown|txt|docx?)$/i.test(path)) return "paragraph";
  return kind;
}

/**
 * A capability's hunk as the hunks ui/DiffTab draws. The unchanged lines above the first change are `before`, the unchanged lines below the last are `after`, and unchanged lines between two changes lead the later one
 * (so a hunk that holds two changes becomes two, the second named `<id>.2`, and no line is drawn twice). Each change is its removed and its added lines.
 */
export function hunksFrom(h: RawHunk, joiner = "\n"): DiffHunk[] {
  const lines = h.lines;
  const text = (ls: readonly { text: string }[]): string => ls.map((l) => l.text).join(joiner);
  const out: DiffHunk[] = [];
  let ctx: { text: string }[] = [];
  let del: { text: string }[] = [];
  let add: { text: string }[] = [];
  let newLine = h.newStart;
  let startAt = h.newStart;
  const flush = (): void => {
    if (!del.length && !add.length) return;
    const before = text(ctx);
    out.push({
      id: out.length === 0 ? h.hunkId : `${h.hunkId}.${out.length + 1}`,
      context: `Line ${startAt}`,
      removed: text(del),
      added: text(add),
      ...(before ? { before } : {}),
    });
    ctx = [];
    del = [];
    add = [];
  };
  for (const l of lines) {
    if (l.op === "ctx") {
      if (del.length || add.length) flush();
      if (!ctx.length) startAt = newLine;
      ctx.push(l);
      newLine++;
    } else {
      if (!del.length && !add.length && !ctx.length) startAt = newLine;
      if (l.op === "del") del.push(l);
      else {
        add.push(l);
        newLine++;
      }
    }
  }
  flush();
  const after = text(ctx);
  const last = out[out.length - 1];
  if (last && after) out[out.length - 1] = { ...last, after };
  return out;
}

/** The single hunk of a capability hunk that holds one change. */
export function hunkOf(h: RawHunk, joiner = "\n"): DiffHunk {
  return hunksFrom(h, joiner)[0] ?? { id: h.hunkId, context: `Line ${h.newStart}`, removed: "", added: "" };
}

/** One file's diff out of files.diff, changesets.diff or git.show. An image has no lines: its two addresses ride in the one hunk, removed (before) and added (after). */
export function diffFileOf(
  path: string,
  out: Pick<DiffOut, "kind" | "added" | "removed" | "hunks"> & { images?: DiffOut["images"] },
): DiffFile {
  const body = bodyOf(out.kind, path);
  const hunks: DiffHunk[] =
    body === "image" && out.images
      ? [{ id: `${path}:image`, context: "Image", removed: out.images.left ?? "", added: out.images.right ?? "" }]
      : out.hunks.flatMap((h) => hunksFrom(h, body === "paragraph" ? "\n\n" : "\n"));
  return { path, added: out.added, removed: out.removed, body, hunks };
}

/** The files of a commit (git.show gives one list of hunks for the whole commit, so they go to the file they belong to when there is one file, else to the first). */
export function commitFiles(show: CapMap["git.show"]["out"], onlyPath?: string): DiffFile[] {
  const files = onlyPath ? show.files.filter((f) => f.path === onlyPath) : show.files;
  return files.map(
    (f, i): DiffFile => ({
      path: f.path,
      added: f.added,
      removed: f.removed,
      body: "text",
      hunks: i === 0 ? show.hunks.flatMap((h) => hunksFrom(h)) : [],
    }),
  );
}

/** The comments of a changeset placed on a hunk: the one whose text holds the quote, else the file's first change. */
export function commentsOf(
  rows: readonly CommentRow[],
  files: readonly DiffFile[],
  nameOf: (id: string) => string,
  now?: number,
): DiffComment[] {
  const out: DiffComment[] = [];
  for (const c of rows) {
    const file = files.find((f) => f.path === c.anchor.path) ?? files[0];
    if (!file) continue;
    const quote = c.anchor.quote;
    const hit = quote ? file.hunks.find((h) => h.added.includes(quote) || h.removed.includes(quote)) : undefined;
    const hunk = hit ?? file.hunks[0];
    if (!hunk) continue;
    out.push({
      id: c.commentId,
      hunkId: hunk.id,
      author: now === undefined ? nameOf(c.by) : `${nameOf(c.by)} \u00b7 ${stamp(c.at, now)}`,
      body: c.text,
      mentions: c.mentions.map(nameOf),
    });
  }
  return out;
}

/* ---------- history ---------- */

/** The versions of a file as ui/HistoryTab rows. A version is undoable only while it is the current one. */
export function historyVersions(rows: readonly VersionRow[], nameOf: (id: string) => string): HistoryVersion[] {
  const top = rows.reduce((n, r) => Math.max(n, r.n), 0);
  return rows.map(
    (r): HistoryVersion => ({
      id: r.versionId,
      n: r.n,
      who: nameOf(r.by),
      why: r.name ?? r.reason ?? "",
      at: new Date(r.at).toISOString(),
      runId: null,
      undoable: r.n === top,
    }),
  );
}

/** Naming a version: an empty name clears it. */
export function nameInput(
  fileId: string,
  versionId: string,
  name: string,
): { fileId: string; versionId: string; name: string } {
  return { fileId, versionId, name: name.trim() };
}

/* ---------- the lint bar ---------- */

export type Sev = "ok" | "warn" | "err" | "info";
export interface LintPlace {
  line: number;
  msg: string;
}
export interface LintItem {
  k: string;
  sev: Sev;
  label: string;
  tip: string;
  line: number;
  list: readonly LintPlace[];
}

/** The words the Space's check accepts as "this agent follows VYRE.md" (modules/files/handlers/lint.ts INHERITS; the app does not import modules, so the same words are here). */
export const INHERITS_LINE =
  /\b(?:inherits?|follows?|extends?|builds?\s+on|based\s+on)\b[\s:,-]*(?:the\s+)?(?:space['\u2019]s\s+)?VYRE\.md/i;

export const LINE_LIMITS: Readonly<Record<LintOut["file"], number | null>> = {
  vyre_md: 120,
  agent_md: 150,
  agent_toml: null,
  routine_prompt: 150,
  other: null,
};

/** What the bar shows: lines against the limit, Inherits VYRE.md, Override: lines, a secret scan, and any other problem the check found. */
export function lintItems(out: LintOut, text?: string): LintItem[] {
  if (out.file === "agent_toml") return tomlLintItems(out, text);
  const items: LintItem[] = [];
  const limit = LINE_LIMITS[out.file];
  if (limit !== null) {
    const sev: Sev = out.lines > 200 ? "err" : out.lines > limit ? "warn" : "ok";
    items.push({
      k: "len",
      sev,
      label: `${out.lines} / ${limit} lines`,
      line: Math.min(out.lines, limit + 1),
      list: [],
      tip:
        out.lines > 200
          ? "Over 200 lines is an error"
          : out.lines > limit
            ? `Over ${limit} lines: move steps into a skill or knowledge/`
            : `Limit ${limit} lines`,
    });
  } else items.push({ k: "len", sev: "ok", label: plural(out.lines, "line", "lines"), line: 1, list: [], tip: "" });
  if (out.file === "agent_md") {
    // the chip jumps to the line that says it (the check answers yes or no; the line is found here, with the same words the check accepts)
    const at = text === undefined ? -1 : text.split("\n").findIndex((l) => INHERITS_LINE.test(l));
    items.push({
      k: "inherits",
      sev: out.inherits ? "ok" : "warn",
      label: out.inherits ? "Inherits VYRE.md" : "Does not say it inherits VYRE.md",
      line: out.inherits ? (at >= 0 ? at + 1 : 1) : 3,
      list: [],
      tip: "Say 'Follows VYRE.md' or 'Inherits: VYRE.md' near the top",
    });
  }
  if (out.file === "agent_md" || out.file === "vyre_md") {
    const list = out.overrides.map((o): LintPlace => ({ line: o.line, msg: o.text }));
    items.push({
      k: "overrides",
      sev: list.length ? "info" : "ok",
      label: list.length ? plural(list.length, "override", "overrides") : "No overrides",
      line: list[0]?.line ?? 1,
      list,
      tip: "Only an Override: line may loosen a VYRE.md rule",
    });
  }
  if (out.file === "agent_md") {
    const dups = out.problems.filter((p) => p.rule === "duplicates" || p.rule === "dups");
    items.push({
      k: "dups",
      sev: dups.length ? "warn" : "ok",
      label: dups.length ? `${dups.length} also in agent.toml` : "Nothing repeated from agent.toml",
      line: dups[0]?.line ?? 1,
      list: dups.map((p): LintPlace => ({ line: p.line ?? 1, msg: p.message })),
      tip: "Model names, limits, tools and vault keys live in agent.toml only",
    });
  }
  const secrets = out.secrets.map((s): LintPlace => ({ line: s.line, msg: `Possible ${s.kind}` }));
  items.push({
    k: "secrets",
    sev: secrets.length ? "err" : "ok",
    label: secrets.length ? plural(secrets.length, "possible secret", "possible secrets") : "No secrets",
    line: secrets[0]?.line ?? 1,
    list: secrets,
    tip: "Never put a secret in a file; use the vault key name",
  });
  const problems = out.problems.filter((p) => p.rule !== "duplicates" && p.rule !== "dups");
  const list = problems.map((p): LintPlace => ({ line: p.line ?? 1, msg: p.message }));
  const errs = problems.filter((p) => p.severity === "error").length;
  const warns = problems.filter((p) => p.severity === "warn").length;
  if (problems.length) {
    items.push({
      k: "problems",
      sev: errs ? "err" : warns ? "warn" : "info",
      label: plural(problems.length, "problem", "problems"),
      line: list[0]?.line ?? 1,
      list,
      tip: "",
    });
  }
  return items;
}

const ROUTINE_RULES = new Set(["routine.prompt_missing", "routine.prompt_path", "routine.prompt"]);

/**
 * The chips over agent.toml (vyre-v1.html lintItems, TOML): Schema valid, Routine prompts exist, Handoff names exist, Nothing repeated in AGENT.md, No secrets, in that order, each with its dot.
 * The lint's problems sort by rule: a routine's prompt file is the routines chip, an unknown handoff name the handoff chip, a line also kept in AGENT.md the repeats chip, the rest the schema chip.
 * `text` is the file as shown, for the count of routines and watchers in the label.
 */
function tomlLintItems(out: LintOut, text: string | undefined): LintItem[] {
  const place = (p: LintOut["problems"][number]): LintPlace => ({ line: p.line ?? 1, msg: p.message });
  const mine = (f: (rule: string) => boolean): LintOut["problems"] => out.problems.filter((p) => f(p.rule));
  const routine = mine((r) => ROUTINE_RULES.has(r));
  const handoff = mine((r) => r.startsWith("handoff."));
  const dups = mine((r) => r === "duplicates" || r === "dups");
  const schema = out.problems.filter((p) => !routine.includes(p) && !handoff.includes(p) && !dups.includes(p));
  const errs = schema.filter((p) => p.severity === "error");
  const warns = schema.filter((p) => p.severity === "warn");
  const sList = [...errs, ...warns].map(place);
  const found = text === undefined ? [] : parseToml(text);
  const blocks =
    text === undefined ? 0 : text.split("\n").filter((l) => /^\s*\[\[(routines|watchers)\]\]/.test(l)).length;
  const lineOf = (section: string): number => found.find((e) => e.section === section)?.line ?? 1;
  const items: LintItem[] = [];
  items.push({
    k: "schema",
    sev: errs.length ? "err" : warns.length ? "warn" : "ok",
    line: sList[0]?.line ?? 1,
    list: sList,
    tip: "Unknown keys warn, they never crash",
    label: errs.length
      ? plural(errs.length, "schema error", "schema errors")
      : warns.length
        ? `Schema valid, ${plural(warns.length, "warning", "warnings")}`
        : "Schema valid",
  });
  const rList = routine.map(place);
  items.push({
    k: "routines",
    sev: routine.length ? "err" : "ok",
    line: rList[0]?.line ?? lineOf("routines[]"),
    list: rList,
    tip: "Each routine and watcher names a prompt file that exists next to agent.toml",
    label: routine.length
      ? `${routine.length} routine ${routine.length === 1 ? "prompt" : "prompts"} missing`
      : blocks > 0
        ? `Routine prompts exist (${blocks} of ${blocks})`
        : text === undefined
          ? "Routine prompts exist"
          : "No routines",
  });
  const hList = handoff.map(place);
  items.push({
    k: "handoff",
    sev: handoff.length ? "warn" : "ok",
    line: hList[0]?.line ?? lineOf("handoff"),
    list: hList,
    tip: "Every name in the handoff lists is an agent or person of this Space",
    label: handoff.length
      ? `${handoff.length} unknown ${handoff.length === 1 ? "name" : "names"}`
      : "Handoff names exist",
  });
  const dList = dups.map(place);
  items.push({
    k: "dups",
    sev: dups.length ? "warn" : "ok",
    line: dList[0]?.line ?? 1,
    list: dList,
    tip: "A rule lives in agent.toml or in AGENT.md, not both",
    label: dups.length ? `${dups.length} also in AGENT.md` : "Nothing repeated in AGENT.md",
  });
  const secrets = out.secrets.map((x): LintPlace => ({ line: x.line, msg: `Possible ${x.kind}` }));
  items.push({
    k: "secrets",
    sev: secrets.length ? "err" : "ok",
    line: secrets[0]?.line ?? 1,
    list: secrets,
    tip: "Never put a secret in a file; use the vault key name",
    label: secrets.length ? plural(secrets.length, "possible secret", "possible secrets") : "No secrets",
  });
  return items;
}

/** The lines a press on a lint item can jump to: one place jumps, several open a menu. */
export function jumpLabel(p: LintPlace): string {
  return `Line ${p.line}: ${p.msg}`;
}

/** A red check blocks the save; amber saves after the person accepts the warnings. */
export function saveBlocked(out: LintOut | undefined): boolean {
  return out?.state === "red";
}

/* ---------- agent.toml, Form view ---------- */

export interface TomlEntry {
  /** 1-based line of the key. */
  line: number;
  /** Last line of the value (a list can run over several). */
  end: number;
  section: string;
  key: string;
  raw: string;
}

export type TomlKind = "string" | "number" | "bool" | "list" | "other";

export function tomlKind(raw: string): TomlKind {
  const v = raw.trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2 && !v.startsWith('"""')) return "string";
  if (v === "true" || v === "false") return "bool";
  if (/^-?\d[\d_]*(\.\d+)?$/.test(v)) return "number";
  if (v.startsWith("[")) return "list";
  return "other";
}

const depth = (s: string): number => {
  let d = 0;
  let q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    else if (!q && ch === "[") d++;
    else if (!q && ch === "]") d--;
  }
  return d;
};

/** The keys of a TOML file by section, with the line each sits on. A list that runs over several lines is one entry. Comments and blank lines are skipped. */
export function parseToml(text: string): TomlEntry[] {
  const lines = text.split("\n");
  const out: TomlEntry[] = [];
  let section = "";
  for (let i = 0; i < lines.length; i++) {
    const l = (lines[i] ?? "").trim();
    if (!l || l.startsWith("#")) continue;
    const head = /^\[\[?([^\]]+)\]\]?\s*(#.*)?$/.exec(l);
    if (head) {
      section = (head[1] ?? "").trim() + (l.startsWith("[[") ? "[]" : "");
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+|"[^"]*")\s*=\s*(.*)$/.exec(l);
    if (!kv) continue;
    let raw = (kv[2] ?? "").replace(/\s+#[^"]*$/, "").trim();
    let end = i + 1;
    if (raw.startsWith("[") && depth(raw) > 0) {
      while (depth(raw) > 0 && end < lines.length) {
        raw += ` ${(lines[end] ?? "").trim()}`;
        end++;
      }
    }
    out.push({ line: i + 1, end, section, key: (kv[1] ?? "").replaceAll('"', ""), raw });
    i = end - 1;
  }
  return out;
}

/** Entries grouped by section, in file order. */
export function tomlGroups(entries: readonly TomlEntry[]): { section: string; entries: TomlEntry[] }[] {
  const groups: { section: string; entries: TomlEntry[] }[] = [];
  for (const e of entries) {
    const g = groups.find((x) => x.section === e.section);
    if (g) g.entries.push(e);
    else groups.push({ section: e.section, entries: [e] });
  }
  return groups;
}

/** The value as the Form shows it: a string without its quotes, the rest as written. */
export function formValue(raw: string): string {
  return tomlKind(raw) === "string" ? raw.trim().slice(1, -1).replaceAll('\\"', '"') : raw.trim();
}

/** The value the Form writes back: a string gets its quotes again. */
export function rawFromForm(kind: TomlKind, value: string): string {
  return kind === "string" ? `"${value.replaceAll('"', '\\"')}"` : value.trim();
}

/** Replace the value of the entry at a line, keeping the key, its indent and the lines around it. */
export function setTomlValue(text: string, entry: TomlEntry, raw: string): string {
  const lines = text.split("\n");
  const old = lines[entry.line - 1] ?? "";
  const indent = /^\s*/.exec(old)?.[0] ?? "";
  lines.splice(entry.line - 1, entry.end - entry.line + 1, `${indent}${entry.key} = ${raw}`);
  return lines.join("\n");
}

/* ---------- the diff before a save ---------- */

const CONTEXT = 2;

export type DiffOp = { op: "ctx" | "del" | "add"; text: string };

/** The longest edit script Myers' search follows before it gives up on a minimal one and says the whole changed middle was replaced. At 2000 edits the trace is about 4 million numbers. */
const MAX_EDITS = 2000;

/**
 * A real line diff, Myers' O(ND) algorithm, over the two texts' lines: what is the same, what was removed and what was added, in order. Equal lines at the start and the end are set aside first, so a long file
 * with a few changes costs next to nothing. Nothing here knows what the lines mean; it is the two texts and nothing else, never a model's summary of them.
 */
export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const head: DiffOp[] = a.slice(0, s).map((text) => ({ op: "ctx", text }));
  const tail: DiffOp[] = a.slice(ea).map((text) => ({ op: "ctx", text }));
  const A = a.slice(s, ea);
  const B = b.slice(s, eb);
  const n = A.length;
  const m = B.length;
  const replaced = (): DiffOp[] => [
    ...A.map((text): DiffOp => ({ op: "del", text })),
    ...B.map((text): DiffOp => ({ op: "add", text })),
  ];
  if (n === 0 || m === 0) return [...head, ...replaced(), ...tail];
  const cap = Math.min(n + m, MAX_EDITS);
  const off = cap + 1;
  const v = new Int32Array(2 * cap + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= cap && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[k - 1 + off] ?? 0) < (v[k + 1 + off] ?? 0))
          ? (v[k + 1 + off] ?? 0)
          : (v[k - 1 + off] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      v[k + off] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    trace.push(v.slice(off - d - 1, off + d + 2));
  }
  if (found < 0) return [...head, ...replaced(), ...tail];
  const rev: DiffOp[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1] as Int32Array;
    const get = (k: number): number => prev[k + d] ?? 0;
    const k = x - y;
    const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = get(pk);
    const py = px - pk;
    const sx = down ? px : px + 1;
    const sy = down ? py + 1 : py;
    while (x > sx && y > sy) {
      rev.push({ op: "ctx", text: A[x - 1] ?? "" });
      x--;
      y--;
    }
    if (down) {
      rev.push({ op: "add", text: B[y - 1] ?? "" });
      y--;
    } else {
      rev.push({ op: "del", text: A[x - 1] ?? "" });
      x--;
    }
  }
  while (x > 0 && y > 0) {
    rev.push({ op: "ctx", text: A[x - 1] ?? "" });
    x--;
    y--;
  }
  return [...head, ...rev.reverse(), ...tail];
}

/** Line endings are not content: CRLF and LF texts are compared on their lines, and the note says when only the endings differ. */
const lf = (t: string): string => t.replace(/\r\n?/g, "\n");
const eolOf = (t: string): "CRLF" | "LF" | "mixed" | "none" => {
  const crlf = (t.match(/\r\n/g) ?? []).length;
  const lone = (t.match(/(^|[^\r])\n/g) ?? []).length;
  return crlf === 0 && lone === 0 ? "none" : crlf > 0 && lone > 0 ? "mixed" : crlf > 0 ? "CRLF" : "LF";
};

/** A sentence about what a line diff cannot show: the line endings changed (CRLF against LF), or the last newline was added or dropped. Null when there is nothing to say. */
export function diffNote(saved: string, draft: string): string | null {
  const x = eolOf(saved);
  const y = eolOf(draft);
  const notes: string[] = [];
  if (x !== y && x !== "none" && y !== "none")
    notes.push(`Line endings changed from ${x} to ${y}. The lines below are compared without them.`);
  const endA = lf(saved).endsWith("\n");
  const endB = lf(draft).endsWith("\n");
  if (saved !== "" && draft !== "" && endA !== endB)
    notes.push(endB ? "A final newline was added." : "The final newline was removed.");
  return notes.length > 0 ? notes.join(" ") : null;
}

/** The hunks between the saved text and the draft, by line, with two unchanged lines of context on each side. Empty when the two texts have the same lines. */
export function lineHunks(saved: string, draft: string): DiffHunk[] {
  if (saved === draft) return [];
  const a = lf(saved).split("\n");
  const b = lf(draft).split("\n");
  // a final newline is a note, not a changed line
  if (a[a.length - 1] === "") a.pop();
  if (b[b.length - 1] === "") b.pop();
  type Op = DiffOp;
  const ops: Op[] = diffLines(a, b);
  const hunks: DiffHunk[] = [];
  let at = 0;
  let newLine = 1;
  const newLineAt: number[] = [];
  for (const o of ops) {
    newLineAt.push(newLine);
    if (o.op !== "del") newLine++;
  }
  while (at < ops.length) {
    if (ops[at]?.op === "ctx") {
      at++;
      continue;
    }
    let end = at;
    while (end < ops.length && ops[end]?.op !== "ctx") end++;
    const lead = ops.slice(Math.max(0, at - CONTEXT), at).filter((o) => o.op === "ctx");
    const trail = ops.slice(end, end + CONTEXT).filter((o) => o.op === "ctx");
    const mid = ops.slice(at, end);
    const text = (ls: readonly Op[]): string => ls.map((l) => l.text).join("\n");
    const before = text(lead);
    const after = text(trail);
    hunks.push({
      id: `h${hunks.length + 1}`,
      context: `Line ${newLineAt[at] ?? 1}`,
      removed: text(mid.filter((o) => o.op === "del")),
      added: text(mid.filter((o) => o.op === "add")),
      ...(before ? { before } : {}),
      ...(after ? { after } : {}),
    });
    at = end;
  }
  return hunks;
}

export function draftDiff(path: string, saved: string, draft: string): DiffFile {
  const hunks = lineHunks(saved, draft);
  const count = (s: string): number => (s ? s.split("\n").length : 0);
  return {
    path,
    added: hunks.reduce((n, h) => n + count(h.added), 0),
    removed: hunks.reduce((n, h) => n + count(h.removed), 0),
    body: "text",
    hunks,
  };
}

/* ---------- words for a failed press ---------- */

/** A capability's error code as a sentence. The code is never shown. */
export function errorWords(e: unknown, what: string): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "validation.conflict" || code === "validation.version_conflict") return `Someone changed this first. Reload and try ${what} again.`;
  if (code === "auth.forbidden" || code === "auth.denied") return `You cannot ${what} here.`;
  if (code === "validation.precondition_failed") return `That is no longer possible, so ${what} did not happen.`;
  return `Could not ${what}. Try again.`;
}

/* ---------- an agent's suggestion for its file ---------- */

/** A suggestion's unified diff as hunks: each "@@" starts one; " " lines are context, "-" removed, "+" added. */
export function suggestionHunks(diff: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let cur: {
    id: string;
    context: string;
    before: string[];
    removed: string[];
    added: string[];
    after: string[];
    seen: boolean;
  } | null = null;
  const flush = (): void => {
    if (!cur) return;
    const before = cur.before.join("\n");
    const after = cur.after.join("\n");
    hunks.push({
      id: cur.id,
      context: cur.context,
      removed: cur.removed.join("\n"),
      added: cur.added.join("\n"),
      ...(before ? { before } : {}),
      ...(after ? { after } : {}),
    });
  };
  for (const l of diff.split("\n")) {
    if (l.startsWith("@@")) {
      flush();
      const m = /\+(\d+)/.exec(l);
      cur = {
        id: `s${hunks.length + 1}`,
        context: `Line ${m?.[1] ?? "1"}`,
        before: [],
        removed: [],
        added: [],
        after: [],
        seen: false,
      };
      continue;
    }
    if (!cur) continue;
    if (l.startsWith("-")) {
      cur.removed.push(l.slice(1));
      cur.seen = true;
    } else if (l.startsWith("+")) {
      cur.added.push(l.slice(1));
      cur.seen = true;
    } else if (l.startsWith(" ")) (cur.seen ? cur.after : cur.before).push(l.slice(1));
  }
  flush();
  return hunks;
}

export function suggestsLine(agent: string, n: number, file: string): string {
  return `${agent} suggests ${plural(n, "change", "changes")} to ${file}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Oct 24", in UTC so a server and a browser agree. */
export function shortDay(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** The newest version of a file. */
export function latestVersion(rows: readonly VersionRow[]): VersionRow | null {
  return rows.reduce<VersionRow | null>((a, v) => (a === null || v.n > a.n ? v : a), null);
}

/** Put a suggestion's diff into the text: each hunk's unchanged lines above, the removed lines and the unchanged lines below must be found together; they are replaced by the unchanged lines and the added ones. A hunk that no longer matches is left out. */
export function applySuggestion(text: string, diff: string): string {
  return applySuggestionStrict(text, diff) ?? applyAvailable(text, diff);
}

/** The text with every hunk of the suggestion applied; null when any hunk does not fit the text as it is now (the file moved on, or the diff was never about this text). */
export function applySuggestionStrict(text: string, diff: string): string | null {
  return applyHunks(text, diff, true);
}

/** The hunks that fit, applied; the rest are left out. */
function applyAvailable(text: string, diff: string): string {
  return applyHunks(text, diff, false) ?? text;
}

function applyHunks(text: string, diff: string, strict: boolean): string | null {
  let lines = text.split("\n");
  for (const h of suggestionHunks(diff)) {
    const split = (t: string | undefined): string[] => (t ? t.split("\n") : []);
    const before = split(h.before);
    const removed = split(h.removed);
    const after = split(h.after);
    const old = [...before, ...removed, ...after];
    let at = -1;
    for (let i = 0; i + old.length <= lines.length && at < 0; i++) if (old.every((l, k) => lines[i + k] === l)) at = i;
    if (at < 0) {
      if (strict) return null;
      continue;
    }
    lines = [...lines.slice(0, at), ...before, ...split(h.added), ...after, ...lines.slice(at + old.length)];
  }
  return lines.join("\n");
}

/** "Max output tokens" from max_output_tokens. */
export function humanKey(key: string): string {
  const w = key.replaceAll("_", " ").replaceAll("-", " ").trim();
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : key;
}

export interface Choice {
  id: string;
  label: string;
}

export const MODEL_CHOICES: readonly Choice[] = [
  { id: "claude-opus-4-7", label: "Claude Opus 4.7" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
  { id: "gpt-5", label: "GPT-5" },
  { id: "kimi-k2", label: "Kimi K2" },
];

/** Keys of agent.toml that are a pick from a short list, not free text. A list key (fallback) is a list of one pick. */
export const TOML_CHOICES: Readonly<Record<string, readonly Choice[]>> = {
  primary: MODEL_CHOICES,
  fallback: MODEL_CHOICES,
  effort: [
    { id: "light", label: "Light" },
    { id: "balanced", label: "Balanced" },
    { id: "deep", label: "Deep" },
  ],
  mode: [
    { id: "asker", label: "Whoever asks" },
    { id: "owner", label: "The owner" },
  ],
};

/** The choice a key currently holds, as its id (a one-item list gives its item). Null when the key is not a pick or holds something else. */
export function choiceOf(key: string, raw: string): { id: string; list: boolean } | null {
  if (!TOML_CHOICES[key]) return null;
  const list = tomlKind(raw) === "list";
  const m = list ? /^\[\s*"([^"]*)"\s*\]$/.exec(raw.trim()) : /^"([^"]*)"$/.exec(raw.trim());
  return m ? { id: m[1] ?? "", list } : null;
}

export function choiceRaw(id: string, list: boolean): string {
  return list ? `["${id}"]` : `"${id}"`;
}

/** When a comment was written: "Today 9:38 am" the same UTC day, else "Oct 22". UTC so a server and a browser agree. */
export function stamp(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  if (
    d.getUTCFullYear() === n.getUTCFullYear() &&
    d.getUTCMonth() === n.getUTCMonth() &&
    d.getUTCDate() === n.getUTCDate()
  ) {
    const h = d.getUTCHours();
    return `Today ${h % 12 === 0 ? 12 : h % 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
  }
  return shortDay(at);
}

/* ---------- the whole document ---------- */

/** A text as its paragraphs. */
export function paragraphsOfText(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/**
 * Two versions of a prose file as one reading: each change is a hunk, and the unchanged paragraphs between and around the changes are the hunk's `before` (and, for the last, `after`) in full, so the open file reads as
 * the whole document with its changes marked in place. Built from the two versions' text (files.read), because files.diff and changesets.diff carry three paragraphs of context only.
 */
export function wholeDocument(a: readonly string[], b: readonly string[]): DiffHunk[] {
  const w = b.length + 1;
  const t = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      t[i * w + j] =
        a[i] === b[j] ? (t[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(t[(i + 1) * w + j] ?? 0, t[i * w + j + 1] ?? 0);
  type Op = { op: "ctx" | "del" | "add"; text: string };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ op: "ctx", text: a[i] ?? "" });
      i++;
      j++;
    } else if ((t[(i + 1) * w + j] ?? 0) >= (t[i * w + j + 1] ?? 0)) {
      ops.push({ op: "del", text: a[i] ?? "" });
      i++;
    } else {
      ops.push({ op: "add", text: b[j] ?? "" });
      j++;
    }
  }
  while (i < a.length) ops.push({ op: "del", text: a[i++] ?? "" });
  while (j < b.length) ops.push({ op: "add", text: b[j++] ?? "" });
  const hunks: DiffHunk[] = [];
  let ctx: string[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  let at = 0;
  const flush = (): void => {
    if (!removed.length && !added.length) return;
    const before = ctx.join("\n\n");
    hunks.push({
      id: `w${hunks.length + 1}`,
      context: `Paragraph ${at + 1}`,
      removed: removed.join("\n\n"),
      added: added.join("\n\n"),
      ...(before ? { before } : {}),
    });
    ctx = [];
    removed = [];
    added = [];
  };
  ops.forEach((o) => {
    if (o.op === "ctx") {
      flush();
      ctx.push(o.text);
      at++;
    } else {
      if (!removed.length && !added.length) at = hunks.length + ctx.length;
      if (o.op === "del") removed.push(o.text);
      else added.push(o.text);
    }
  });
  flush();
  const last = hunks[hunks.length - 1];
  if (last && ctx.length) hunks[hunks.length - 1] = { ...last, after: ctx.join("\n\n") };
  return hunks;
}
