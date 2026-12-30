// Finds an error written with an empty list of next steps (ticket 729). An object counts as an error when it has a code, a traceId or a retryable flag beside its `next`, or copies an error.
// It reads the text, not the types: an empty list first put in a variable of its own is not seen. The server fills those from the code before they are sent.
/** The line numbers of every `next: []` inside an error written in this source. */
export function emptyNext(source: string): number[] {
  const code = blanked(source);
  const out: number[] = [];
  for (const m of code.matchAll(/\bnext:\s*\[\s*\]/g)) {
    if (!/(^|[{,;\n])\s*((code|traceId|retryable)\s*[:,}\n]|\.\.\.[\w.]*(error|err)\b)/i.test(around(code, m.index))) continue;
    out.push(code.slice(0, m.index).split("\n").length);
  }
  return out;
}

/** The source with its comments and the insides of its strings turned to spaces, so a bracket written in words is not counted. Lines stay where they were. */
function blanked(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, " "));
}

/** The own members of the object literal that holds position `at`: what sits in nested braces is left out. */
function around(source: string, at: number): string {
  let text = "";
  for (let i = at - 1, depth = 0; i >= 0; i--) {
    const c = source[i];
    if (c === "}") depth++;
    else if (c === "{" && depth-- === 0) break;
    else if (depth === 0) text = c + text;
  }
  for (let i = at, depth = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "{") depth++;
    else if (c === "}" && depth-- === 0) break;
    else if (depth === 0) text += c;
  }
  return text;
}
