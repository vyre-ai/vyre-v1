// What a screen reader hears on the 2.0 screens. Read over all of ui/src/v2: a button drawn as picked, open or on show says so in the browser's own words too, a picked line of a menu is one that can
// be picked, a window over the page is marked as one, and every picture button has a name.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("./", import.meta.url));
const FILES = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts") && !/\.test\.|sample|harness\/|test-dom|fakedom|\/tests\//.test(f))
  .map((f): [string, string] => [f, readFileSync(join(ROOT, f), "utf8")]);

/** Every opening tag written in the markup: the text from "<name" to its ">", past what stands in ${...}. */
function tags(name: string): { at: string; tag: string; rest: string }[] {
  const out: { at: string; tag: string; rest: string }[] = [];
  for (const [f, text] of FILES)
    for (const m of text.matchAll(new RegExp(`<${name}(?=[\\s>])`, "g"))) {
      let depth = 0, end = m.index;
      for (; end < text.length; end++) {
        if (text.startsWith("${", end)) depth++, end++;
        else if (depth && text[end] === "{") depth++;
        else if (depth && text[end] === "}") depth--;
        else if (!depth && text[end] === ">") break;
      }
      out.push({ at: `${f}:${text.slice(0, m.index).split("\n").length}`, tag: text.slice(m.index, end), rest: text.slice(end + 1, end + 400) });
    }
  return out;
}
const STATE = /aria-(selected|checked|pressed|current|expanded)=/;
const BUTTONS = tags("button");

test("a button drawn as picked, open or on show says so", () => {
  assert.ok(BUTTONS.length > 300, String(BUTTONS.length));
  // only the class of the button itself: "on", "sel" or "cur" by a condition
  const drawn = BUTTONS.filter((b) => /class="[^"]*?\$\{[^}]*\?\s*["'] ?(on|on2|sel|cur)["']/.test(b.tag));
  // ready to send, not picked: the arrow in a field
  const list = drawn.filter((b) => !STATE.test(b.tag) && !/aria-label="(Send|Use it)"/.test(b.tag));
  assert.ok(drawn.length > 30, String(drawn.length));
  assert.deepEqual(list.map((b) => b.at), []);
});

test("a tab says whether it is on show, a switch and a choice whether they are on", () => {
  const silent = [...BUTTONS, ...tags("div")].filter((b) => /role="tab"/.test(b.tag) ? !/aria-selected=/.test(b.tag) : /role="(switch|radio|menuitemradio|checkbox)"/.test(b.tag) && !/aria-checked=/.test(b.tag));
  assert.deepEqual(silent.map((b) => b.at), []);
});

test("a line of a menu that carries a tick can be heard as picked", () => {
  const ticked = BUTTONS.filter((b) => /role="menuitem"/.test(b.tag) && /^<(span|i)[^>]*>\$\{[^}]*(\?|&&)[^}]*(TICK|check|✓)/.test(b.rest));
  assert.deepEqual(ticked.map((b) => b.at), []);
});

test("a window with the page dimmed behind it is marked as one", () => {
  const dimmed = FILES.flatMap(([f, text]) => text.split("\n").map((line, i) => ({ at: `${f}:${i + 1}`, line })))
    .filter((l) => /class="(scrim|scrim2|sg-trayscrim|cd-sc|sy-scrim)\b/.test(l.line) && /role="dialog"/.test(l.line));
  // every phone sheet is drawn by phone/sheet.ts, so it counts once here
  assert.ok(dimmed.length >= 7, String(dimmed.length));
  assert.deepEqual(dimmed.filter((l) => !/aria-modal="true"/.test(l.line)).map((l) => l.at), []);
  // a phone sheet written by hand would miss the mark and the closing rule
  const byHand = FILES.filter(([f, text]) => !f.endsWith("phone/sheet.ts") && /class="(scrim2|bs open)\b/.test(text));
  assert.deepEqual(byHand.map(([f]) => f), []);
});

test("a button with only a picture has a name", () => {
  const picture = BUTTONS.filter((b) => !/aria-label|title=|aria-hidden="true"/.test(b.tag) && /^\s*\$\{(I|IC|ICON|ic)\b[^}]*\}\s*<\/button>/.test(b.rest));
  assert.deepEqual(picture.map((b) => b.at), []);
});
