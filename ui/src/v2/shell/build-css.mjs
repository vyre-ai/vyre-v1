// Builds shell.css from the prototype's host stylesheets (kept in the order next-b/build.py reads them).
// It keeps only the rules whose classes the shell's own source uses, and scopes every one under .v2-shell.
// Run on the box:  node ui/src/v2/shell/build-css.mjs /root/proto
// RETIRED: shell.css is now the file to edit by hand. It holds many later repairs that this script's inputs do not have, so a rebuild removes them. The script stops unless you give --overwrite.
import fs from "node:fs";
import path from "node:path";

if (!process.argv.includes("--overwrite")) {
  process.stderr.write("Not run: shell.css is edited by hand now, and a rebuild would remove the repairs in it. Edit ui/src/v2/shell/shell.css.\n");
  process.exit(1);
}
const proto = process.argv[2] ?? "/root/proto";
const here = path.dirname(new URL(import.meta.url).pathname);
const FILES = [
  "next-shared/glass.css",
  "next-b/b-style.css",
  "next-b/bz-r4.css",
  "next-b/bz-r5.css",
  "next-b/bz-shell.css",
  "next-b/bz-stage.css",
  "next-b/bz-t7.css",
  "next-b/bz-u-notch.css",
  "next-work/work.scoped.css", // next-work/work.css run through its own scopecss.py (python3 scope-work.py), as next-work/build.py does
];
const OWN = /^(sg$|sg-|x7-|vn-|fl-|app$|ib$|sp$|i$|stack$|mb$|vf|vg|send$|dim$|pal$|pal-|scrim$|pi$|vwk$|wkhost$)/;
const GUARD = ":not(:where(.v2-sf *))";

/* every word the shell's own source uses is a class it may style */
const used = new Set();
for (const f of fs.readdirSync(here)) {
  if (!/\.(ts|html)$/.test(f) || /\.test\.ts$/.test(f)) continue;
  for (const w of fs.readFileSync(path.join(here, f), "utf8").match(/[A-Za-z_][\w-]*/g) ?? []) used.add(w);
}
const extra = path.join(here, "classes.txt");
if (fs.existsSync(extra)) for (const w of fs.readFileSync(extra, "utf8").split(/\s+/)) if (w) used.add(w);

function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, "");
}
/* split a block of css into top-level items: {sel, body} or {at, head, body} */
function items(css) {
  const out = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && css[j] !== "{" && css[j] !== ";") j++;
    if (css[j] === ";") {
      out.push({ stmt: css.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    const head = css.slice(i, j).trim();
    let depth = 1;
    let k = j + 1;
    let q = "";
    while (k < n && depth > 0) {
      const c = css[k];
      if (q) {
        if (c === q && css[k - 1] !== "\\") q = "";
      } else if (c === '"' || c === "'") q = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      k++;
    }
    out.push({ head, body: css.slice(j + 1, k - 1) });
    i = k;
  }
  return out;
}
function splitTop(s) {
  const out = [];
  let d = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(" || c === "[") d++;
    else if (c === ")" || c === "]") d--;
    if (c === "," && d === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
const PSEUDO_EL = /(::[\w-]+(\([^)]*\))?|:(before|after|first-line|first-letter))\s*$/;
function scope(part, first) {
  let s = part;
  if (s === ":root" || s === "html" || s === "body") return ".v2-shell";
  s = s.replace(/^(:root|html|body)\s*(?=\[)/, "").replace(/^(:root|html|body)\s+/, "");
  if (/^\.app(?![\w-])/.test(s)) s = s.replace(/^\.app/, "");
  else if (/^\[data-theme/.test(s)) return null; // handled below
  const m = PSEUDO_EL.exec(s);
  const g = m ? s.slice(0, m.index) + GUARD + s.slice(m.index) : s + GUARD;
  return ".v2-shell " + g;
}
function keepPart(part, base) {
  const ids = /#[\w-]/.test(part.replace(/\[[^\]]*\]/g, ""));
  if (ids) return false;
  const clean = part.replace(/\[[^\]]*\]/g, "").replace(/:not\([^)]*\)|:is\([^)]*\)|:where\([^)]*\)|:has\([^)]*\)/g, (x) => x);
  const cls = [...clean.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((x) => x[1]);
  if (cls.length === 0) return base; // element-only rules come from the base file only
  if (!cls.every((c) => used.has(c))) return false;
  return cls.some((c) => OWN.test(c));
}
function themeVars(part) {
  const m = /^(?:html|:root|body)?\s*\[data-theme=(light|dark)\]\s*(.*)$/.exec(part);
  return m;
}
function render(list, base, kept) {
  let out = "";
  for (const it of list) {
    if (it.stmt) continue;
    const h = it.head;
    if (h.startsWith("@keyframes") || h.startsWith("@-webkit-keyframes")) {
      kept.frames.push({ name: h.split(/\s+/)[1], text: `${h}{${it.body}}\n` });
      continue;
    }
    if (h.startsWith("@font-face") || h.startsWith("@import") || h.startsWith("@charset")) continue;
    if (h.startsWith("@media") || h.startsWith("@supports") || h.startsWith("@container")) {
      const inner = render(items(it.body), base, kept);
      if (inner) out += `${h}{${inner}}\n`;
      continue;
    }
    if (h.startsWith("@")) continue;
    const parts = [];
    for (const p0 of splitTop(h)) {
      const p = p0.replace(/#field\b/g, ".x7-field").replace(/#x7to\b/g, ".x7-to2");
      const tm = themeVars(p);
      if (tm) {
        const rest = tm[2];
        if (!rest) {
          parts.push(`.v2-shell[data-theme=${tm[1]}]`);
          continue;
        }
        const probe = rest;
        if (!keepPart(probe, base)) continue;
        const sc = scope(probe, false);
        if (sc) parts.push(sc.replace(".v2-shell ", `.v2-shell[data-theme=${tm[1]}] `));
        continue;
      }
      if (p === ":root" || p === "html" || p === "body" || p === ".app") {
        if (base) parts.push(".v2-shell");
        continue;
      }
      if (!keepPart(p, base)) continue;
      const sc = scope(p, false);
      if (sc) parts.push(sc);
    }
    if (!parts.length) continue;
    out += `${parts.join(",")}{${it.body.trim()}}\n`;
  }
  return out;
}

const kept = { frames: [] };
let css = "";
for (const f of FILES) {
  const p = path.join(proto, f);
  if (!fs.existsSync(p)) continue;
  const base = f.endsWith("b-style.css");
  css += `/* ${f} */\n` + render(items(stripComments(fs.readFileSync(p, "utf8"))), base, kept);
}
const seen = new Set();
let frames = "";
for (const fr of kept.frames) {
  if (seen.has(fr.name) || !css.includes(fr.name)) continue;
  seen.add(fr.name);
  frames += fr.text;
}
/* The shared tokens (ui/src/v2/tokens.css) own every colour and the theme blocks, so the prototype's own variable blocks are dropped, a window's edge uses
   --edge, and a black or white wash becomes a named-colour mix. A line that still holds a raw colour or an !important is the prototype's own and carries a waiver. */
const WASH = /rgba?\(\s*(0|255)\s*,\s*\1\s*,\s*\1\s*,\s*([\d.]+)\s*\)/g;
const wash = (_m, c, a) => `color-mix(in srgb, ${c === "0" ? "black" : "white"} ${Math.round(Number(a) * 1000) / 10}%, transparent)`;
const RAW = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
function tidy(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = /^(\.v2-shell(?:\[data-theme=\w+\])?)\{(--[^}]*)\}$/.exec(line);
    if (m) continue; // a theme block of custom properties: tokens.css has them
    let l = line.replace(/var\(--x7-edge2\)/g, "var(--edge2)").replace(/var\(--x7-edge\)/g, "var(--edge)").replace(WASH, wash);
    const why = [];
    if (RAW.test(l)) why.push("a colour of the prototype's own mark or art, not a theme colour");
    if (l.includes("!important")) why.push("a prototype rule that must beat an earlier host rule, kept as ported");
    if (why.length && l.trim() && !l.startsWith("/*")) l += ` /* standard-ok: ${why.join("; ")} */`;
    out.push(l);
  }
  return out.join("\n");
}
css = tidy(css);
const header = fs.readFileSync(path.join(here, "header.css"), "utf8");
const footerPath = path.join(here, "footer.css");
const footer = fs.existsSync(footerPath) ? fs.readFileSync(footerPath, "utf8") : "";
/* Home as approved (next-b r127 onward), kept in its own file */
const homeCss = fs.readFileSync(path.join(here, "home.css"), "utf8");
/* the accent is the shared tokens' alone (tokens.css): the prototype sheets' own copies are dropped, so a rebuild cannot bring an old colour back */
const inked = css.replace(/--work:\s*#[0-9A-Fa-f]{3,8}/g, "--work:var(--act)").replace(/--(?:live|act|act-ink|link):\s*#[0-9A-Fa-f]{3,8};[ \t]*/g, "");
fs.writeFileSync(path.join(here, "shell.css"), `${header}\n${inked}\n/* keyframes */\n${tidy(frames)}\n${footer}${homeCss}`);
process.stdout.write(`shell.css ${Math.round((header.length + css.length + frames.length) / 1024)} KB\n`);
