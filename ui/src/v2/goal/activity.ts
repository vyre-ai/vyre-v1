// The Activity page as markup: the days of timeline.ts on one line, turning points large, quiet check-ins folded. Every value from data goes through esc().
import { esc } from "../esc.ts";
import { face, person } from "./faces.ts";
import type { Activity, WhoId } from "./queries.ts";
import { clockOf, shortDay, timeline } from "./timeline.ts";
import type { Item, Move, Quiet, Reader, Said, Turn, Words } from "./timeline.ts";

const P = (d: string): string => `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CROSS = P('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>');
const BARS = P('<path d="M6 4.2v7.6M10 4.2v7.6"/>');
const CHEV = P('<path d="M6 4l4 4-4 4"/>');
/** The picture of each turning point, and its colour. */
const MARK: Record<Turn["mark"], [string, string]> = {
  started: [P('<path d="M4 14V2.6M4 3h7.6l-1.7 2.9 1.7 2.9H4"/>'), "ink"],
  done: [P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), "ink"],
  missed: [CROSS, "red"],
  stopped: [CROSS, ""],
  stuck: [BARS, "amber"],
  paused: [BARS, ""],
  deadline: [P('<rect x="2.8" y="3.6" width="10.4" height="9.6" rx="2"/><path d="M2.8 6.8h10.4M5.6 2.2v2.4M10.4 2.2v2.4"/>'), ""],
  decision: [P('<path d="M8 13.5V8.2M8 8.2L4 4M8 8.2L12 4M4 7V4h3M9 4h3v3"/>'), ""],
};
/** A bar for each check-in has its day under it while the days can be read. */
const NAMED = 10;
const BARRED = 31;

const words = (w: Words): string => w.map((x) => (typeof x === "string" ? esc(x) : `<b>${esc(x.b)}</b>`)).join("");
const whoFace = (id: WhoId, size: number, name: string): string => (id.startsWith("usr_") ? person(size, name) : face(id, size, "idle", name));

export function activityPage(a: Activity, r: Reader, open: Record<string, boolean>, more: "" | "ready" | "busy"): string {
  const row = (at: number, node: string, body: string, cls = ""): string => `<li class="tl-r${cls}">${at ? `<time>${clockOf(at, a.zone)}</time>` : "<time></time>"}<span class="tl-n">${node}</span><div class="tl-c">${body}</div></li>`;
  /** A line that opens to more when there is more. */
  const line = (key: string, text: string, opens: boolean): string =>
    opens ? `<button class="tl-t" data-ga="fold" data-k="${key}" aria-expanded="${!!open[key]}"><span>${text}</span><em${open[key] ? ' class="on"' : ""}>${CHEV}</em></button>` : `<div class="tl-t"><span>${text}</span></div>`;
  const whole = (key: string, ps: string[]): string => (open[key] ? `<div class="tl-w">${ps.map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : "");
  const moved = (m: Move): string => {
    const pct = (n: number): number => Math.min(100, Math.max(0, (n / m.of) * 100));
    const [lo, hi] = [pct(Math.min(m.from, m.to)), pct(Math.max(m.from, m.to))];
    const say = `${m.to} of ${m.of}${m.unit ? ` ${m.unit}` : ""}`;
    return m.of > 0 ? `<span class="tl-m" aria-hidden="true"><i style="width:${lo.toFixed(2)}%"></i><u${m.to < m.from ? ' class="less"' : ""} style="width:${(hi - lo).toFixed(2)}%"></u></span><p>${esc(say)}</p>` : "";
  };
  const turn = (t: Turn, key: string): string => {
    const [icon, tone] = MARK[t.mark];
    return row(t.at, `<span class="tl-s ${tone}">${icon}</span>`, `${line(key, `<b>${esc(t.title)}</b>`, t.more.length > 0)}${t.sub ? `<p>${t.by ? whoFace(t.by.who, 18, t.by.name) : ""}${esc(t.sub)}</p>` : ""}${whole(key, t.more)}`, " turn");
  };
  const said = (s: Said, key: string): string =>
    row(s.at, s.who ? whoFace(s.who, 28, s.name) : '<span class="tl-o"></span>', `${line(key, `${s.who ? `<b>${esc(s.name)}</b> ` : ""}${words(s.words)}`, s.more.length > 0)}${s.move ? moved(s.move) : ""}${whole(key, s.more)}`);
  const quiet = (q: Quiet, own: string): string => {
    // opened before the newest check-in joined it: it stays open, and the same press closes it
    const key = q.checks.map((c) => `act:quiet:${c.at}`).find((k) => open[k]) ?? own;
    const n = q.checks.length;
    const oneDay = shortDay(q.checks[0]!.at, a.zone) === shortDay(q.at, a.zone) && n > 1;
    const label = (at: number): string => (oneDay ? clockOf(at, a.zone) : shortDay(at, a.zone).slice(0, 3));
    const bars = n > BARRED ? "" : `<div class="tl-days${n > NAMED ? " many" : ""}" aria-hidden="true">${q.checks.map((c) => `<span${c.no ? ' class="no"' : ""}><i></i>${n > NAMED ? "" : label(c.at)}</span>`).join("")}</div>`;
    const list = open[key] ? `<ul class="tl-in">${[...q.checks].reverse().map((c) => `<li><time>${oneDay ? clockOf(c.at, a.zone) : shortDay(c.at, a.zone)}</time><span>${esc(c.label)}</span></li>`).join("")}</ul>` : "";
    return row(n === 1 ? q.at : 0, `<span class="tl-q">${n}</span>`, `${line(key, `<b>${n === 1 ? "1 check-in" : `${n} check-ins`},</b> nothing moved`, true)}${bars}${q.sub ? `<p>${esc(q.sub)}</p>` : ""}${list}`);
  };
  const days = timeline(a, r);
  if (days.length === 0) return '<p class="g-note g-empty">Nothing has happened yet.</p>';
  const seen: Record<string, number> = {};
  const one = (it: Item): string => {
    // two things can happen in one moment: the second gets its own key
    const base = `act:${it.t}:${it.at}`;
    const k = (seen[base] = (seen[base] ?? 0) + 1);
    const key = k === 1 ? base : `${base}:${k}`;
    return it.t === "turn" ? turn(it, key) : it.t === "said" ? said(it, key) : quiet(it, key);
  };
  const body = days.map((d) => `<section><h2 class="tl-d">${esc(d.title)}</h2><ol>${d.items.map(one).join("")}</ol></section>`).join("");
  return `<div class="tl">${body}</div>${more ? `<div class="tl-more"><button class="g-tx" data-ga="earlier"${more === "busy" ? ' aria-disabled="true"' : ""}>Show earlier</button></div>` : ""}`;
}
