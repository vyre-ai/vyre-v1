// scripts/v2-standard.mjs: every rule has a fixture that passes on good code and fails on bad code, plus the diff reader, waivers and the command line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, parseDiff, runStandard } from "./v2-standard.mjs";

// words the rules look for are built from parts so this file does not trip its own check
const w = (...p: string[]) => p.join("");
const IGNORE = w("@ts-", "ignore");
const EXPECT = w("@ts-", "expect-error");
const TODO = w("TO", "DO");
const WAIVE = w("// standard-", "ok: ");

interface Opts {
  isNew?: boolean;
  head?: Record<string, string>;
  base?: Record<string, string>;
  io?: string[];
  commits?: Array<{ sha: string; subject: string; body?: string; authorEmail?: string }>;
}
function file(path: string, text: string, o: Opts = {}) {
  const added = text === "" ? [] : text.split("\n").map((t, i) => ({ n: i + 1, text: t }));
  return { path, isNew: o.isNew ?? true, deleted: false, binary: false, added, total: added.length };
}
function run(path: string, text: string, o: Opts = {}) {
  const head: Record<string, string> = { [path]: text, ...(o.head ?? {}) };
  const ctx = { readHead: (p: string) => head[p] ?? null, readBase: (p: string) => (o.base ?? {})[p] ?? null, ioBaseline: new Set(o.io ?? []) };
  return evaluate({ files: [file(path, text, o)], commits: (o.commits ?? []).map((c) => ({ body: "", authorEmail: "a@b.c", ...c })), ctx });
}
const rulesOf = (r: ReturnType<typeof run>) => r.findings.map((f) => f.rule);
function bad(rule: string, path: string, text: string, o: Opts = {}) {
  const r = run(path, text, o);
  assert.ok(rulesOf(r).includes(rule), `expected ${rule} on ${JSON.stringify(text)}, got ${JSON.stringify(r.findings)}`);
}
function good(rule: string, path: string, text: string, o: Opts = {}) {
  const r = run(path, text, o);
  assert.ok(!rulesOf(r).includes(rule), `unexpected ${rule} on ${JSON.stringify(text)}: ${JSON.stringify(r.findings)}`);
}

test("no-any: any in a type fails, unknown and text in a comment or string pass", () => {
  for (const t of ["const a: any = 1;", "const b = x as any;", "const c = <any>x;", "let d: Promise<any>;", "let e: Record<string, any>;", "function f(x: any[]) {}"]) {
    bad("no-any", "host/src/a.ts", t);
  }
  for (const t of ["const a: unknown = 1;", "// avoid : any in new code", 'const s = "x: any";', "const company = 1;"]) good("no-any", "host/src/a.ts", t);
  good("no-any", "host/src/a.mjs", "function f(x) { return x; } // : any");
});

test("no-ts-ignore: a suppression fails; an expect-error needs a reason on the same line", () => {
  bad("no-ts-ignore", "host/src/a.ts", `// ${IGNORE}`);
  bad("no-ts-ignore", "host/src/a.ts", `// ${EXPECT}`);
  bad("no-ts-ignore", "host/src/a.ts", `/* ${EXPECT} */`);
  good("no-ts-ignore", "host/src/a.ts", `// ${EXPECT}: the library types omit this field`);
  good("no-ts-ignore", "host/src/a.ts", "const a = 1;");
});

test("no-default-export: a new file may not; an old file, a manifest and a config may", () => {
  bad("no-default-export", "host/src/a.ts", "export default function f() {}");
  bad("no-default-export", "ui/src/v2/room/index.ts", "export { x as default };");
  good("no-default-export", "host/src/a.ts", "export function f() {}");
  good("no-default-export", "host/src/a.ts", "export default function f() {}", { isNew: false });
  good("no-default-export", "manifests/chat.ts", "export default defineManifest({});");
  good("no-default-export", "vite.config.ts", "export default {};");
});

test("no-new-dependency: a name that was not in the file before fails", () => {
  const before = JSON.stringify({ dependencies: { yjs: "1" } });
  const same = JSON.stringify({ dependencies: { yjs: "2" }, devDependencies: { "@vyre/lib": "*" } }, null, 2);
  const more = JSON.stringify({ dependencies: { yjs: "1", "left-pad": "1" } }, null, 2);
  bad("no-new-dependency", "modules/x/package.json", more, { isNew: false, base: { "modules/x/package.json": before } });
  good("no-new-dependency", "modules/x/package.json", same, { isNew: false, base: { "modules/x/package.json": before } });
  bad("no-new-dependency", "modules/y/package.json", more);
});

test("no-new-dependency: an approved name at its exact pinned version passes; another version or name fails", () => {
  const pkg = (deps: Record<string, string>) => JSON.stringify({ dependencies: deps }, null, 2);
  const p = "modules/huddles/package.json";
  const base = { [p]: pkg({}) };
  good("no-new-dependency", p, pkg({ "turn-server": "0.10.0" }), { isNew: false, base });
  bad("no-new-dependency", p, pkg({ "turn-server": "0.11.0" }), { isNew: false, base });
  bad("no-new-dependency", p, pkg({ "turn-server": "^0.10.0" }), { isNew: false, base });
  bad("no-new-dependency", p, pkg({ "other-server": "0.10.0" }), { isNew: false, base });
  assert.match(run(p, pkg({ "turn-server": "0.11.0" }), { isNew: false, base }).findings[0].message, /different version/);
});

test("no-raw-effect: a surface and a module reach the world through the door only", () => {
  const ui = "ui/src/v2/room/index.ts";
  for (const t of ['const r = await fetch("/x");', "const s = new WebSocket(u);", 'import http from "node:http";', "localStorage.setItem(k, v);", "const db = indexedDB.open(n);", 'import { spawn } from "child_process";', "const x = new XMLHttpRequest();"]) {
    bad("no-raw-effect", ui, t);
    bad("no-raw-effect", "modules/mail/impl.ts", t);
  }
  for (const t of ['await ctx.data.act("mail.send", i);', "const fetchRows = 1; fetchRows();", "other.fetch(1);", 'const s = "fetch(";']) good("no-raw-effect", ui, t);
  good("no-raw-effect", "modules/mail/impl.ts", 'const r = await fetch("/x");', { io: ["modules/mail/impl.ts"] });
  good("no-raw-effect", "modules/mail/tests/a.test.ts", 'const r = await fetch("/x");');
  good("no-raw-effect", "ui/src/v2/shell/harness.ts", 'import { chromium } from "playwright-core";');
  good("no-raw-effect", "host/src/a.ts", 'const r = await fetch("/x");');
});

test("no-raw-clock: the system clock, random ids and a timer used to wait fail in new product code", () => {
  for (const t of ["const t = Date.now();", "const d = new Date();", "const id = Math.random();", "setInterval(tick, 10);", "await new Promise((r) => setTimeout(r, 5));"]) {
    bad("no-raw-clock", "host/src/a.ts", t);
  }
  for (const t of ["const d = new Date(ts);", "setTimeout(() => el.focus(), 0);", "const t = clock.now();"]) good("no-raw-clock", "host/src/a.ts", t);
  good("no-raw-clock", "host/src/a.test.ts", "const t = Date.now();");
  good("no-raw-clock", "kernel/src/clock/index.ts", "const t = Date.now();");
});

test("no-html-from-data: a value in markup must be esc( ); static markup passes", () => {
  const p = "ui/src/v2/room/index.ts";
  for (const t of [
    "el.innerHTML = `<b>${name}</b>`;",
    'el.innerHTML = "<b>" + name + "</b>";',
    "el.innerHTML = html;",
    'el.insertAdjacentHTML("beforeend", row);',
    "el.outerHTML = `<i>${a.b}</i>`;",
    "el.innerHTML = `<ul>${rows.map((r) => `<li>${r.name}</li>`).join('')}</ul>`;",
    "el.innerHTML = `<b>${esc(a)}${b}</b>`;",
  ]) {
    bad("no-html-from-data", p, t);
  }
  for (const t of [
    'el.innerHTML = "";',
    'el.innerHTML = "<b>static</b>";',
    "el.innerHTML = `<b>${esc(name)}</b>`;",
    "el.innerHTML = `<ul>${rows.map((r) => `<li>${esc(r.name)}</li>`).join('')}</ul>`;",
    "el.innerHTML = `<p>${open ? `<b>${esc(x)}</b>` : ''}</p>`;",
    "el.innerHTML = `<p>${ok && '<i></i>'}</p>`;",
    'el.insertAdjacentHTML("beforeend", `<li>${esc(n)}</li>`);',
    "el.textContent = name;",
  ]) {
    good("no-html-from-data", p, t);
  }
  good("no-html-from-data", "host/src/a.ts", "el.innerHTML = html;");
});

test("no-html-from-data: a template that runs over several lines is read whole", () => {
  const p = "ui/src/v2/room/index.ts";
  good("no-html-from-data", p, ["el.innerHTML = `", "  <div>", "    ${esc(a)}", "  </div>", "`;"].join("\n"));
  bad("no-html-from-data", p, ["el.innerHTML = `", "  <div>", "    ${a}", "  </div>", "`;"].join("\n"));
});

test("tokens-only: no raw colour outside tokens.css and no !important", () => {
  const css = "ui/src/v2/room/room.css";
  for (const t of [".v2-room a { color: #ff0000; }", ".v2-room a { color: #fff; }", ".v2-room a { background: rgba(0, 0, 0, .2); }", ".v2-room a { color: hsl(10 20% 30%); }", ".v2-room a { color: red !important; }"]) {
    bad("tokens-only", css, t);
  }
  for (const t of [".v2-room a { color: var(--ink); }", ".v2-room a { background: rgb(var(--ink-rgb) / .2); }", ".v2-room #add-row { margin: 0; }", ".v2-room a:hover #add {", "/* #fff is the old colour */"]) {
    good("tokens-only", css, t);
  }
  good("tokens-only", "ui/src/v2/tokens.css", ":root { --ink: #101010; --bg: rgb(1 2 3); }");
});

test("scoped-css: every top level selector is under .v2-<mod> (.v2 in a shared file)", () => {
  const css = "ui/src/v2/room/room.css";
  bad("scoped-css", css, ".v2-room .a { color: var(--c); }\n.b { color: var(--c); }");
  bad("scoped-css", css, ".v2-room .a, .c { color: var(--c); }");
  bad("scoped-css", css, "@media (min-width: 600px) {\n  .loose { color: var(--c); }\n}");
  bad("scoped-css", css, ".v2-roomy { color: var(--c); }");
  bad("scoped-css", "ui/src/v2/shell.css", ".other { color: var(--c); }");
  good("scoped-css", css, ".v2-room .a { color: var(--c); }\n.v2-room.dark .b { color: var(--c); }");
  good("scoped-css", css, ".v2-room {\n  .b { color: var(--c); }\n  &:hover { color: var(--c); }\n}");
  good("scoped-css", css, "@media (min-width: 600px) {\n  .v2-room .a { color: var(--c); }\n}\n@keyframes spin {\n  from { opacity: 0; }\n  to { opacity: 1; }\n}");
  good("scoped-css", "ui/src/v2/shell.css", ".v2 .a { color: var(--c); }");
  good("scoped-css", css, ".g-tile:where(.v2-room, .v2-room *) { color: var(--c); }");
  bad("scoped-css", css, ".g-tile:where(.v2-other, .v2-other *) { color: var(--c); }");
  good("scoped-css", css, "html[data-still] .v2-room * { color: var(--c); }");
  bad("scoped-css", css, "html[data-still] .other * { color: var(--c); }");
  good("scoped-css", "ui/src/v2/harness/demo/demo.css", ".v2-demo .a { color: var(--c); }");
});

test("scoped-css: only a selector that was added is reported", () => {
  const css = "ui/src/v2/room/room.css";
  const whole = ".old { color: var(--c); }\n.v2-room .new { color: var(--c); }";
  const f = { ...file(css, whole, { isNew: false }), added: [{ n: 2, text: ".v2-room .new { color: var(--c); }" }] };
  const ctx = { readHead: () => whole, readBase: () => null, ioBaseline: new Set<string>() };
  assert.equal(evaluate({ files: [f], ctx }).findings.length, 0);
});

test("no-empty-catch, no-console and no-todo", () => {
  for (const t of ["try { f(); } catch (e) {}", "try { f(); } catch {}", "try {\n f();\n} catch (e) {\n}", "p.catch(() => {});", "p.catch(() => undefined);"]) bad("no-empty-catch", "host/src/a.ts", t);
  good("no-empty-catch", "host/src/a.ts", "try { f(); } catch (e) { throw wrap(e); }");
  good("no-empty-catch", "host/src/a.ts", 'const s = "catch (e) {}";');
  bad("no-console", "host/src/a.ts", 'console.log("x");');
  good("no-console", "scripts/a.mjs", 'console.log("x");');
  good("no-console", "host/src/a.test.ts", 'console.log("x");');
  good("no-console", "host/src/a.ts", 'const s = "console.log(x)";');
  bad("no-todo", "host/src/a.ts", `// ${TODO} later`);
  bad("no-todo", "ui/src/v2/room/room.css", `/* ${w("FIX", "ME")} */`);
  good("no-todo", "host/src/a.ts", "// the reason this is done by hand");
});

test("file-size: a new file over 400 lines fails; exact 400, sample data, and an old file pass", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join("\n");
  bad("file-size", "host/src/big.ts", lines(401));
  good("file-size", "host/src/ok.ts", lines(400));
  good("file-size", "ui/src/v2/room/sample.ts", lines(900));
  good("file-size", "host/src/big.ts", lines(900), { isNew: false });
  good("file-size", "host/generated/big.ts", lines(900));
  good("file-size", "docs/big.md", lines(900));
  good("file-size", "kernel/conformance/authority-decisions.json", lines(900));
  good("file-size", "host/src/data.jsonl", lines(900));
});

test("labelled-icon-button: an icon only button needs an aria-label", () => {
  const p = "ui/src/v2/room/index.ts";
  bad("labelled-icon-button", p, "const h = '<button class=\"x\"><svg viewBox=\"0 0 1 1\"><path d=\"M0 0\"/></svg></button>';");
  bad("labelled-icon-button", p, ["const h = `", "<button type=\"button\">", "  <svg></svg>", "</button>`;"].join("\n"));
  good("labelled-icon-button", p, "const h = '<button aria-label=\"Close\" title=\"Close\"><svg></svg></button>';");
  good("labelled-icon-button", p, "const h = '<button><svg></svg> Close</button>';");
  good("labelled-icon-button", p, "const h = '<button>Close</button><button aria-label=\"x\"><svg></svg></button>';");
  good("labelled-icon-button", "host/src/a.ts", "const h = '<button><svg></svg></button>';");
});

test("manifest-complete: an outward capability declares its gate, a write declares its idempotency", () => {
  const m = "manifests/mail.ts";
  bad("manifest-complete", m, 'export const a = outward("mail.send", "Send a mail", { in: {} });');
  bad("manifest-complete", m, 'outward("mail.send", "Send", { gate: { act: "none" } })');
  bad("manifest-complete", m, 'outward("mail.send", "Send", { gate: "none" })');
  bad("manifest-complete", m, 'write("mail.flag", "Flag", { in: { a: 1 } })');
  bad("manifest-complete", m, 'write("mail.flag", "Flag")');
  good("manifest-complete", m, 'outward("mail.send", "Send", { gate: { act: "send" } })');
  good("manifest-complete", m, 'outward("mail.send", "Send", { gate: { act: "none", reason: "stays inside the Space" } })');
  good("manifest-complete", m, 'write("mail.flag", "Flag", { idem: "natural" })');
  good("manifest-complete", m, 'create("mail.draft", "Make a draft", { in: {} })');
  good("manifest-complete", m, 'read("mail.list", "List")');
  good("manifest-complete", m, 'write("mail.flag", "Flag", { ...common })');
  good("manifest-complete", "host/src/a.ts", 'write("mail.flag", "Flag")');
});

test("no-secret-in-log: a log or error call may not name a secret or a message body", () => {
  const p = "host/src/a.ts";
  for (const t of ['logger.info("got", token);', "log.warn(`key ${apiKey}`);", 'throw new Error("bad " + password);', "ctx.log.error(msg.body);", "logger.debug({ authorization });"]) {
    bad("no-secret-in-log", p, t);
  }
  for (const t of ['logger.info("token expired");', 'throw new Error("sign in again");', "logger.info({ count: n });", "console.log(document.body);"]) good("no-secret-in-log", p, t);
  good("no-secret-in-log", "host/src/a.test.ts", "logger.info(token);");
});

test("commit-message: no AI, no model, no co-author line in any commit since the base", () => {
  const rules = (subject: string, body = "", authorEmail = "a@b.c") =>
    evaluate({ files: [], commits: [{ sha: "0123456789abcdef", subject, body, authorEmail }], ctx: { readHead: () => null, readBase: () => null, ioBaseline: new Set() } }).findings.map((f) => f.rule);
  assert.deepEqual(rules("feat: add the door"), []);
  assert.deepEqual(rules("fix: the data model of a thread"), []);
  assert.deepEqual(rules("feat: x", `Co-${"Authored"}-By: Someone <s@x.y>`), ["commit-message"]);
  assert.deepEqual(rules("feat: written by Claude"), ["commit-message"]);
  assert.deepEqual(rules("feat: x", "Generated with a tool"), ["commit-message"]);
  assert.deepEqual(rules("feat: drafted using an LLM"), ["commit-message"]);
  assert.deepEqual(rules("feat: the Anthropic adapter retries"), []);
  assert.deepEqual(rules("feat: an AI summary in the room"), []);
  assert.deepEqual(rules("feat: x", "", "bot@anthropic.com"), ["commit-message"]);
});

test("a waiver on the same line silences that line and is listed; without a reason it is a finding", () => {
  const r = run("host/src/a.ts", `const a: any = 1; ${WAIVE}the wire format has no type`);
  assert.deepEqual(r.findings, []);
  assert.equal(r.waivers.length, 1);
  assert.deepEqual(r.waivers[0].rules, ["no-any"]);
  assert.match(r.waivers[0].reason, /wire format/);
  const other = run("host/src/a.ts", `const a: any = 1;\nconst b: any = 2; ${WAIVE}ok here`);
  assert.deepEqual(other.findings.map((f) => f.line), [1]);
  const blank = run("host/src/a.ts", "const a: any = 1; " + w("// standard-", "ok:"));
  assert.ok(rulesOf(blank).includes("waiver-reason"));
  assert.ok(rulesOf(blank).includes("no-any"));
  const css = run("ui/src/v2/room/room.css", `.v2-room a { color: #fff; } /* ${w("standard-", "ok: ")}brand mark */`);
  assert.deepEqual(css.findings, []);
});

test("file-size and no-raw-effect cannot be waived; a named known exception passes; waivers are counted per rule", () => {
  const big = ["// " + w("standard-", "ok: ") + "it is long"].concat(Array.from({ length: 450 }, (_, i) => `const v${i} = ${i};`)).join("\n");
  assert.ok(rulesOf(run("host/src/big.ts", big)).includes("file-size"));
  const fetchLine = `const r = await fetch("/x"); // ${w("standard-", "ok: ")}needed`;
  const r = run("ui/src/v2/room/index.ts", fetchLine);
  assert.ok(rulesOf(r).includes("no-raw-effect"));
  assert.match(r.findings[0].message, /cannot be waived/);
  const known = run("ui/src/v2/work/liveview.ts", "const s = new WebSocket(u);");
  assert.deepEqual(known.findings, []);
  assert.equal(known.exceptions[0].owner, "s8-work");
  const counted = run("host/src/a.ts", `const a: any = 1; // ${w("standard-", "ok: ")}wire\nconst b: any = 2; // ${w("standard-", "ok: ")}wire`);
  assert.deepEqual(counted.waiverCounts, { "no-any": 2 });
});

test("the diff reader gives new line numbers, ignores deleted and binary files, and survives a content line that looks like a header", () => {
  const diff = [
    "diff --git a/x/a.ts b/x/a.ts",
    "index 1..2 100644",
    "--- a/x/a.ts",
    "+++ b/x/a.ts",
    "@@ -3,0 +4,2 @@ fn",
    "+first",
    "+++ looks like a header",
    "@@ -9 +11 @@",
    "-gone",
    "+second",
    "diff --git a/x/new.ts b/x/new.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/x/new.ts",
    "@@ -0,0 +1,2 @@",
    "+a",
    "+b",
    "diff --git a/x/old.ts b/x/old.ts",
    "deleted file mode 100644",
    "--- a/x/old.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-x",
    "diff --git a/x/i.png b/x/i.png",
    "Binary files a/x/i.png and b/x/i.png differ",
  ].join("\n");
  const files = parseDiff(diff);
  assert.deepEqual(files.map((f: { path: string }) => f.path), ["x/a.ts", "x/new.ts"]);
  assert.deepEqual(files[0].added, [{ n: 4, text: "first" }, { n: 5, text: "++ looks like a header" }, { n: 11, text: "second" }]);
  assert.equal(files[1].isNew, true);
  assert.equal(files[1].total, 2);
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
}
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "v2std-"));
  git(dir, "init", "-q", "-b", "v2");
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  return { dir, put };
}
const script = join(dirname(fileURLToPath(import.meta.url)), "v2-standard.mjs");

test("on a real branch only what the branch added is checked: old code never fails", () => {
  const { dir, put } = repo();
  try {
    put("host/src/old.ts", "export const a: any = 1;\n");
    git(dir, "add", "."), git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "lane");
    put("host/src/old.ts", "export const a: any = 1;\nexport const b = 2;\n");
    put("host/src/new.ts", "export const c: any = 3;\n");
    git(dir, "add", "."), git(dir, "commit", "-q", "-m", "feat: add c");
    const r = runStandard({ cwd: dir, base: "v2" });
    assert.deepEqual(r.findings.map((f: { path: string; line: number; rule: string }) => `${f.path}:${f.line} ${f.rule}`), ["host/src/new.ts:1 no-any"]);
    const cli = spawnSync(process.execPath, [script, "--base", "v2", "--cwd", dir], { encoding: "utf8" });
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /^host\/src\/new\.ts:1 no-any /m);
    assert.match(cli.stdout, /^count no-any 1$/m);
    const json = JSON.parse(spawnSync(process.execPath, [script, "--json", "--cwd", dir], { encoding: "utf8" }).stdout);
    assert.equal(json.ok, false);
    assert.equal(json.counts["no-any"], 1);
    put("host/src/new.ts", "export const c: unknown = 3;\n");
    git(dir, "add", "."), git(dir, "commit", "-q", "-m", "fix: type c");
    const clean = spawnSync(process.execPath, [script, "--cwd", dir], { encoding: "utf8" });
    assert.equal(clean.status, 0, clean.stdout);
    assert.match(clean.stdout, /checked 2 files, 0 findings/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a commit that mentions an AI fails the branch", () => {
  const { dir, put } = repo();
  try {
    put("a.txt", "x\n");
    git(dir, "add", "."), git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "lane");
    put("b.txt", "y\n");
    git(dir, "add", "."), git(dir, "commit", "-q", "-m", "feat: b", "-m", `Co-${"Authored"}-By: Bot <bot@example.test>`);
    const r = runStandard({ cwd: dir, base: "v2" });
    assert.deepEqual(r.findings.map((f: { rule: string }) => f.rule), ["commit-message"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("speed: a large diff is checked in under five seconds", () => {
  const body = [
    "export function f(x: unknown) {",
    "  const el = document.createElement('div');",
    "  el.innerHTML = `<b>${esc(String(x))}</b>`;",
    "  try { run(); } catch (e) { throw wrap(e); }",
    "  return `<ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`;",
    "}",
  ].join("\n");
  const files = Array.from({ length: 400 }, (_, i) => file(`ui/src/v2/m${i}/index.ts`, Array.from({ length: 60 }, () => body).join("\n")));
  const ctx = { readHead: () => null, readBase: () => null, ioBaseline: new Set<string>() };
  const t0 = process.hrtime.bigint();
  const r = evaluate({ files, ctx });
  const ms = Number((process.hrtime.bigint() - t0) / 1_000_000n);
  assert.equal(r.findings.length, 0, JSON.stringify(r.findings.slice(0, 3)));
  assert.ok(ms < 5000, `took ${ms} ms`);
});

// built from parts, as above
const OLD = w("apps/app", "/src/");
test("no-old-screen: a new import of an old screen fails, the 2.0 shell and old files among themselves pass", () => {
  bad("no-old-screen", "ui/src/v2/a.ts", `import { x } from "../../../${OLD}places/x.ts";`);
  bad("no-old-screen", "lib/a.ts", `export { x } from "../${OLD}shell/x.ts";`);
  good("no-old-screen", "ui/src/v2/a.ts", 'import { x } from "../../../apps/app/src/v2/x.ts";');
  good("no-old-screen", "apps/app/src/places/a.ts", 'import { x } from "./b.ts";');
});

test("no-second-helper: a second esc or a name lib has fails; changing the one there is passes", () => {
  bad("no-second-helper", "ui/src/v2/mail/a.ts", "export function esc(s: string) { return s; }");
  bad("no-second-helper", "ui/src/v2/mail/a.ts", "export const money = (n: number) => n;");
  good("no-second-helper", "ui/src/v2/esc.ts", "export function esc(s: string) { return s; }", { isNew: false, base: { "ui/src/v2/esc.ts": "export function esc(s) { return s; }" } });
  good("no-second-helper", "ui/src/v2/mail/a.ts", "export function escMail(s: string) { return s; }");
  good("no-second-helper", "ui/src/v2/mail/a.ts", "export function read(s: string) { return s; }");
});

test("no-raw-id: randomUUID fails outside lib/ids.ts", () => {
  bad("no-raw-id", "modules/notes/handlers/a.ts", "const id = randomUUID();");
  good("no-raw-id", "lib/ids.ts", "const id = randomUUID();");
  good("no-raw-id", "modules/notes/tests/a.test.ts", "const id = randomUUID();");
});

test("no-growing-big-file: a long file that gets much longer fails; a few lines, the same or shorter pass", () => {
  const big = (n: number) => "const a = 1;\n".repeat(n);
  const at = (now: number, was: number) => {
    const ctx = { readHead: () => big(now), readBase: () => big(was), ioBaseline: new Set<string>() };
    return evaluate({ files: [{ ...file("host/src/a.ts", "const b = 2;"), isNew: false }], commits: [], ctx }).findings.map((f) => f.rule);
  };
  assert.ok(!at(1230, 1200).includes("no-growing-big-file"));
  assert.ok(at(1231, 1200).includes("no-growing-big-file"));
  assert.ok(!at(1200, 1200).includes("no-growing-big-file"));
  assert.ok(!at(900, 800).includes("no-growing-big-file"));
});
