// sent-declared: a screen may only send what the action declares. The server drops every other detail without an error (host/src/daemon/declared-input.ts), so a person's choice is lost and nobody is told.
//   node scripts/lint/sent-declared.ts            prints every lost detail, and what it could not read, and exits 1 when a detail is lost
// It reads the code with the type checker: every call that names an action by its name (`rt.call("chat.start", {...})`) and every map of a new screen (`{ cap: "chat.start", input: (i) => ({...}) }`).
// A map without `input` sends what the screen hands it, so the calls that use the map's name are read. What is sent is made into a sample value and given to the server's own rule.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as TS from "typescript";
import { withoutUndeclared } from "../../host/src/daemon/declared-input.ts";
import type { JsonSchema } from "../../packages/contracts/src/types.ts";
import { makeFollow, ROOT, ts, type Cap } from "./sent-follow.ts";
import { hasOpaque, makeValues, OPAQUE } from "./sent-values.ts";

export type Lost = { cap: string; field: string; file: string; line: number };
/** One call that can be several actions: another of them declares the detail, this one does not. Right only when the code never sends it to this one. */
export type Perhaps = Lost & { others: string[] };
export type Unread = { cap: string; what: string; file: string; line: number };

export function readSent(files: string[], caps: ReadonlyMap<string, Cap>, defs: Record<string, JsonSchema>, root = ROOT): { lost: Lost[]; perhaps: Perhaps[]; unread: Unread[]; sites: number } {
  const options: TS.CompilerOptions = {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2024.d.ts", "lib.dom.d.ts"],
    types: [],
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    allowJs: true,
    checkJs: false,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
    resolveJsonModule: true,
    noEmit: true,
  };
  // comments give types only in plain JavaScript; reading them everywhere costs seconds
  const host = ts.createCompilerHost(options);
  host.jsDocParsingMode = ts.JSDocParsingMode.ParseForTypeInfo;
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const own = new Set(files.map((f) => path.resolve(f)));
  const follow = makeFollow(checker, own, caps);
  const { handed, called, mapNames, capsOf, capsOfType, returnsOf, functionOf, declOf, callersOf, calleeName, mapNamesOf, parameterOf, isOwn } = follow;
  const { ofType, waysOf, strip } = makeValues(program, checker, follow);
  const lost = new Map<string, Lost>();
  const perhaps = new Map<string, Perhaps>();
  const unread = new Map<string, Unread>();
  let sites = 0;

  const at = (n: TS.Node): { file: string; line: number } => {
    const s = n.getSourceFile();
    return { file: path.relative(root, s.fileName), line: s.getLineAndCharacterOfPosition(n.getStart()).line + 1 };
  };

  const lostIn = (cap: string, sent: unknown): string[] => {
    const input = caps.get(cap)?.input;
    let gone: string[] = [];
    if (typeof sent === "object" && sent !== null && input) withoutUndeclared(strip(sent), input, defs, (fields) => (gone = fields));
    return gone;
  };

  const judge = (names: string[], ways: unknown[], node: TS.Node, why = ""): void => {
    sites++;
    const where = at(node);
    if (ways.some((w) => hasOpaque(w) || (w !== undefined && typeof w !== "object"))) unread.set(`${names[0]} ${where.file}:${where.line}`, { cap: names.join(" | "), what: why || "what is sent can not be read from the types", ...where });
    for (const w of ways) {
      const by = names.map((cap) => ({ cap, gone: lostIn(cap, w) }));
      for (const { cap, gone } of by)
        for (const field of gone) {
          const others = by.filter((x) => !x.gone.includes(field)).map((x) => x.cap);
          const key = `${cap} ${field} ${where.file}:${where.line}`;
          if (others.length === 0) lost.set(key, { cap, field, ...where });
          // a way that fits one of the actions whole is that action's own
          else if (!by.some((x) => x.gone.length === 0) || ways.length === 1) perhaps.set(key, { cap, field, others, ...where });
        }
    }
  };

  const maps: { name: string | undefined; caps: string[]; node: TS.Node }[] = [];

  /** `act("runs.stop", run)`: a function of ours that takes a thing and makes the input itself. Its own call is read instead. */
  const ownWrapper = (c: TS.CallExpression, i: number): boolean => {
    const f = functionOf(c.expression);
    const p = f?.parameters[i];
    if (!f || !p || !isOwn(f) || !ts.isIdentifier(p.name)) return false;
    if (hasOpaque(ofType(checker.getTypeAtLocation(p), p))) return false;
    let handsOn = false;
    const walk = (n: TS.Node): void => {
      if (ts.isCallExpression(n) && n.arguments.some((a) => ts.isIdentifier(a) && declOf(a) === p)) handsOn = true;
      ts.forEachChild(n, walk);
    };
    const body = (f as TS.FunctionLikeDeclaration).body;
    if (body) walk(body);
    return !handsOn;
  };

  /** Names of the functions that were seen to ask for an action, and the calls whose action could not be worked out. */
  const asks = new Set<string>(["call"]);
  const nameless: TS.CallExpression[] = [];
  /** `(cap, input) => call(cap, input)`: its callers are read instead. */
  const handsOnBoth = (a: TS.Expression, b: TS.Expression): boolean => parameterOf(a) !== undefined && parameterOf(b) !== undefined;
  const visit = (n: TS.Node): void => {
    if (ts.isCallExpression(n)) {
      n.arguments.forEach((a, i) => {
        const next = n.arguments[i + 1];
        // a name of a map is not an action, also when both are called the same (`ctx.data.act("mail.send", ...)`); an op of the Chrome helper is answered by the helper, not by the action of that name
        // nothing is sent with a function
        if (!next || ts.isArrowFunction(next) || ts.isFunctionExpression(next) || calleeName(n) === "op" || (calleeName(n) !== "call" && mapNamesOf(a).some((x) => mapNames.has(x)) && n.getSourceFile().fileName.includes("/ui/src/v2/"))) return;
        // a name is followed through the code only for a function that asks for actions elsewhere
        const names = i === 0 && asks.has(calleeName(n)) ? capsOf(a) : ts.isStringLiteralLike(a) || ts.isConditionalExpression(a) ? capsOf(a) : (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a)) && (asks.has(calleeName(n)) || parameterOf(a)) ? capsOfType(a) : [];
        const from = names.length === 0 && i === 0 && asks.has(calleeName(n)) ? parameterOf(a) : undefined;
        if (from) {
          // `(cap, input) => call(cap, { ...input, key })`: each caller's own pair is read where it is called; here only what the helper itself adds, for every name it is handed
          const adds = ts.isObjectLiteralExpression(next) ? Object.fromEntries(next.properties.flatMap((p) => ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [[p.name.text, 0]] : []))) : {};
          const all = [...new Set(callersOf(from).flatMap((x) => capsOf(x)))];
          if (Object.keys(adds).length > 0) for (const name of all) judge([name], [adds], next);
          if (all.length > 0 || Object.keys(adds).length === 0) return;
        }
        if (names.length === 0 && i === 0 && !handsOnBoth(a, next)) nameless.push(n);
        if (names.length > 0 && ownWrapper(n, i + 1)) return;
        if (names.length === 0) return;
        if (!ts.isStringLiteralLike(next)) return judge(names, waysOf(next), next);
        // a helper that makes a map: (action, name of the answer, input)
        const f = n.arguments[i + 2] ? functionOf(n.arguments[i + 2]!) : undefined;
        if (f) judge(names, returnsOf(f).flatMap((x) => waysOf(x)), n);
      });
    }
    if (ts.isObjectLiteralExpression(n)) {
      const prop = (k: string): TS.ObjectLiteralElementLike | undefined => n.properties.find((p) => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === k);
      const cap = prop("cap");
      if (cap && ts.isPropertyAssignment(cap)) {
        const names = capsOf(cap.initializer);
        const input = prop("input") ?? prop("args") ?? prop("body");
        if (names.length > 0) {
          if (!input) {
            const named = ts.isPropertyAssignment(n.parent) && (ts.isStringLiteral(n.parent.name) || ts.isIdentifier(n.parent.name)) ? n.parent.name.text : undefined;
            maps.push({ name: named, caps: names, node: n });
          } else {
            const e = ts.isPropertyAssignment(input) ? input.initializer : ts.isShorthandPropertyAssignment(input) ? input.name : undefined;
            const f = ts.isMethodDeclaration(input) ? input : e ? functionOf(e) : undefined;
            judge(names, f ? returnsOf(f).flatMap((x) => waysOf(x)) : e ? waysOf(e) : [OPAQUE], input);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  const index = (n: TS.Node): void => {
    if (ts.isCallExpression(n)) {
      const first = n.arguments[0];
      if (first && n.arguments[1]) for (const x of mapNamesOf(first)) handed.set(x, [...(handed.get(x) ?? []), n.arguments[1]]);
      const name = calleeName(n);
      if (first && ts.isStringLiteralLike(first) && n.arguments[1] && caps.has(first.text)) asks.add(name);
      if (name) (called.get(name) ?? called.set(name, []).get(name)!).push(n);
    }
    if (ts.isPropertyAssignment(n) && (ts.isStringLiteral(n.name) || ts.isIdentifier(n.name)) && ts.isObjectLiteralExpression(n.initializer) && n.initializer.properties.some((p) => p.name && ts.isIdentifier(p.name) && p.name.text === "cap")) mapNames.add(n.name.text);
    ts.forEachChild(n, index);
  };
  const read = program.getSourceFiles().filter((f) => own.has(path.resolve(f.fileName)));
  read.forEach(index);
  read.forEach(visit);
  for (const m of maps) {
    const from = m.name ? (handed.get(m.name) ?? []) : [];
    if (from.length === 0) judge(m.caps, [OPAQUE], m.node, "no input and no call that uses its name was found");
    for (const e of from) judge(m.caps, waysOf(e), e);
  }
  for (const c of nameless) {
    const [a, b] = [c.arguments[0]!, c.arguments[1]!];
    if (!asks.has(calleeName(c)) || ts.isStringLiteralLike(a) || !(checker.getTypeAtLocation(a).flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Any | ts.TypeFlags.Union))) continue;
    if (ts.isArrowFunction(b) || ts.isFunctionExpression(b)) continue;
    // the same function can also take an id or the name of a screen: only what is written like an action counts (`x.cap`, `mail.${y}`), and everything given to `call`
    const t = checker.getTypeAtLocation(a);
    if (t.isStringLiteral() && !caps.has(t.value)) continue;
    if (calleeName(c) !== "call" && !/cap\b/i.test(a.getText()) && !(ts.isTemplateExpression(a) && /^[a-z_.]+\.$/.test(a.head.text))) continue;
    const where = at(c);
    unread.set(`? ${where.file}:${where.line}`, { cap: "?", what: `which action it asks for is not known: ${a.getText().slice(0, 60)}`, ...where });
  }
  const order = (a: { file: string; line: number }, b: { file: string; line: number }): number => a.file.localeCompare(b.file) || a.line - b.line;
  return { lost: [...lost.values()].sort(order), perhaps: [...perhaps.values()].sort(order), unread: [...unread.values()].sort(order), sites };
}

/** Every file that runs in front of a person: the app, the shared screens, the Chrome and desktop apps. */
export function screenFiles(root = ROOT): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "tests" || e.name === "dist" || e.name === "harness" || e.name === "testing") continue;
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs)$/.test(e.name) && !/\.test\.|\.d\.ts$|^test-|(^|[-.])(sample|fake|fixture)s?[-.]/.test(e.name)) out.push(path.join(root, p));
    }
  };
  for (const d of ["ui/src", "apps/app/src", "apps/chrome/src", "apps/desktop/src"]) walk(d);
  return out;
}

export function registryCaps(root = ROOT): { caps: Map<string, Cap>; defs: Record<string, JsonSchema> } {
  const r = JSON.parse(fs.readFileSync(path.join(root, "generated/registry.json"), "utf8")) as { capabilities: Cap[] | Record<string, Cap>; $defs: Record<string, JsonSchema> };
  return { caps: new Map(Object.values(r.capabilities).map((c) => [c.name, c])), defs: r.$defs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { caps, defs } = registryCaps();
  const r = readSent(screenFiles(), caps, defs);
  for (const l of r.lost) console.log(`LOST    ${l.cap}  ${l.field}  ${l.file}:${l.line}`);
  for (const p of r.perhaps) console.log(`PERHAPS ${p.cap}  ${p.field}  ${p.file}:${p.line}  (declared by ${p.others.join(", ")})`);
  for (const u of r.unread) console.log(`UNREAD  ${u.cap}  ${u.file}:${u.line}  ${u.what}`);
  console.log(`${r.sites} places read, ${r.lost.length} lost details, ${r.perhaps.length} to look at, ${r.unread.length} not readable`);
  process.exitCode = r.lost.length > 0 ? 1 : 0;
}
