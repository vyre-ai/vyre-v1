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

/** Styles that are a toast pill: named like a toast or snackbar, or a text line on a raised card; absolutely positioned with a bottom offset. */
export function floatingToasts(text: string): { line: number; code: string }[] {
  const found: { line: number; code: string }[] = [];
  const hit = (body: string): boolean => /position:\s*"absolute"/.test(body) && /\bbottom:\s*-?\d/.test(body);
  const entry = /\b(\w*(?:toast|snack)\w*)\s*:\s*\{([^{}]*)\}/gi;
  for (let m = entry.exec(text); m !== null; m = entry.exec(text))
    if (hit(m[2]!)) found.push({ line: text.slice(0, m.index).split("\n").length, code: m[1]! });
  // a plain text line given a raised card and placed at the bottom is the same pill under another name (Files' "Uploaded 2 files")
  const block = /(?:\b(\w+)\s*:\s*)?\{([^{}]*)\}/g;
  for (let m = block.exec(text); m !== null; m = block.exec(text))
    if (
      m[1] !== "hint" && // a standing label over a file ("Sheet 1 of 3") is not a message
      hit(m[2]!) &&
      /fontSize:/.test(m[2]!) &&
      /backgroundColor:\s*"var\(--raised\)"/.test(m[2]!) &&
      !/toast|snack/i.test(m[2]!)
    )
      found.push({ line: text.slice(0, m.index).split("\n").length, code: "text on a raised card" });
  return found;
}

test("the scan catches a bottom toast pill and nothing else", () => {
  const bad = `const s = StyleSheet.create({\n  toast: {\n    position: "absolute",\n    bottom: 36,\n    zIndex: 30,\n  },\n});`;
  const wrap = `x = { toastWrap: { position: "absolute", left: 0, right: 0, bottom: 20, zIndex: 30 } }`;
  const ok = `x = { toastText: { fontSize: 13 }, bar: { position: "absolute", bottom: 0 } }`;
  assert.deepEqual(floatingToasts(bad), [{ line: 2, code: "toast" }]);
  assert.equal(floatingToasts(wrap).length, 1);
  assert.deepEqual(floatingToasts(ok), []);
  const files = `<Text style={{ position: "absolute", left: 16, bottom: 14, fontSize: 12.5, backgroundColor: "var(--raised)" as string }}>`;
  assert.deepEqual(floatingToasts(files), [{ line: 1, code: "text on a raised card" }]);
});

test("no toast pill floats at the bottom of a screen", () => {
  const bad: string[] = [];
  for (const f of [...files(SRC), ...files(UI)])
    for (const h of floatingToasts(fs.readFileSync(f, "utf8")))
      bad.push(`${path.relative(SRC, f)}:${h.line} ${h.code}`);
  assert.deepEqual(bad, [], "use the title-bar notice (notices.pass in shell/noticeslot) or an inline line with Undo");
});
