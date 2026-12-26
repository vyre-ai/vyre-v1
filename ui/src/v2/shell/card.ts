// A project's card on Home (next-b r127): the name, the number as the headline, one sentence or the one question, and a line edge to edge in the lead
// agent's colour with their face where the work is now. Pure markup; every value from data goes through esc().
import { COLOURS, recipe } from "../faces/shapes.ts";
import { missedHtml } from "./missed.ts";
import type { MissedState } from "./missed.ts";
import type { Project } from "./types.ts";
import { esc, faceHtml, ic, isStill, moneyOf } from "./util.ts";

const at = (n: number): string => n.toFixed(1);

/** The lead's face stands on the line at (x%, y%). */
function tip(p: Project, x: number, y: number): string {
  const lead = p.team[0];
  return lead ? `<span class="x7-tip" style="left:${at(x)}%;top:${at(y)}%">${faceHtml(lead, 40)}</span>` : "";
}

function frame(p: Project, inner: string, face: string): string {
  const lead = p.team[0];
  /* the line is the face's own body colour, the same in light and dark, as the face is */
  const colour = lead ? COLOURS[recipe(lead.id).colour]?.body : undefined;
  const style = colour ? ` style="--c:${colour}"` : "";
  return `<span class="x7-road"${style} aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none">${inner}</svg>${face}</span>`;
}

/** Steps climb left to right, the ones done filled. */
function steps(p: Project, names: string[]): string {
  const n = names.length;
  const k = Math.min(Math.max(p.stepAt ?? 0, 0), n - 1);
  const pt = names.map((_, j): [number, number] => [n > 1 ? 6 + (j * 86) / (n - 1) : 50, n > 1 ? 82 - (j * 48) / (n - 1) : 66]);
  const str = (a: Array<[number, number]>) => a.map((q) => `${at(q[0])},${at(q[1])}`).join(" ");
  const here = pt[k] as [number, number];
  const y0 = (pt[0] as [number, number])[1];
  const dots = pt.map((q, j) => (j === k ? "" : `<i class="${j < k ? "dn" : ""}" style="left:${at(q[0])}%;top:${at(q[1])}%"></i>`)).join("");
  const inner = `<polygon points="0,100 0,${at(y0)} ${str(pt.slice(0, k + 1))} ${at(here[0])},100"/><polyline class="nx" points="${str(pt.slice(k))}"/><polyline points="0,${at(y0)} ${str(pt.slice(0, k + 1))}"/>`;
  return frame(p, inner, dots + tip(p, here[0], here[1]));
}

/** The readings over time, ending under the face at 80% of the width; the dashes are the target, or the pace it needs. */
function readings(p: Project, v: number[]): string {
  const X = 80;
  const ref = p.pace ?? (p.target != null ? [p.target, p.target] : null);
  const all = v.concat(ref ?? []);
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const x = (i: number) => (i / (v.length - 1)) * X;
  const y = (q: number) => 44 + (1 - (q - lo) / span) * 42;
  const pts = v.map((q, i): [number, number] => [x(i), y(q)]);
  let d = `M${at((pts[0] as [number, number])[0])} ${at((pts[0] as [number, number])[1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1] as [number, number];
    const [bx, by] = pts[i] as [number, number];
    const m = (ax + bx) / 2;
    d += `C${at(m)} ${at(ay)} ${at(m)} ${at(by)} ${at(bx)} ${at(by)}`;
  }
  const end = ref ? (p.pace ? (ref[0] as number) + (((ref[1] as number) - (ref[0] as number)) * 100) / X : (ref[1] as number)) : 0;
  const dash = ref ? `<line class="nx" x1="0" y1="${at(y(ref[0] as number))}" x2="100" y2="${at(y(end))}"/>` : "";
  return frame(p, `<path class="ar" d="${d}L${X} 100L0 100Z"/>${dash}<path class="ln" d="${d}"/>`, tip(p, X, (pts[pts.length - 1] as [number, number])[1]));
}

/** The line at the foot of a card: steps, a fork for work with no measure, the readings, or flat while there is nothing to measure. */
export function roadHtml(p: Project): string {
  if (p.steps && p.steps.length) return steps(p, p.steps);
  if (p.word) return frame(p, '<path class="nx" d="M46 66C62 66 66 44 100 40M46 66C64 66 70 66 100 66M46 66C62 66 66 88 100 92"/><polygon points="0,100 0,66 46,66 46,100"/><polyline points="0,66 46,66"/>', tip(p, 46, 66));
  if (p.traj && p.traj.length > 1) return readings(p, p.traj);
  return frame(p, '<polygon points="0,100 0,66 80,66 80,100"/><polyline class="nx" points="80,66 100,66"/><polyline points="0,66 80,66"/>', tip(p, 80, 66));
}

/** A card says four things: what, how far, one sentence, and (only when it needs you, in amber) the question, which takes the sentence's place. */
export function panelHtml(p: Project, openAsk: string | null, missed: MissedState = null, now = 0): string {
  const ask = p.ask;
  /* a goal that waits for Start or missed its date shows its buttons at once: they are what there is to do with it */
  const own = !!ask && !!(ask.start || ask.missed);
  const open = !!ask && (openAsk === p.id || own);
  const names = p.steps;
  const step = names ? Math.min(Math.max(p.stepAt ?? 0, 0), names.length - 1) : 0;
  const big = names && names.length
    ? { num: String(step + 1), of: `of ${names.length}, ${(names[step] ?? "").toLowerCase()}`, word: false }
    : p.word
      ? { num: p.word, of: p.wordSub ?? "", word: true }
      : { num: p.num, of: p.of, word: false };
  const cost = moneyOf(p);
  const spent = cost ? ` title="${esc(cost)} spent so far"` : "";
  const head = `<span class="x7-c2h"><b class="x7-pn">${esc(p.title)}</b></span>`
    + (ask?.start ? "" : `<span class="x7-c2n${big.word ? " word" : ""}"><b>${esc(big.num)}</b><span><i>${esc(big.of)}</i><i class="tr"${spent}>${esc(p.trend)}</i></span></span>`);
  /* before Start the card says who is behind it: the lead's face and what they did */
  const lead = ask?.start ? p.team[0] : undefined;
  const behind = lead ? `<span class="x7-who">${faceHtml(lead, 24)}<span>${esc(p.line)}</span></span>` : "";
  const rest = ask?.allows?.rest ? ` <span class="x7-rest" data-act="open-project" data-id="${esc(p.id)}" role="button" tabindex="0">and ${ask.allows.rest} more</span>` : "";
  const detail = ask?.allows?.text ?? ask?.detail;
  const foot = open && ask
    ? `<span class="x7-pask on${own ? " go" : ""}">${behind}<b>${esc(ask.text)}</b>${detail ? `<span>${esc(detail)}${rest}</span>` : ""}${ask.missed ? missedHtml("card", ask.missed, missed, now) : `<span class="x7-paskb"><span class="x7-b1" data-act="approve" data-ask="${esc(ask.id)}" data-stop="1" role="button" tabindex="0">${esc(ask.action)}</span><span class="x7-b2 x7-bi" data-act="open-project" data-id="${esc(p.id)}" role="button" tabindex="0" aria-label="Details" title="Details">${ic("right")}</span></span>`}</span>`
    : (ask
      ? `<span class="x7-pask" data-act="card-ask" data-id="${esc(p.id)}" role="button" tabindex="0">${esc(ask.text)}</span>`
      : `<span class="x7-pline">${esc(p.line)}</span>`) + roadHtml(p);
  return `<div class="x7-panel x7-c2${ask ? " blocked" : ""}${p.paused ? " paused" : ""}${!ask && isStill(p) ? " still7" : ""}${open ? " asking" : ""}" role="button" tabindex="0" data-act="open-project" data-id="${esc(p.id)}">${head}${foot}</div>`;
}
