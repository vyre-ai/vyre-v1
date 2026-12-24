// Part of sent-declared: follows the code from where a value is used to where it is made. Which actions a name can be, what a function answers, and who calls it.
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type * as TS from "typescript";
import type { JsonSchema } from "../../packages/contracts/src/types.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// the compiler is where the generator's packages are; the repo's own node_modules has none
export const ts = createRequire(path.join(ROOT, "tools/gen/package.json"))("typescript") as typeof TS;

export type Cap = { name: string; input?: JsonSchema };
export type Follow = ReturnType<typeof makeFollow>;

export function makeFollow(checker: TS.TypeChecker, own: ReadonlySet<string>, caps: ReadonlyMap<string, Cap>) {
  /** What is handed over under a map's name, every call by the name of what it calls, and the names the maps have. */
  const handed = new Map<string, TS.Expression[]>();
  const called = new Map<string, TS.CallExpression[]>();
  const mapNames = new Set<string>();

  /** The action names an expression can be. */
  const nameRead = new Map<TS.Expression, string[]>();
  const capsOf = (e: TS.Expression, depth = 0): string[] => {
    const known = nameRead.get(e);
    if (known) return known;
    // what is asked for again while it is read is a circle
    nameRead.set(e, []);
    const names = readName(e, depth);
    nameRead.set(e, names);
    return names;
  };
  const readName = (e: TS.Expression, depth: number): string[] => {
    if (ts.isStringLiteralLike(e)) return caps.has(e.text.replace(/@\d+$/, "")) ? [e.text.replace(/@\d+$/, "")] : [];
    if (ts.isConditionalExpression(e)) return [...capsOf(e.whenTrue, depth), ...capsOf(e.whenFalse, depth)];
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)) return capsOf(e.expression, depth);
    if (depth > 6) return [];
    const byType = capsOfType(e);
    return byType.length > 0 ? byType : [...new Set(sourcesOf(e, depth).flatMap((x) => capsOf(x, depth + 1)))];
  };
  const capsOfType = (e: TS.Expression): string[] => {
    const t = checker.getTypeAtLocation(e);
    const all = t.isUnion() ? t.types : [t];
    if (all.length > 40 || !all.every((x) => x.isStringLiteral())) return [];
    const names = all.map((x) => (x as TS.StringLiteralType).value);
    return names.every((n) => caps.has(n)) ? names : [];
  };

  /** Where the code takes a value from, when its type is only `string`: `addCalls(scope).code`, a variable, or what callers hand over. */
  const sourcesOf = (e: TS.Expression, depth: number): TS.Expression[] => {
    if (depth > 6) return [];
    if (ts.isCallExpression(e)) {
      const f = functionOf(e.expression);
      return f && isOwn(f) ? returnsOf(f) : [];
    }
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const key = ts.isPropertyAccessExpression(e) ? e.name.text : ts.isStringLiteralLike(e.argumentExpression) ? e.argumentExpression.text : undefined;
      return objectsOf(e.expression, depth + 1).flatMap((o) => o.properties.flatMap((p) => (ts.isPropertyAssignment(p) && (key === undefined || ((ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === key)) ? [p.initializer] : [])));
    }
    if (!ts.isIdentifier(e)) return [];
    const d = declOf(e);
    if (d && ts.isVariableDeclaration(d) && d.initializer) return [d.initializer];
    return [];
  };
  const objectsOf = (e: TS.Expression, depth: number): TS.ObjectLiteralExpression[] => {
    if (ts.isObjectLiteralExpression(e)) return [e];
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) return objectsOf(e.expression, depth);
    if (ts.isConditionalExpression(e)) return [...objectsOf(e.whenTrue, depth), ...objectsOf(e.whenFalse, depth)];
    return sourcesOf(e, depth).flatMap((x) => objectsOf(x, depth + 1));
  };

  const returnsOf = (f: TS.SignatureDeclaration): TS.Expression[] => {
    const body = (f as TS.FunctionLikeDeclaration).body;
    if (!body) return [];
    if (!ts.isBlock(body)) return [body];
    const out: TS.Expression[] = [];
    const walk = (n: TS.Node): void => {
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, walk);
    };
    ts.forEachChild(body, walk);
    return out;
  };

  const declOf = (e: TS.Node): TS.Declaration | undefined => {
    let s = checker.getSymbolAtLocation(e);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    return s?.valueDeclaration ?? s?.declarations?.[0];
  };

  const functionOf = (e: TS.Node): TS.SignatureDeclaration | undefined => {
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
    const d = declOf(e);
    if (!d) return undefined;
    if (ts.isFunctionLike(d)) return d;
    if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer) return ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer) ? d.initializer : undefined;
    return undefined;
  };

  /** What is handed over for a parameter whose type says nothing: by everybody who calls the function by its name, or who uses the name of the map it belongs to. */
  const callersRead = new Map<TS.ParameterDeclaration, TS.Expression[]>();
  const callersOf = (d: TS.ParameterDeclaration): TS.Expression[] => {
    const known = callersRead.get(d) ?? readCallers(d);
    callersRead.set(d, known);
    return known;
  };
  const readCallers = (d: TS.ParameterDeclaration): TS.Expression[] => {
    if (!ts.isIdentifier(d.name)) return [];
    const f = d.parent;
    const i = f.parameters.indexOf(d);
    const holder = f.parent;
    if (ts.isPropertyAssignment(holder) && ts.isIdentifier(holder.name) && holder.name.text === "input" && ts.isPropertyAssignment(holder.parent.parent)) {
      const named = holder.parent.parent.name;
      return i === 0 && (ts.isStringLiteral(named) || ts.isIdentifier(named)) ? (handed.get(named.text) ?? []) : [];
    }
    const known = ts.isFunctionDeclaration(f) || ts.isMethodDeclaration(f) ? f.name : ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) ? holder.name : undefined;
    if (!known || !ts.isIdentifier(known)) return [];
    const out: TS.Expression[] = [];
    for (const c of called.get(known.text) ?? []) {
      const given = c.arguments[i];
      if (!given || !sameFunction(c, f)) continue;
      out.push(given);
      // a helper used everywhere (`obj(x)`) says nothing about one use of it
      if (out.length > 25) return [];
    }
    return out;
  };
  const sameFunction = (c: TS.CallExpression, f: TS.SignatureDeclaration): boolean => {
    const d = declOf(ts.isPropertyAccessExpression(c.expression) ? c.expression.name : c.expression);
    if (!d) return false;
    if (d === f || d === f.parent) return true;
    // called through an interface: the one the object that holds the function is written for
    const holder = ts.isMethodDeclaration(f) ? f : ts.isPropertyAssignment(f.parent) ? f.parent : undefined;
    if (!holder || !ts.isObjectLiteralExpression(holder.parent) || !ts.isIdentifier(holder.name)) return false;
    return checker.getContextualType(holder.parent)?.getProperty(holder.name.text)?.declarations?.includes(d) ?? false;
  };

  const calleeName = (c: TS.CallExpression): string => (ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : ts.isIdentifier(c.expression) ? c.expression.text : "");

  /** `act(text ? "text.send" : "mail.send", ...)` in a new screen: names of maps, also when an action is called the same. */
  const mapNamesOf = (e: TS.Expression): string[] => (ts.isStringLiteralLike(e) ? [e.text] : ts.isConditionalExpression(e) ? [...mapNamesOf(e.whenTrue), ...mapNamesOf(e.whenFalse)] : ts.isParenthesizedExpression(e) ? mapNamesOf(e.expression) : []);
  const parameterOf = (e: TS.Expression): TS.ParameterDeclaration | undefined => {
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    const d = ts.isIdentifier(e) ? declOf(e) : undefined;
    return d && ts.isParameter(d) ? d : undefined;
  };

  const isOwn = (n: TS.Node): boolean => own.has(path.resolve(n.getSourceFile().fileName));
  return { handed, called, mapNames, capsOf, capsOfType, returnsOf, declOf, functionOf, callersOf, calleeName, mapNamesOf, parameterOf, isOwn };
}
