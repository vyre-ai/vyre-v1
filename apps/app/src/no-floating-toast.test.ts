// Owner rule (24 Oct): no floating toast pills. A change is recorded inline (a quiet line, or the card itself with Undo) and a tiny confirmation shows briefly in the title bar, which is the
// shell notice slot (shell/noticeslot, `notices.pass`). This scans every style in the app and the UI kit for a toast or snackbar style that is absolutely positioned at the bottom.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const UI = path.join(SRC, "..", "..", "..", "ui", "src");

function files(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") files(f, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(f);
  }
  return out;
}

/** Style entries named like a toast or snackbar that are absolutely positioned with a bottom offset. */
export function floatingToasts(text: string): { line: number; code: string }[] {
  const found: { line: number; code: string }[] = [];
  const entry = /\b(\w*(?:toast|snack)\w*)\s*:\s*\{([^{}]*)\}/gi;
  for (let m = entry.exec(text); m !== null; m = entry.exec(text)) {
    const body = m[2]!;
    if (/position:\s*"absolute"/.test(body) && /\bbottom:\s*-?\d/.test(body))
      found.push({ line: text.slice(0, m.index).split("\n").length, code: m[1]! });
  }
  return found;
}

test("the scan catches a bottom toast pill and nothing else", () => {
  const bad = `const s = StyleSheet.create({\n  toast: {\n    position: "absolute",\n    bottom: 36,\n    zIndex: 30,\n  },\n});`;
  const wrap = `x = { toastWrap: { position: "absolute", left: 0, right: 0, bottom: 20, zIndex: 30 } }`;
  const ok = `x = { toastText: { fontSize: 13 }, bar: { position: "absolute", bottom: 0 } }`;
  assert.deepEqual(floatingToasts(bad), [{ line: 2, code: "toast" }]);
  assert.equal(floatingToasts(wrap).length, 1);
  assert.deepEqual(floatingToasts(ok), []);
});

test("no toast pill floats at the bottom of a screen", () => {
  const bad: string[] = [];
  for (const f of [...files(SRC), ...files(UI)])
    for (const h of floatingToasts(fs.readFileSync(f, "utf8")))
      bad.push(`${path.relative(SRC, f)}:${h.line} ${h.code}`);
  assert.deepEqual(bad, [], "use the title-bar notice (notices.pass in shell/noticeslot) or an inline line with Undo");
});
