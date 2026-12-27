// Faces: a picture of every face at every size, light and dark, and the behaviour of the three pieces (face, stack, working dot).
// The pictures go to $FACES_SHOTS (default: the system temp folder, v2-faces/) so they can be looked at; the checks read the real DOM in headless Chromium.
import test from "node:test";
import { face as runFace } from "../run/views.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { CAST } from "./shapes.ts";

const here = dirname(fileURLToPath(import.meta.url));
const SIZES = [16, 20, 24, 28, 32, 44];
const IDS = [...Object.keys(CAST), "alex", "nova", "kit", "zed", "june", "tidewater"];
const STATES = ["idle", "resting", "working", "needs", "done", "error", "thinking"];

function chromePath(fallback: string): string {
  if (process.env["CHROME_BIN"]) return process.env["CHROME_BIN"];
  const root = process.env["PLAYWRIGHT_BROWSERS_PATH"] || join(homedir(), ".cache", "ms-playwright");
  try {
    for (const d of readdirSync(root).filter((x) => x.startsWith("chromium_headless_shell"))) {
      const exe = join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (existsSync(exe)) return exe;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

async function pageHtml(): Promise<string> {
  const out = await build({
    stdin: { contents: `import * as F from "./index.ts"; Object.assign(window, { Faces: F });`, resolveDir: here, loader: "ts", sourcefile: "entry.ts" },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
  });
  const tokensAt = [join(here, "..", "tokens.css"), join(here, "..", "work", "tests", "tokens.css")].find((p) => existsSync(p));
  const tokens = tokensAt ? readFileSync(tokensAt, "utf8") : "";
  const css = readFileSync(join(here, "faces.css"), "utf8");
  const js = out.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}body{font:13px -apple-system,system-ui,sans-serif}${tokens}${css}
.sheet{padding:16px;background:var(--main);color:var(--ink)}.row{display:flex;align-items:center;gap:14px;margin:6px 0}.row b{width:84px;font-weight:500;color:var(--ink2)}</style></head><body><div class="v2" id="root"></div><script>${js}</script></body></html>`;
}

let browser: Browser;
let page: Page;
const shots = process.env["FACES_SHOTS"] || join(tmpdir(), "v2-faces");

test.before(async () => {
  mkdirSync(shots, { recursive: true });
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: chromePath(chromium.executablePath()), args: ["--no-sandbox"] });
  page = await (await browser.newContext({ viewport: { width: 760, height: 900 }, deviceScaleFactor: 2 })).newPage();
  await page.setContent(await pageHtml());
});
test.after(async () => {
  await browser?.close();
});

type Win = { Faces: typeof import("./index.ts") };

test("every face at every size, light and dark: drawn at its size, named, and in a picture", async () => {
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(
      ({ theme, ids, sizes, states }) => {
        const F = (window as unknown as Win).Faces;
        document.documentElement.dataset["theme"] = theme;
        const root = document.getElementById("root")!;
        root.className = "v2 sheet";
        root.dataset["theme"] = theme;
        root.replaceChildren();
        const row = (label: string): HTMLElement => {
          const r = document.createElement("div");
          r.className = "row";
          const b = document.createElement("b");
          b.textContent = label;
          r.appendChild(b);
          root.appendChild(r);
          return r;
        };
        for (const id of ids) {
          const r = row(id);
          for (const s of sizes) {
            const h = document.createElement("span");
            h.dataset["case"] = `${id}@${s}`;
            F.face(h, id, s);
            r.appendChild(h);
          }
        }
        for (const s of [44, 28, 20, 16]) {
          const r = row(`sage ${s}`);
          for (const st of states) {
            const h = document.createElement("span");
            h.dataset["case"] = `sage@${s}:${st}`;
            F.face(h, "sage", s, { state: st });
            r.appendChild(h);
          }
        }
      },
      { theme, ids: IDS, sizes: SIZES, states: STATES },
    );
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      document.querySelectorAll<HTMLElement>("[data-case]").forEach((h) => {
        const want = Number(h.dataset["case"]!.split("@")[1]!.split(":")[0]);
        const r = h.getBoundingClientRect();
        if (Math.abs(r.width - want) > 0.5 || Math.abs(r.height - want) > 0.5) out.push(`${h.dataset["case"]} is ${r.width}x${r.height}`);
        if (!h.getAttribute("aria-label")) out.push(`${h.dataset["case"]} has no name`);
        if (h.getAttribute("role") !== "img") out.push(`${h.dataset["case"]} is not an image for a screen reader`);
        if (!h.querySelector("svg")) out.push(`${h.dataset["case"]} has no drawing`);
      });
      return out;
    });
    assert.deepEqual(bad, []);
    const png = await page.screenshot({ path: join(shots, `faces-${theme}.png`), fullPage: true });
    assert.ok(png.length > 5000, "the picture is not empty");
  }
});

test("the cast is told apart at 44 px, an unknown id always draws the same face, and the name reads in full", async () => {
  const r = await page.evaluate((cast) => {
    const F = (window as unknown as Win).Faces;
    const html = (id: string): string => {
      const h = document.createElement("span");
      F.face(h, id, 44);
      return h.innerHTML;
    };
    const all = cast.map(html);
    const h = document.createElement("span");
    F.face(h, "sage", 28, { name: "Sage Lin", state: "working" });
    const once = html("nova");
    F.face(h, "otto", 28);
    return { distinct: new Set(all).size, same: once === html("nova"), label: h.getAttribute("aria-label"), working: (() => { const w = document.createElement("span"); F.face(w, "sage", 28, { name: "Sage", state: "working" }); return [w.getAttribute("aria-label"), !!w.querySelector(".vf-sp")]; })(), small: (() => { const w = document.createElement("span"); F.face(w, "sage", 16, { state: "working" }); return [!!w.querySelector(".vf-sp"), !!w.querySelector("circle[fill='var(--vf-line)']")]; })(), n: all.length };
  }, Object.keys(CAST));
  assert.equal(r.distinct, r.n, "every cast face looks different");
  assert.ok(r.same, "the same id gives the same face");
  assert.equal(r.label, "Otto", "drawing again replaces the face and its name");
  assert.deepEqual(r.working, ["Sage, working", true], "a working face says so and shows the ring");
  assert.deepEqual(r.small, [false, true], "under 19 px the ring is replaced by the dot");
});

test("a stack shows up to three faces and +N for the rest, and says who is in it", async () => {
  const r = await page.evaluate(() => {
    const F = (window as unknown as Win).Faces;
    const make = (ids: string[], names?: string[]): { faces: number; more: string | null; label: string | null } => {
      const el = document.createElement("span");
      document.body.appendChild(el);
      F.faceStack(el, ids, 24, names ? { names } : {});
      return { faces: el.querySelectorAll(".v2-faces").length, more: el.querySelector(".vf-more")?.textContent ?? null, label: el.getAttribute("aria-label") };
    };
    return { one: make(["sage"]), two: make(["sage", "otto"]), three: make(["sage", "otto", "mira"]), five: make(["sage", "otto", "mira", "rook", "h1"], ["Sage", "Otto", "Mira", "Rook", "Hana"]) };
  });
  assert.deepEqual(r.one, { faces: 1, more: null, label: "Sage" });
  assert.deepEqual(r.two, { faces: 2, more: null, label: "Sage and Otto" });
  assert.deepEqual(r.three, { faces: 3, more: null, label: "Sage, Otto and Mira" });
  assert.deepEqual(r.five, { faces: 3, more: "+2", label: "Sage, Otto, Mira and 2 more" });
});

test("the working dot is named, takes the agent's colour, and a picture of the stack and the dot", async () => {
  await page.evaluate(() => {
    const F = (window as unknown as Win).Faces;
    const root = document.getElementById("root")!;
    root.replaceChildren();
    root.className = "v2 sheet";
    const row = document.createElement("div");
    row.className = "row";
    const st = document.createElement("span");
    F.faceStack(st, ["sage", "otto", "mira", "rook", "h1"], 28);
    const dot = document.createElement("span");
    F.workingDot(dot, "sage");
    dot.id = "dot";
    const plain = document.createElement("span");
    F.workingDot(plain);
    plain.id = "plain";
    row.append(st, dot, plain);
    root.appendChild(row);
  });
  const d = await page.evaluate(() => ({ label: document.getElementById("dot")!.getAttribute("aria-label"), w: document.getElementById("dot")!.getBoundingClientRect().width, own: document.getElementById("dot")!.style.getPropertyValue("--vf-l"), plain: document.getElementById("plain")!.getAttribute("aria-label"), plainOwn: document.getElementById("plain")!.style.getPropertyValue("--vf-l") }));
  assert.equal(d.label, "Sage is working");
  assert.equal(d.w, 6);
  assert.match(d.own, /^#[0-9A-F]{6}$/i);
  assert.equal(d.plain, "Working");
  assert.equal(d.plainOwn, "");
  const png = await page.screenshot({ path: join(shots, "faces-stack-dot.png"), clip: { x: 0, y: 0, width: 300, height: 80 } });
  assert.ok(png.length > 500);
});

test("a face on an automation page is coloured", async () => {
  const fill = await page.evaluate((html) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    document.body.append(box);
    const seen = getComputedStyle(box.querySelector(".b")!).fill;
    box.remove();
    return seen;
  }, runFace("otto", 18));
  assert.notEqual(fill, "rgb(0, 0, 0)", "the body is black: no colour rule reached it");
});
