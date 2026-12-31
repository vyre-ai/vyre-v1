// What a drawing may put on the board: the parts Vyre knows, in Vyre's own colours. Everything else is left out, and nothing a drawing says can load, link, press or run.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_PARTS, readPicture, TOKENS, type Part } from "./picture.ts";

const read = (p: unknown): Part => {
  const r = readPicture(JSON.stringify(p));
  if (typeof r === "string") assert.fail(`refused: ${r}`);
  return r;
};
const styled = (style: Record<string, unknown>): Record<string, string> => Object.fromEntries(read({ t: "div", a: { style } }).style);
const svg = (t: string, a: object): Record<string, string> => Object.fromEntries((read({ t: "svg", k: [{ t, a }] }).kids[0] as Part).attrs);

test("words, boxes and shapes come through as they were drawn", () => {
  const p = read({ t: "div", a: { style: { display: "flex", gap: 8, padding: "12px 16px" } }, k: ["Plan ", 3, null, false, [{ t: "b", k: ["done"] }], { t: "svg", a: { viewBox: "0 0 10 10" }, k: [{ t: "path", a: { d: "M0 0L10 10", stroke: "var(--ink)", strokeWidth: 2 } }] }] });
  assert.deepEqual(p.style, [["display", "flex"], ["gap", "8px"], ["padding", "12px 16px"]]);
  assert.deepEqual(p.kids.slice(0, 2), ["Plan ", "3"]);
  assert.equal((p.kids[2] as Part).tag, "b");
  const s = p.kids[3] as Part;
  assert.deepEqual([s.svg, s.attrs], [true, [["viewBox", "0 0 10 10"]]]);
  assert.deepEqual((s.kids[0] as Part).attrs, [["d", "M0 0L10 10"], ["stroke", "var(--ink)"], ["stroke-width", "2"]]);
});

test("a part Vyre does not know becomes a plain box, and keeps its words", () => {
  for (const t of ["script", "style", "iframe", "a", "form", "input", "button", "img", "link", "meta", "object", "SCRIPT", "__proto__", "constructor", 7]) {
    const p = read({ t, a: { href: "x", src: "x", action: "x" }, k: ["words"] });
    assert.deepEqual([p.tag, p.svg, p.attrs, p.kids], ["div", false, [], ["words"]], String(t));
  }
  for (const t of ["foreignObject", "use", "image", "animate", "set", "script", "a", "style", "filter"])
    assert.equal((read({ t: "svg", k: [{ t, a: { href: "x" } }] }).kids[0] as Part).tag, "g", t);
});

test("nothing that runs, links, loads or names a part is kept", () => {
  const p = read({ t: "div", a: { onclick: "x()", onload: "x()", href: "https://x", src: "https://x", srcdoc: "x", id: "x", class: "x", name: "x", style: "background:url(https://x)", "xlink:href": "x", contenteditable: "true", tabindex: "0" } });
  assert.deepEqual([p.attrs, p.style], [[], []]);
  assert.deepEqual(svg("rect", { href: "x", fill: "url(https://x)", stroke: "url(#x)", filter: "url(#x)", mask: "url(#x)", width: "calc(1px)", x: "1;y" }), {});
});

test("a style keeps only what it is known to be good for, and no way of writing an address passes", () => {
  const bad = ["url(https://x)", "URL(//x)", "image-set('x' 1x)", "\\75rl(x)", "u\\72l(x)", "red;background:url(x)", "var(--x,url(x))", "var(--ink, red)", "attr(title)", "env(x)", "expression(x)", "'x'", "\"x\"", "1px/*", "-webkit-image-set(x)", "element(#x)", "cross-fade(x)", "src(x)", "1px\nurl(x)", "https://x"];
  const names = ["background", "backgroundColor", "color", "border", "width", "padding", "gridTemplateColumns", "display", "fontSize", "transform", "position", "margin"];
  for (const n of names) for (const v of bad) assert.deepEqual(styled({ [n]: v }), {}, `${n}: ${v}`);
  for (const n of ["backgroundImage", "content", "cursor", "listStyleImage", "maskImage", "filter", "fontFamily", "animation", "transition", "--ink", "zoom", "behavior", "all", "__proto__"]) assert.deepEqual(styled({ [n]: "none" }), {}, n);
});

test("colours are Vyre's own, so a drawing is right in light and in dark", () => {
  assert.deepEqual(styled({ color: "var(--ink2)", background: "var(--green)", borderColor: "transparent", border: "1px solid var(--line)" }), { color: "var(--ink2)", "background-color": "var(--green)", "border-color": "transparent", border: "1px solid var(--line)" });
  for (const v of ["red", "#fff", "rgb(1,2,3)", "var(--nobody)", "var(--font)"]) assert.deepEqual(styled({ color: v }), {}, v);
  assert.deepEqual(svg("rect", { fill: "#fff", stroke: "none" }), { stroke: "none" });
  const css = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  for (const t of TOKENS) assert.ok(css.includes(`--${t}:`), `${t} is a colour of Vyre`);
});

test("grids can repeat, but not without end", () => {
  assert.deepEqual(styled({ gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))" }), { "grid-template-columns": "repeat(auto-fit, minmax(120px, 1fr))" });
  assert.deepEqual(styled({ "grid-template-columns": "repeat(3, 1fr) 40px" }), { "grid-template-columns": "repeat(3, 1fr) 40px" });
  for (const v of ["repeat(99999, 1px)", "repeat(2, repeat(2, 1px))", "repeat(3, 1fr"]) assert.deepEqual(styled({ gridTemplateColumns: v }), {}, v);
  assert.deepEqual(styled({ width: "123456789px" }), {});
});

test("what is not a picture, and what is too much of one, is refused with a plain reason", () => {
  for (const text of ["", "{", "null", "3", "\"words\"", "{}", "[]"]) assert.equal(readPicture(text), "bad", text);
  assert.equal(readPicture(JSON.stringify({ t: "div", k: Array.from({ length: MAX_PARTS + 1 }, () => "x") })), "big");
  let deep: unknown = "x";
  for (let i = 0; i < 200; i++) deep = { t: "div", k: [deep] };
  assert.equal(readPicture(JSON.stringify(deep)), "big");
  let lists: unknown = "x";
  for (let i = 0; i < 200; i++) lists = [lists];
  assert.equal(readPicture(JSON.stringify({ t: "div", k: lists })), "big");
});
