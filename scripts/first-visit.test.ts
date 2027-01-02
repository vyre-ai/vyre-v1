// @reads /scripts/app-export.mjs
// The web export in few files (apps/app/pack-files.cjs) and the count that stops an export with too many, or with one the page finds out about too late (scripts/lib/first-visit.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
// @ts-expect-error plain JavaScript
import { firstVisits, tooMuch } from "./lib/first-visit.mjs";

const { packFiles } = createRequire(import.meta.url)("../apps/app/pack-files.cjs") as { packFiles: (made: Made, root: string) => Made };
interface File {
  type: string;
  filename: string;
  originFilename: string;
  source: string;
  metadata: Record<string, unknown>;
}
interface Made {
  artifacts: File[];
  assets: unknown[];
}
const DIR = "_expo/static/js/web/";
const hash = (n: string): string => Buffer.from(n).toString("hex").padEnd(32, "0").slice(0, 32);
const file = (n: string): string => `${DIR}${n}-${hash(n)}.js`;
const short = (f: string): string => path.posix.basename(f).replace(/-[0-9a-f]{32}(?=\.)/, "");
const ARRIVED = `(function(){var s=typeof document!=="undefined"&&document.currentScript;if(s){var k="__expo_chunk_completion__";(globalThis[k]||(globalThis[k]=new Set())).add(s.src);}})();`;

/** The parts the first screens load, each with a file of its own and one shared by all, as Expo makes them. */
const PARTS: Record<string, string[]> = {
  "apps/app/src/v2/door/V2Door.tsx": ["V2Door"],
  "apps/app/src/v2/door/V2Claim.tsx": ["V2Claim"],
  "apps/app/src/shell/session/ShellHost.tsx": ["ShellHost", "__shared-a"],
  "apps/app/src/v2/V2Host.tsx": ["V2Host", "__shared-a"],
  "apps/app/src/shell/providers/record-type.ts": ["record-type"],
  "apps/app/src/shell/providers/chats.tsx": ["chats", "__shared-b"],
  "apps/app/src/shell/providers/files.tsx": ["oldfiles", "__shared-b"],
  "generated/routes.ts": ["routes"],
  "generated/screens.ts": ["screens"],
  ...Object.fromEntries(["tokens.css", "faces/faces.css", "file-chips.css", "composer.css", "coming.css", "dialer/dialer.css", "key-who.css", "copy-context.css", "at-list.css", "notice.css", "begin.css", "fresh.css", "ideas.css", "home-question.css", "room/room.css", "learn/learn.css"].map((f) => [`ui/src/v2/${f}`, [path.basename(f, ".css")]])),
  ...Object.fromEntries(["start", "welcome", "shell", "phone", "work", "room", "mail"].map((p) => [`ui/src/v2/${p}/index.ts`, [`index-${p}`, "__shared-a"]])),
  "node_modules/katex/katex.js": ["katex"],
};
function exported(change: { mail?: string; parts?: Record<string, string[]> } = {}): Made {
  const parts = change.parts ?? PARTS;
  const names = [...new Set(Object.values(parts).flat())];
  const lists = Object.values(parts).map((l) => `[${l.map((n) => `"/${file(n)}"`).join()}]`);
  const js = (n: string, source: string, metadata: Record<string, unknown>): File => ({ type: "js", filename: file(n), originFilename: n, source, metadata: { isAsync: true, requires: [file("runtime")], entryPaths: [], modulePaths: [n], ...metadata } });
  const css = (n: string): File => ({ type: "css", filename: `_expo/static/css/${n}-${hash(n)}.css`, originFilename: n, source: `.${n}{color:red}`, metadata: {} });
  return {
    assets: [],
    artifacts: [
      js("runtime", "run();", { isAsync: false, requires: [] }),
      js("index", `go(${lists.join(",")});`, { isAsync: false, entryChunks: Object.fromEntries(Object.entries(parts).map(([p, l]) => [`/repo/${p}`, l.map(file)])) }),
      ...names.map((n) => js(n, `__d("${n}${n === "index-mail" ? (change.mail ?? "") : ""}");\n${ARRIVED}`, {})),
      css("one"),
      css("two"),
    ],
  };
}
const jsOf = (m: Made): File[] => m.artifacts.filter((a) => a.type === "js");
const byName = (m: Made): Map<string, File> => new Map(jsOf(m).map((a) => [short(a.filename), a]));

test("what is needed together is one file, nothing is lost or there twice, and every name still leads to a file", () => {
  const before = exported();
  const after = packFiles(before, "/repo");
  const all = byName(after);
  assert.deepEqual([...all.keys()].sort(), ["chats.js", "computer.js", "door.js", "first.js", "home.js", "index.js", "katex.js", "old.js", "oldfiles.js", "page-mail.js", "page-room.js", "page-welcome.js", "phone.js", "runtime.js", "talk.js"].sort());
  const parts = (m: Made): string[] => jsOf(m).flatMap((a) => a.source.match(/__d\("[^"]+"\)/g) ?? []).sort();
  assert.deepEqual(parts(after), parts(before));
  const there = new Set(jsOf(after).map((a) => a.filename));
  const said = [...jsOf(after).flatMap((a) => a.source.match(/_expo\/static\/js\/web\/[^"]+/g) ?? []), ...jsOf(after).flatMap((a) => a.metadata["requires"] as string[]), ...Object.values(jsOf(after).find((a) => a.metadata["entryChunks"])!.metadata["entryChunks"] as Record<string, string[]>).flat()];
  assert.deepEqual(said.filter((f) => !there.has(f)), []);
  // a file says it has arrived once, at its end: said earlier, a page would run on parts that are not there yet
  for (const a of jsOf(after).filter((x) => x.metadata["isAsync"])) assert.equal(a.source.split("__expo_chunk_completion__").length, 2, a.filename);
  assert.ok(all.get("first.js")!.source.trimEnd().endsWith("})();"));
});

test("the stylesheets are one, in the order they had", () => {
  const css = packFiles(exported(), "/repo").artifacts.filter((a) => a.type === "css");
  assert.equal(css.length, 1);
  assert.equal(css[0]!.source, ".one{color:red}\n.two{color:red}");
});

test("a file kept by browsers for good never changes under its name: what changed, and what names it, is called differently", () => {
  const a = byName(packFiles(exported(), "/repo"));
  const b = byName(packFiles(exported({ mail: "2" }), "/repo"));
  for (const n of ["page-mail.js", "index.js"]) assert.notEqual(a.get(n)!.filename, b.get(n)!.filename, n);
  for (const n of ["first.js", "home.js", "page-room.js"]) assert.equal(a.get(n)!.filename, b.get(n)!.filename, n);
  assert.deepEqual([...byName(packFiles(exported(), "/repo")).values()].map((x) => x.filename), [...a.values()].map((x) => x.filename), "the same export, the same names");
});

test("a first screen that moved is said, not silently left out", () => {
  const { "apps/app/src/v2/V2Host.tsx": _gone, ...parts } = PARTS;
  assert.throws(() => packFiles(exported({ parts }), "/repo"), /V2Host\.tsx/);
});

test("the count names a visit with too many files, and a file the page does not name", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "first-visit-"));
  try {
    const web = path.join(dir, DIR);
    fs.mkdirSync(web, { recursive: true });
    const names = ["first", "home", "door", "computer", "phone", "talk", "pages", "page-room", "page-welcome"];
    const write = (n: string, source = ""): void => fs.writeFileSync(path.join(dir, file(n)), source);
    for (const n of names) write(n);
    write("index", names.map((n) => `["/${file(n)}"]`).join());
    const page = (sheets: number): void => fs.writeFileSync(path.join(dir, "index.html"), `<head><link rel="stylesheet" href="/s.css"/>${Array.from({ length: sheets }, (_, i) => `<link rel="stylesheet" href="/s${i}.css"/>`).join("")}</head><script src="/${file("index")}"></script>`);
    page(0);
    assert.deepEqual(tooMuch(firstVisits(dir)), []);
    write("computer", `["/${file("computer")}","/${file("page-room")}"]`);
    assert.match(tooMuch(firstVisits(dir)).join("\n"), /^computer: found too late: page-room\.js/);
    write("computer");
    // part 7 is listed in "home" and its list begins with a file it only shares. Held by a page nobody opens here it is no part of a first visit; held by "first" it is
    const part = "__d(function(){},7,[1,2]);";
    write("home", `{"0":7,"paths":{"7":["/${file("first")}","/${file("page-room")}"]}}`);
    write("page-room", part);
    assert.deepEqual(tooMuch(firstVisits(dir)), []);
    write("page-room");
    write("first", part);
    assert.match(tooMuch(firstVisits(dir)).join("\n"), /computer: found too late: page-room\.js/);
    write("first");
    write("home");
    page(9);
    assert.equal(tooMuch(firstVisits(dir)).length, 4);
    // an export whose files were not joined names none of them
    write("index", "");
    page(0);
    assert.match(tooMuch(firstVisits(dir)).join("\n"), /door: found too late: first, door/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the export counts before it is used", () => {
  const src = fs.readFileSync(new URL("./app-export.mjs", import.meta.url), "utf8");
  assert.ok(src.indexOf("tooMuch(visits)") > 0 && src.indexOf("tooMuch(visits)") < src.indexOf("precompress(path"));
});
