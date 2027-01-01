// A project's tile on Home (DESIGN-HOME-TILES): the name, the figure with one word on the right, one sentence or the one question, and a picture in the lead
// agent's colour with their face where the work is now. The rules are tile.ts. Pure markup; every value from data goes through esc().
import { COLOURS, recipe } from "../faces/shapes.ts";
import { setHtml } from "./dom.ts";
import { written } from "./measure.ts";
import { missedHtml } from "./missed.ts";
import type { MissedState } from "./missed.ts";
import { projectArchiveButton } from "./project-archive.ts";
import { dm, figure, isOff, kind, picture, state } from "./tile.ts";
import type { Project } from "./types.ts";
import { esc, faceHtml, ic, moneyOf } from "./util.ts";

/** The width of a tile in the drawing: what the picture is drawn at until the real one is measured. */
const WIDE = 288;

/** A tile says four things: what, how far, one sentence, and (only when it needs you) the question, which takes the sentence's place. */
export function panelHtml(p: Project, openAsk: string | null, missed: MissedState = null, now = 0): string {
  const ask = p.ask;
  /* a goal that waits for Start or missed its date shows its buttons at once: they are what there is to do with it */
  const own = !!ask && !!(ask.start || ask.missed);
  const open = !!ask && (openAsk === p.id || own);
  const fig = figure(p, now);
  /* "Missed its date" already says it, so the figure's row does not say it again */
  /* the question says by itself that it waits for the person: this line keeps saying how the goal is going */
  const said = ask?.missed ? "" : state({ ...p, ask: undefined });
  const word = said === fig.big ? "" : said;
  const cost = moneyOf(p);
  const spent = cost ? ` title="${esc(cost)} spent so far"` : "";
  const hot = /^(Behind|Stuck|Failed|Missed)$/.test(word) ? " hot" : "";
  /* no question, no facts to draw and nobody on it: there is no picture to keep room for */
  const flat = !ask && kind(p) === "bare" && !p.team.length && !p.steps?.length;
  const head = `<span class="x7-c2h"><b class="x7-pn">${esc(p.title)}</b></span>`
    + (ask?.start || (ask?.missed && fig.word) ? "" : `<span class="x7-c2n${fig.word ? " word" : ""}"><b${word ? "" : spent}>${esc(fig.big)}</b><span title="${esc(fig.of)}">${fig.of ? `<i>${esc(fig.of)}</i>` : ""}<i class="tr${hot}"${word ? spent : ""}>${esc(word)}</i></span></span>`);
  /* before Start the card says who is behind it: the lead's face and what they did */
  const lead = ask?.start ? p.team[0] : undefined;
  const behind = lead ? `<span class="x7-who">${faceHtml(lead, 24)}<span>${esc(p.line)}</span></span>` : "";
  const rest = ask?.allows?.rest ? ` <span class="x7-rest" data-act="open-project" data-id="${esc(p.id)}" role="button" tabindex="0">and ${ask.allows.rest} more</span>` : "";
  const detail = ask?.allows?.text ?? ask?.detail;
  const foot = open && ask
    ? `<span class="x7-pask on${own ? " go" : ""}">${behind}<b>${esc(ask.text)}</b>${detail ? `<span>${esc(detail)}${rest}</span>` : ""}${ask.missed ? missedHtml("card", ask.missed, missed, now) : `<span class="x7-paskb"><span class="x7-b1" data-act="approve" data-ask="${esc(ask.id)}" data-stop="1" role="button" tabindex="0">${esc(ask.action)}</span><span class="x7-b2 x7-bi" data-act="open-project" data-id="${esc(p.id)}" role="button" tabindex="0" aria-label="Details" title="Details">${ic("right")}</span></span>`}</span>`
    : (ask
      ? `<span class="x7-pask" data-act="card-ask" data-id="${esc(p.id)}" role="button" tabindex="0">${esc(ask.text)}</span>`
      : flat && !p.line ? "" : `<span class="x7-pline">${esc(p.line)}</span>`) + (flat ? "" : `<span class="x7-pic">${picture(p, WIDE)}</span>`);
  const lead1 = p.team[0];
  /* the picture is the face's own body colour, the same in light and dark, as the face is */
  const colour = lead1 && !isOff(p) ? COLOURS[recipe(lead1.id).colour]?.body : undefined;
  return `<div class="x7-panel x7-c2 x7-tile${ask ? " blocked" : ""}${isOff(p) ? " paused" : ""}${open ? " asking" : ""}${flat ? " flat" : ""}"${colour ? ` style="--c:${colour}"` : ""} role="button" tabindex="0" data-act="open-project" data-id="${esc(p.id)}">${head}${foot}${projectArchiveButton(p)}</div>`;
}

const ridden = new WeakSet<ParentNode>();

/** Draws each tile's picture at its real width, as the drawing does: the face stands exactly on its line. Run after Home is drawn and when its width changes. */
export function paintTiles(root: ParentNode, projects: readonly Project[]): void {
  const first = !ridden.has(root);
  const byId = new Map(projects.map((p) => [p.id, p]));
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(".x7-tile"))) {
    const p = byId.get(el.dataset["id"] ?? "");
    const pic = el.querySelector<HTMLElement>(".x7-pic");
    const width = el.clientWidth;
    if (!p || !width || (!pic && !el.classList.contains("flat"))) continue;
    /* the same breakpoint as --e in tile.css, so the picture keeps the words' edge on a phone */
    const edge = matchMedia("(max-width:620px)").matches ? 20 : 24;
    if (pic) setHtml(pic, picture(p, width, edge));
    dropStub(el);
    fitFigure(el);
    if (first) {
      ridden.add(root);
      el.classList.add("ride");
      countUp(el);
    }
    if (pic && kind(p) === "number") readUnder(el, pic, p, width, edge);
  }
}

/** Beside the figure, half a word is worse than none: a line that does not fit whole is left out and how it is going stays. */
function dropStub(el: HTMLElement): void {
  const line = el.querySelector<HTMLElement>(".x7-c2n>span>i:not(.tr)");
  if (!line) return;
  line.hidden = false;
  if (line.scrollWidth > line.clientWidth) line.hidden = true;
}

/** A long number is set smaller, never cut or rounded, until it and the words beside it are both inside the tile. */
function fitFigure(el: HTMLElement): void {
  const row = el.querySelector<HTMLElement>(".x7-c2n:not(.word)");
  const b = row?.querySelector<HTMLElement>("b");
  const word = row?.querySelector<HTMLElement>("i.tr");
  if (!row || !b || !word) return;
  b.style.fontSize = "";
  const room = row.clientWidth - word.scrollWidth - parseFloat(getComputedStyle(row).columnGap);
  if (b.offsetWidth <= room || room <= 0) return;
  b.style.fontSize = `${Math.floor((parseFloat(getComputedStyle(b).fontSize) * room) / b.offsetWidth)}px`;
}

/** A figure that is a plain whole number counts up to itself, once. */
function countUp(el: HTMLElement): void {
  const b = el.querySelector<HTMLElement>(".x7-c2n:not(.word)>b");
  const said = b?.textContent ?? "";
  if (!b || !/^\d+$/.test(said) || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const to = Number(said);
  let began: number | undefined;
  const step = (t: number): void => {
    began ??= t;
    const q = Math.min(1, (t - began) / 900);
    b.textContent = String(Math.round(to * (1 - (1 - q) ** 3)));
    if (q < 1 && b.isConnected) requestAnimationFrame(step);
    else b.textContent = said;
  };
  requestAnimationFrame(step);
}

/** On a number the left end reads the day under the pointer. */
function readUnder(el: HTMLElement, pic: HTMLElement, p: Project, width: number, edge: number): void {
  const left = pic.querySelector<HTMLElement>("small:not(.r)");
  const { from, to, readings } = p;
  if (!left || from == null || to == null || !readings?.length) return;
  const was = left.textContent;
  const x0 = edge + 5;
  el.onpointermove = (e) => {
    const t = from + ((to - from) * (e.clientX - el.getBoundingClientRect().left - x0)) / Math.max(1, width - 2 * x0);
    const near = readings.reduce((m, r) => (Math.abs(r.at - t) < Math.abs(m.at - t) ? r : m));
    left.textContent = t > readings[readings.length - 1]!.at + 2 * 86_400_000 ? was : `${dm(near.at)}: ${p.unit ? written(near.value, p.unit) : String(near.value)}`;
  };
  el.onpointerleave = () => {
    left.textContent = was;
  };
}
