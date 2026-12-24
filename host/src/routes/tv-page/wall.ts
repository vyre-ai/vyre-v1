// What the television itself shows (design part 21): the four letters until somebody lets it in, then the slides, one at a time. It has no sign-in and nothing to press; it asks /tv/slides and draws the answer
// with the same code and styles as the TV screen in the app.
import { realClock } from "../../../../kernel/src/clock/index.ts";
import { esc } from "../../../../ui/src/v2/esc.ts";
import { clock } from "../../../../ui/src/v2/tv/slides.ts";
import { paint } from "../../../../ui/src/v2/tv/stage.ts";
import { celebrate, won } from "../../../../ui/src/v2/tv/win.ts";
import type { Slide } from "../../../../ui/src/v2/tv/queries.ts";

const ASK_MS = 4_000; // while the code is up, so it turns on soon after somebody types it
const AGAIN_MS = 10_000;
const SECONDS = 12;
const KEY = "vyre-tv";
const REFUSED_MS = 3 * 60_000; // turned away for this long, the TV can not know it was not stopped

// A television's own browser has no app around it, so no door to act through: `ask` is its only way out. Its time comes from the kernel clock all the same.
const now = (): number => realClock.now();
const ask = (path: "/tv/start" | "/tv/slides", init: RequestInit): Promise<Response> => fetch(path, init); // standard-ok: the two addresses a TV may reach; the host answers both through the door

const later = (ms: number, fn: () => void): (() => void) => {
  const t = realClock.setTimer(ms, fn);
  return () => t.cancel();
};

interface Kept {
  secret: string;
  code: string;
}
function read(): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return k && typeof k.secret === "string" && typeof k.code === "string" ? { secret: k.secret, code: k.code } : null;
  } catch {
    return null; // a browser that keeps nothing: the TV asks for a new code after a reload
  }
}
function keep(k: Kept | null): void {
  try {
    if (k) localStorage.setItem(KEY, JSON.stringify(k));
    else localStorage.removeItem(KEY);
  } catch { // standard-ok: a browser that keeps nothing still works until the page is reloaded
  }
}

const stage = document.querySelector<HTMLElement>(".stg")!;
const head = (part: string): HTMLElement => stage.querySelector<HTMLElement>(`header ${part}`)!;

let kept = read();
let slides: Slide[] = [];
let today = "";
let at = 0;
let drawn = "";
let fresh = 0;
let stopTurn: () => void = () => {};
/** Takes a win away; null when none is up. */
let winning: (() => void) | null = null;

const words = (key: string, html: string): void => {
  if (drawn === key) return;
  drawn = key;
  paint(stage, null, html, { now: now(), today }, false, later);
};

function show(quiet: boolean): void {
  const s = slides[at];
  if (!s) return words("empty", '<h1 class="xl">The TV has no slides yet.<br><span>An admin can add them.</span></h1>');
  const key = `${at}:${JSON.stringify(s)}:${s.kind === "clock" ? clock(now()) : ""}`;
  if (drawn === key) return;
  drawn = key;
  paint(stage, s, "", { now: now(), today }, quiet, later);
}

function turn(): void {
  stopTurn();
  if (slides.length < 2) return;
  stopTurn = later((slides[at]?.seconds ?? SECONDS) * 1000, () => {
    at = (at + 1) % slides.length;
    show(false);
    turn();
  });
}

function dark(): void {
  stopTurn();
  winning?.();
  winning = null;
  // stopped or turned away: what was up goes at once, it does not fade out beside what comes next
  if (fresh) {
    stage.querySelectorAll(".sc").forEach((e) => e.remove());
    drawn = "";
  }
  slides = [];
  at = 0;
  fresh = 0;
  head("b").textContent = "";
  head("span").textContent = "";
}

async function newCode(): Promise<void> {
  const res = await ask("/tv/start", { method: "POST" });
  if (!res.ok) return;
  kept = (await res.json()) as Kept;
  keep(kept);
}

interface Answer {
  state: "off" | "waiting" | "on";
  slides?: Slide[];
  today?: string;
  place?: string;
}

/** Ask once, draw what came back, and say how long to wait before asking again. */
async function once(): Promise<number> {
  if (!kept) await newCode();
  if (!kept) return AGAIN_MS;
  const res = await ask("/tv/slides", { headers: { "x-tv-key": kept.secret }, cache: "no-store" });
  if (res.status === 429 && fresh && now() - fresh > REFUSED_MS) dark();
  if (!res.ok) throw new Error("not answered");
  const got = (await res.json()) as Answer;
  if (got.state === "off") {
    dark();
    kept = null;
    keep(null);
    return 0;
  }
  if (got.state === "waiting") {
    dark();
    const boxes = [...kept.code].map((c) => `<b>${esc(c)}</b>`).join("");
    words(`code:${kept.code}`, `<h1 class="xl">Type this code in Vyre. <span>Then this TV turns on.</span></h1><div class="cd">${boxes}</div>`);
    return ASK_MS;
  }
  let upNow = slides[at]?.id;
  const before = slides;
  const first = fresh === 0;
  // a number nobody has stays off the television until its source is there
  slides = (got.slides ?? []).filter((s) => s.kind !== "number" || s.figure?.known);
  today = got.today ?? "";
  fresh = now();
  head("b").textContent = got.place ?? "";
  head("span").textContent = "";
  // a win is shown over its own slide, and the slides wait until it has left
  const hit = winning ? null : won(before, slides);
  if (hit) upNow = hit.id;
  at = Math.max(0, slides.findIndex((s) => s.id === upNow));
  show(!first && slides[at]?.id === upNow);
  if (hit) {
    stopTurn();
    winning = celebrate(stage, hit, later, () => {
      winning = null;
      turn();
    });
  } else if (!winning && (first || slides[at]?.id !== upNow)) turn();
  return AGAIN_MS;
}

async function run(): Promise<void> {
  let wait = AGAIN_MS;
  try {
    wait = await once();
  } catch {
    // Vyre can not be reached: the slides stay, and say how old their figures are
    if (fresh) head("span").textContent = `Figures from ${clock(fresh)}`;
    else words("unreached", '<h1 class="xl">Vyre can not be reached. <span>Trying again.</span></h1>');
  }
  later(wait || 1_000, () => void run());
}

const time = (): void => {
  head("time").textContent = clock(now());
  later(5_000, time);
};

const dim = matchMedia("(prefers-color-scheme: dark)");
const shade = (): void => {
  const root = document.querySelector<HTMLElement>(".v2-tv")!;
  root.dataset["theme"] = dim.matches ? "dark" : "light";
  root.classList.toggle("dark", dim.matches);
};
dim.addEventListener("change", shade);
document.addEventListener("click", () => void document.documentElement.requestFullscreen?.().catch(() => {})); // standard-ok: a browser may refuse; the slides fill the window anyway
shade();
time();
void run();
