// Every relative import in a test file must exist. A file deleted by one join turned two tests red at GitHub (Beta 31): nothing before the release run had run them.
//   node scripts/imports-exist.ts [commit]    without a commit: the working tree. Exit 1 and one line for each import that leads nowhere.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

type Node = { type?: unknown } & Record<string, unknown>;
const TEST = /\.test\.[cm]?[jt]sx?$/;
// a parser, so code that a test writes into a string is not read as an import
export function specifiers(file: string, src: string): string[] {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as Node | null;
    if (!n || typeof n !== "object" || typeof n.type !== "string") return;
    const typeOnly = n["importKind"] === "type" || n["exportKind"] === "type";
    const source = n["source"] as Node | null | undefined;
    if (!typeOnly && /^(ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration)$/.test(n.type) && source) out.push(String(source["value"]));
    const first = (n["arguments"] as Node[] | undefined)?.[0];
    if (n.type === "CallExpression" && (n["callee"] as Node).type === "Import" && first?.type === "StringLiteral") out.push(String(first["value"]));
    for (const k of Object.keys(n)) if (k !== "leadingComments" && k !== "trailingComments" && typeof n[k] === "object") walk(n[k]);
  };
  walk(parse(src, { sourceType: "module", errorRecovery: true, plugins: ["typescript", ...(/x$/.test(file) ? (["jsx"] as const) : [])] }).program);
  return out;
}

const TAILS = ["", ".ts", ".tsx", ".js", ".mjs", ".d.ts", "/index.ts", "/index.tsx", "/index.js", ".web.tsx", ".web.ts", ".native.tsx", ".native.ts"];

export function missing(files: string[], tracked: Set<string>, read: (f: string) => string): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!TEST.test(f)) continue;
    const src = read(f);
    const dir = path.posix.dirname(f);
    const there = (spec: string): boolean => {
      const to = path.posix.normalize(path.posix.join(dir, spec.replace(/[?#].*$/, "")));
      return [to, to.replace(/\.js$/, ".ts"), to.replace(/\.jsx$/, ".tsx")].some((b) => TAILS.some((t) => tracked.has(b + t)));
    };
    // parsing every file takes 15 s: only a file where some quoted relative path leads nowhere is parsed
    if ([...src.matchAll(/["'](\.{1,2}\/[^"'\n]*)["']/g)].every((m) => there(m[1]!))) continue;
    let specs: string[];
    try {
      specs = specifiers(f, src);
    } catch (e) {
      out.push(`${f}: could not be read as code (${(e as Error).message.slice(0, 80)})`);
      continue;
    }
    for (const spec of specs) {
      if (!spec.startsWith(".")) continue;
      if (!there(spec)) out.push(`${f}: ${spec} is not there`);
    }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const rev = process.argv[2];
  const git = (a: string[]) => execFileSync("git", a, { cwd: process.cwd(), encoding: "utf8", maxBuffer: 1 << 29 });
  const tracked = new Set(git(rev ? ["ls-tree", "-r", "--name-only", rev] : ["ls-files"]).split("\n").filter(Boolean));
  const tests = [...tracked].filter((f) => TEST.test(f));
  let read = (f: string): string => (fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f), "utf8") : "");
  if (rev) {
    // all test files of that commit in one call
    const r = spawnSync("git", ["cat-file", "--batch"], { input: tests.map((f) => `${rev}:${f}`).join("\n") + "\n", maxBuffer: 1 << 29 });
    const texts = new Map<string, string>();
    for (let at = 0, i = 0; i < tests.length; i++) {
      const nl = r.stdout.indexOf(10, at), size = Number(r.stdout.subarray(at, nl).toString().split(" ")[2]);
      texts.set(tests[i]!, r.stdout.subarray(nl + 1, nl + 1 + size).toString());
      at = nl + 2 + size;
    }
    read = (f) => texts.get(f) ?? "";
  }
  const gone = missing(tests, tracked, read);
  for (const g of gone) console.log(g);
  console.log(`imports: ${tests.length} test files, ${gone.length} that lead nowhere`);
  process.exit(gone.length ? 1 : 0);
}
