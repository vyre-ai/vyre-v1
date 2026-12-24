// Part of sent-declared: makes a sample of what an expression sends, with every detail it can have.
import type * as TS from "typescript";
import { ts, type Follow } from "./sent-follow.ts";

/** Stands for a value the types say nothing about. */
export const OPAQUE = "\u0000opaque";

export const hasOpaque = (v: unknown): boolean => v === OPAQUE || (typeof v === "object" && v !== null && OPAQUE in v);

export function makeValues(program: TS.Program, checker: TS.TypeChecker, { declOf, functionOf, returnsOf, callersOf, isOwn }: Follow) {
  const opaqueType = (t: TS.Type): boolean =>
    (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.TypeParameter)) !== 0 ||
    (checker.getIndexInfoOfType(t, ts.IndexKind.String) !== undefined && t.getProperties().length === 0);

  /** A value with every property the type can have, at every depth. */
  const typeRead = new Map<TS.Type, unknown[]>();
  const ofType = (t: TS.Type, node: TS.Node, seen: TS.Type[] = []): unknown => {
    const known = typeRead.get(t) ?? [];
    if (!(seen.length in known)) {
      known[seen.length] = readType(t, node, seen);
      typeRead.set(t, known);
    }
    return known[seen.length];
  };
  const readType = (t: TS.Type, node: TS.Node, seen: TS.Type[]): unknown => {
    if (t.isUnion()) {
      const parts = t.types.filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)));
      return parts.length === 0 ? undefined : merge(parts.map((x) => ofType(x, node, seen)));
    }
    if (t.flags & ts.TypeFlags.Never) return undefined;
    if (opaqueType(t)) return OPAQUE;
    if (!(t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return 0;
    if (seen.includes(t) || seen.length > 4) return 0;
    if (checker.isArrayType(t) || checker.isTupleType(t)) return checker.getTypeArguments(t as TS.TypeReference).map((x) => ofType(x, node, [...seen, t]));
    if (t.getCallSignatures().length > 0) return undefined;
    const from = t.getSymbol()?.declarations?.[0]?.getSourceFile();
    if (from && (program.isSourceFileDefaultLibrary(from) || from.fileName.includes("/node_modules/")) && !/^(Pick|Omit|Partial|Required|Record|Readonly)$/.test(t.aliasSymbol?.name ?? "")) return OPAQUE;
    const out: Record<string, unknown> = {};
    for (const p of t.getProperties()) {
      const v = ofType(checker.getTypeOfSymbolAtLocation(p, node), node, [...seen, t]);
      if (v !== undefined) out[p.name] = v;
    }
    return out;
  };

  const merge = (vs: unknown[]): unknown => {
    const some = vs.filter((v) => v !== undefined);
    const objs = some.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v));
    if (objs.length === 0) return some.some(Array.isArray) ? some.filter(Array.isArray).flat() : some.includes(OPAQUE) ? OPAQUE : some[0];
    const out: Record<string, unknown> = {};
    for (const o of objs) for (const [k, v] of Object.entries(o)) out[k] = k in out ? merge([out[k], v]) : v;
    if (some.includes(OPAQUE)) out[OPAQUE] = OPAQUE;
    return out;
  };

  /** What is handed over for a parameter, read once. */
  const handedTo = new Map<TS.Node, unknown>();

  /** What an expression sends. The code is followed before its declared type: a wide type hides a detail the code does send. */
  const valueRead = new Map<TS.Expression, unknown>();
  const valueOf = (e: TS.Expression, depth = 0): unknown => {
    if (valueRead.has(e)) return valueRead.get(e);
    if (depth > 12) return OPAQUE;
    // what is asked for again while it is read is a circle
    valueRead.set(e, OPAQUE);
    const v = readValue(e, depth);
    valueRead.set(e, v);
    return v;
  };
  const readValue = (e: TS.Expression, depth: number): unknown => {
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e) || ts.isTypeAssertionExpression(e)) return valueOf(e.expression, depth);
    if (ts.isConditionalExpression(e)) return merge([valueOf(e.whenTrue, depth + 1), valueOf(e.whenFalse, depth + 1)]);
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) return merge([valueOf(e.left, depth + 1), valueOf(e.right, depth + 1)]);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return valueOf(e.right, depth + 1);
    if (ts.isArrayLiteralExpression(e)) return e.elements.map((x) => (ts.isSpreadElement(x) ? OPAQUE : valueOf(x, depth + 1)));
    if (ts.isObjectLiteralExpression(e)) {
      const parts: unknown[] = [];
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) parts.push(valueOf(p.expression, depth + 1));
        else if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
          const name = ts.isComputedPropertyName(p.name) ? undefined : p.name.text;
          if (name === undefined) parts.push(OPAQUE);
          else if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer) && p.initializer.text === "undefined") continue;
          else parts.push({ [name]: ts.isPropertyAssignment(p) ? valueOf(p.initializer, depth + 1) : ofType(checker.getTypeAtLocation(p.name), p) ?? 0 });
        }
      }
      // spreading something that is not an object (a condition that is false) adds nothing
      return merge([{}, ...parts.filter((p) => p === OPAQUE || (typeof p === "object" && p !== null && !Array.isArray(p)))]);
    }
    const typed = ofType(checker.getTypeAtLocation(e), e);
    if (ts.isIdentifier(e)) {
      const d = declOf(e);
      if (d && ts.isParameter(d) && hasOpaque(typed)) {
        // once for each parameter; one that is handed on to itself stays unknown
        if (!handedTo.has(d)) {
          handedTo.set(d, OPAQUE);
          const from = callersOf(d);
          if (from.length > 0) handedTo.set(d, merge(from.map((x) => valueOf(x, 1))));
        }
        return handedTo.get(d);
      }
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.isIdentifier(d.name)) return merge([valueOf(d.initializer, depth + 1), ...laterFields(d)]);
    }
    if (ts.isCallExpression(e)) {
      const f = functionOf(e.expression);
      if (f && isOwn(f)) {
        // a generic one answers with the type of its own caller; its code would mix all callers
        if ((f as TS.FunctionLikeDeclaration).typeParameters?.length && !hasOpaque(typed)) return typed;
        const back = returnsOf(f).map((r) => valueOf(r, depth + 1));
        if (back.length > 0) return typed === OPAQUE || typed === undefined ? merge(back) : merge([typed, ...back.filter((b) => !hasOpaque(b))]);
      }
    }
    return typed;
  };

  /** `const input = {...}; input.projectId = x;` */
  const laterFields = (d: TS.VariableDeclaration): unknown[] => {
    const name = (d.name as TS.Identifier).text;
    const sym = checker.getSymbolAtLocation(d.name);
    const out: unknown[] = [];
    let scope: TS.Node = d;
    while (scope.parent && !ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
    const walk = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const l = n.left;
        const on = ts.isPropertyAccessExpression(l) ? l.expression : ts.isElementAccessExpression(l) ? l.expression : undefined;
        if (on && ts.isIdentifier(on) && on.text === name && checker.getSymbolAtLocation(on) === sym) {
          const key = ts.isPropertyAccessExpression(l) ? l.name.text : ts.isElementAccessExpression(l) && ts.isStringLiteralLike(l.argumentExpression) ? l.argumentExpression.text : undefined;
          out.push(key === undefined ? OPAQUE : { [key]: 0 });
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(scope);
    return out;
  };

  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (typeof v !== "object" || v === null) return v;
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== OPAQUE).map(([k, x]) => [k, strip(x)]));
  };

  /** null, undefined, false: the call is not made, or asks for nothing. */
  const nothing = (t: TS.Type): boolean => (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.BooleanLike)) !== 0;

  /** Each way a value can be, kept apart: `a ? { agentId } : { personId }` is two calls and not one with both. */
  const waysOf = (e: TS.Expression, depth = 0): unknown[] => {
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) return waysOf(e.expression, depth);
    if (ts.isConditionalExpression(e)) return [...waysOf(e.whenTrue, depth), ...waysOf(e.whenFalse, depth)];
    if (ts.isIdentifier(e) && depth < 6) {
      const d = declOf(e);
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.isIdentifier(d.name) && laterFields(d).length === 0 && isOwn(d)) return waysOf(d.initializer, depth + 1);
    }
    if (!ts.isObjectLiteralExpression(e)) {
      const t = checker.getTypeAtLocation(e);
      if (t.isUnion()) return t.types.filter((x) => !nothing(x)).map((x) => ofType(x, e)).filter((v) => v !== undefined);
      if (nothing(t)) return [];
    }
    return [valueOf(e, depth)];
  };

  return { ofType, waysOf, strip };
}
