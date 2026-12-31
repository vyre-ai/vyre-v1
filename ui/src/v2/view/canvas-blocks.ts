// One drawer for each block type, and the drawing of one block (split from canvas.ts). Pure: markup from a description, every value through esc().
import { castName } from '../cast.ts';
import { esc as E, face } from "./dom.ts";
import type { Ad, CBlock, CanvasKit, CanvasPage, BlockAsk } from "./types.ts";
import type { D } from "./canvas-spec.ts";
import { I, P_LOCK, GRIP, ADPIC, TYPE_NAME, arrangeSpec } from "./canvas-spec.ts";

export const n0 = (v: number): string => Number(v).toLocaleString("en-US");
export const op = (b: CBlock, item?: string): string => (b.open ? ` data-a="open" data-kind="${E(b.open[0])}" data-id="${E(b.open[1])}"${item ? ` data-item="${E(item)}"` : ""}` : "");

export interface BState {
  mark: number;
  zoom: string;
  ad: string;
  dec: string;
  deciding: boolean;
  started: boolean;
  fresh: string[];
  arrange: boolean;
  outline: boolean;
}

export const R: Record<string, (b: CBlock, o: BState, ads: Ad[]) => string> = {};
R["number"] = (b) => {
  const d = b.d as D;
  const inner = d.big
    ? `<div class="n-top"><div class="n-big"><b class="n-s">${E(d.big)}</b></div><p class="n-words">${E(d.words)}</p></div><div class="n-bot"><div class="n-meter" aria-hidden="true"><i style="width:${(Number(d.frac) * 100).toFixed(1)}%"></i></div><p class="n-pace">${E(d.pace)}</p></div>`
    : `<div class="n-top"><div class="n-big"><b>${E(d.n)}</b><span>${E(d.words)}</span></div></div><div class="n-bot"><div class="n-ten" aria-hidden="true">${Array.from({ length: Number(d.of) }, (_, i) => `<i class="${i < Number(d.n) ? "on" : ""}"></i>`).join("")}</div><p class="n-pace">${E(d.pace)}</p><p class="n-day">${E(d.day)}</p></div>`;
  return b.open ? `<button class="pr n-pr"${op(b)}>${inner}</button>` : `<div class="n-pr">${inner}</div>`;
};
R["line"] = (b, o) =>
  `<div class="l-cv" data-line="${E(b.id)}" data-a="zoom" data-id="${E(b.id)}"></div><ol class="l-notes">${(b.d.marks as [number, string][])
    .map(([day, t], k) => `<li><button class="${o.mark === k + 1 ? "on" : ""}" data-a="mark" data-k="${k + 1}" aria-pressed="${o.mark === k + 1}"><i>${k + 1}</i><span class="dim">Day ${day}</span><span>${E(t)}</span></button></li>`)
    .join("")}</ol>`;

export function drawLine(b: CBlock, W: number, mark: number, big: boolean): string {
  const d = b.d as D;
  const v: number[] = d.vals ?? [];
  const n = v.length;
  const H = big ? 280 : 150;
  const pl = 2;
  const pr = 40;
  const top = big ? 26 : 14;
  const foot = H - 32;
  const lo = d.lo || 0;
  const hi = d.hi || 3.4;
  const pre = d.pre || "";
  const x = (i: number): number => pl + (i * (W - pl - pr)) / (n - 1);
  const y = (a: number): number => foot - ((a - lo) / (hi - lo)) * (foot - top);
  const pts = v.map((a, i) => `${x(i).toFixed(1)},${y(a).toFixed(1)}`);
  const days: number[] = [];
  for (let k = 1; k <= n; k++) if (big || k === 1 || (k % 3 === 1 && n - k > 1)) days.push(k);
  if (!big) days.push(n);
  const lab = days.map((k) => `<text class="c-d" x="${x(k - 1).toFixed(1)}" y="${foot + 20}" text-anchor="${k === 1 ? "start" : k === n ? "end" : "middle"}">${k === 1 ? "Day 1" : k === n ? "Today" : k}</text>`).join("");
  const marked: number[] = (d.marks as [number, string][]).map((m) => m[0]);
  const vals = big ? v.map((a, i) => (marked.includes(i + 1) || i === n - 1 || (i === 0 && d.first) ? "" : `<text class="c-d" x="${x(i).toFixed(1)}" y="${(y(a) - 10).toFixed(1)}" text-anchor="middle">${E(pre)}${a}</text>`)).join("") : "";
  const marks = (d.marks as [number, string][])
    .map(([day, t], k) => {
      const cx = x(day - 1);
      const cy = y(v[day - 1] as number);
      return `<g class="c-m${mark === k + 1 ? " on" : ""}" data-a="mark" data-k="${k + 1}" tabindex="0" role="button" aria-label="Mark ${k + 1}: ${E(t)}"><circle class="c-hit" cx="${cx}" cy="${cy}" r="16"/><circle class="c-ring" cx="${cx}" cy="${cy}" r="14"/><circle class="c-dot" cx="${cx}" cy="${cy}" r="9"/><text class="c-num" x="${cx}" y="${cy + 3.7}" text-anchor="middle">${k + 1}</text></g>`;
    })
    .join("");
  const ex = x(n - 1);
  const ey = y(v[n - 1] as number);
  const ref = d.target
    ? `<line class="c-tg" x1="${pl}" x2="${W - pr + 8}" y1="${y(d.target)}" y2="${y(d.target)}"/><text class="c-d" x="${W - pr + 12}" y="${y(d.target) + 4}">${E(d.tl)}</text><text class="c-d" x="${pl}" y="${y(v[0] as number) - 9}">${E(d.first)}</text>`
    : `<line class="c-grid" x1="${pl}" x2="${W - pr + 8}" y1="${y(3)}" y2="${y(3)}"/><text class="c-d" x="${pl}" y="${y(3) - 5}">3</text>`;
  return `<svg class="l-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${E(b.title)}: ${v.join(", ")}">${ref}
  <line class="c-foot" x1="${pl}" x2="${W - pr + 8}" y1="${foot}" y2="${foot}"/>${lab}${vals}
  <polyline class="c-line" points="${pts.join(" ")}"/>${marks}
  <circle class="c-end" cx="${ex}" cy="${ey}" r="4"/><text class="c-v" x="${ex + 12}" y="${ey + 4}">${E(pre)}${v[n - 1]}</text></svg>`;
}

R["bars"] = (b) => {
  const d = b.d as D;
  if (d.cols) {
    const cols: number[] = d.cols as number[];
    const mx = Math.max(...cols);
    return `<button class="pr v-pr"${op(b)}><div class="v-bars" role="img" aria-label="${E(b.title)}">${cols
      .map((c, h) => `<div class="vb"><i class="${h >= 9 && h <= 11 ? "hi" : ""}" style="height:${c ? 6 + (c / mx) * 94 : 2}%"></i><em>${h % 6 === 0 ? (h === 0 ? "0" : h) : ""}</em></div>`)
      .join("")}</div><p class="v-sub">${E(d.sub)}</p></button>`;
  }
  const rows: [string, number][] = d.rows as [string, number][];
  const mx = Math.max(...rows.map((r) => r[1]));
  const tag = b.open ? "button" : "div";
  return `<ul class="h-bars${b.open ? "" : " still"}"${d.lw ? ` style="--lw:${E(d.lw)}"` : ""}>${rows
    .map((r, i) => `<li><${tag}${op(b, r[0])}><span class="hn">${E(r[0])}</span><span class="ht"><i class="${i === 0 ? "hi" : ""}" style="width:${((r[1] / mx) * 100).toFixed(1)}%"></i></span><b>${r[1].toFixed(1)}%</b></${tag}></li>`)
    .join("")}</ul>`;
};
R["table"] = (b) => {
  const d = b.d as D;
  const L = d.left;
  const cols: string[] = d.cols as string[];
  const rowA = b.open ? ` class="pr-row" tabindex="0" role="link"${op(b)}` : "";
  return `<table class="t-tab"><thead><tr>${cols.map((c, i) => `<th class="${i === cols.length - 1 && !L ? "r" : ""}">${E(c)}</th>`).join("")}</tr></thead><tbody>${(d.rows as string[][])
    .map((r) => `<tr${rowA}>${r.map((c, i) => `<td class="${i === r.length - 1 && !L ? "r" : ""}">${E(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
};
R["board"] = (b) =>
  `<button class="bd pr"${op(b)}>${(b.d.cols as [string, number][]).map((c) => `<span class="bd-c${c[0] === "Booked" ? " ink" : ""}"><b>${n0(c[1])}</b><em>${E(c[0])}</em></span>`).join("")}<span class="bd-go">${I.chev}</span></button>`;

export function needs(b: CBlock, o: BState): string {
  const a = b.d.ask as BlockAsk;
  if (o.dec) return `<p class="nd-q">${E(o.dec === "yes" ? a.yesDone : a.noDone)}</p>`;
  if (o.deciding) return `<p class="nd-q">${E(a.q)}</p><div class="nd-b"><button class="ac-b" data-a="dec" data-k="yes">${E(a.yes)}</button><button class="nd-no" data-a="dec" data-k="no">${E(a.no)}</button></div>`;
  return `<p class="nd-q">${E(a.q)}</p><div class="nd-b"><button class="ac-b" data-a="decide">${E(a.go)}</button></div>`;
}
R["list"] = (b, o) =>
  b.d.ask ? needs(b, o) : `<ul class="ls">${(b.d.rows as string[][]).map((r) => `<li><button${op(b, r[0])}><span>${E(r[0])}</span><b>${E(r[1])}</b></button></li>`).join("")}</ul>`;

export const adPic = (a: Ad): string =>
  `<svg class="ad-pic" viewBox="0 0 120 84" aria-hidden="true"><rect class="pbg" width="120" height="84"/>${ADPIC[a.art] ?? ""}<rect class="ph" x="10" y="14" width="30" height="5" rx="2.5"/><rect class="ph" x="10" y="24" width="24" height="5" rx="2.5"/><rect class="pl" x="10" y="36" width="28" height="3" rx="1.5"/><rect class="pl" x="10" y="43" width="20" height="3" rx="1.5"/><rect class="pcta" x="10" y="62" width="30" height="10" rx="5"/>${a.video ? '<circle class="pp" cx="97" cy="66" r="11"/><path class="pt" d="M94 60.5l9 5.5-9 5.5z"/>' : ""}</svg>`;
export const adCard = (a: Ad): string =>
  `<div class="ad-card ${E(a.st.toLowerCase())}"><div class="ac-pic">${adPic(a)}</div><div class="ac-t"><div class="ac-h"><b>${E(a.n)}</b><button class="ac-x" data-a="ad" data-k="${E(a.id)}">Close</button></div><p class="ac-head">${E(a.head)}</p><p class="ac-body">${E(a.body)}</p><dl class="ac-n"><div><dt>Yesterday</dt><dd>$${a.spent}</dd></div><div><dt>Leads</dt><dd>${a.leads}</dd></div><div><dt>Cost per lead</dt><dd>$${a.cpl}</dd></div><div><dt>Status</dt><dd class="ac-st">${E(a.st)}</dd></div></dl><p class="ac-why">${face("otto", 20, "idle")}<span>${E(a.why)}</span></p></div></div>`;
R["cards"] = (b, o, ads) => {
  const lg = b.d.size === "lg";
  const list = ads.slice(0, b.d.n || 6);
  const cur = ads.find((a) => a.id === o.ad);
  return `<div class="cd ${lg ? "lg" : "sm"}" style="--n:${list.length}">${list
    .map((a) => `<button class="ad ${E(a.st.toLowerCase())}${o.ad === a.id ? " on" : ""}" data-a="ad" data-k="${E(a.id)}" aria-pressed="${o.ad === a.id}">${adPic(a)}<b>${E(a.n)}</b>${lg ? `<span class="ad-h">${E(a.head)}</span>` : ""}<span class="ad-m"><em>$${a.cpl}</em><u>${E(a.st)}</u>${lg ? `<s>${a.leads} leads</s>` : ""}</span></button>`)
    .join("")}</div>${cur ? adCard(cur) : ""}`;
};
R["places"] = (b) => {
  const rows = [...(b.d.rows as [string, number, number, number][])].sort((p, q) => p[3] - q[3]);
  const mx = Math.max(...rows.map((r) => r[1]));
  return `<div class="pl-f" style="min-height:${rows.length * 36 + 36}px">${rows
    .map(([name, n, x]) => {
      const dia = Math.round(9 + Math.sqrt(n / mx) * 16);
      return `<button class="pl-p" data-x="${x}" style="--d:${dia}px"${op(b, name)}><i></i><span>${E(name)} <b>${n}</b></span></button>`;
    })
    .join("")}</div>`;
};
export function placeDots(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".pl-f").forEach((f) => {
    const W = f.clientWidth;
    const H = f.clientHeight;
    if (!W) return;
    const dots = Array.from(f.querySelectorAll<HTMLElement>(".pl-p"));
    const n = dots.length;
    const pad = 18;
    dots.forEach((p, i) => {
      const d = parseFloat(getComputedStyle(p).getPropertyValue("--d")) || 14;
      const lw = (p.querySelector("span") as HTMLElement).offsetWidth;
      const rowH = (H - 2 * pad) / n;
      const cy = pad + rowH * (i + 0.5);
      let cx = Math.max(pad + d / 2, Math.min(W - pad - d / 2, W * (Number(p.dataset["x"]) / 100)));
      const roomR = W - pad - (cx + d / 2 + 8);
      const roomL = cx - d / 2 - 8 - pad;
      let side = "r";
      if (lw > roomR) {
        if (lw <= roomL) side = "l";
        else {
          side = "r";
          cx = Math.max(pad + d / 2, W - pad - lw - 8 - d / 2);
        }
      }
      p.className = "pl-p " + side;
      p.style.left = cx + "px";
      p.style.top = cy + "px";
    });
  });
}
R["timeline"] = (b) =>
  `<ol class="tl">${(b.d.rows as string[][])
    .map((r) => (b.open ? `<li><button class="tl-b"${op(b, r[1])}><span class="tl-t">${E(r[0])}</span><i></i><span>${E(r[1])}</span></button></li>` : `<li><span class="tl-t">${E(r[0])}</span><i></i><span>${E(r[1])}</span></li>`))
    .join("")}</ol>`;
R["text"] = (b) => {
  const lines = `<div class="tx-l1">${(b.d.lines as string[]).map((l) => `<p>${E(l)}</p>`).join("")}</div>`;
  const link = b.d.link as [string, string, string] | undefined;
  return `<div class="tx${b.small ? " s" : ""}">${b.open ? `<button class="pr tx-p"${op(b)}>${lines}</button>` : lines}${link ? `<button class="tx-l" data-a="open" data-kind="${E(link[1])}" data-id="${E(link[2])}">${E(link[0])} ${I.chev}</button>` : ""}</div>`;
};
R["media"] = (b) =>
  `<figure class="md"><svg viewBox="0 0 240 130" aria-hidden="true"><rect class="m0" x=".5" y=".5" width="239" height="129" rx="10"/><rect class="m2" x="18" y="18" width="92" height="7" rx="3.5"/><rect class="m1" x="18" y="34" width="150" height="4" rx="2"/><rect class="m1" x="18" y="44" width="132" height="4" rx="2"/><rect class="m1" x="18" y="54" width="146" height="4" rx="2"/><rect class="m1" x="18" y="70" width="110" height="4" rx="2"/><rect class="m2" x="18" y="96" width="62" height="16" rx="8"/></svg><figcaption>${E(b.d.cap)}</figcaption></figure>`;
R["action"] = (b, o) =>
  `<div class="ac"><button class="ac-b${o.started ? " done" : ""}" data-a="start" data-id="${E(b.id)}">${I.play}<span>${E(o.started ? b.d.done : b.d.label)}</span></button><p>${E(b.d.sub)}</p></div>`;

export const ASIDE: Record<string, (b: CBlock) => string> = {
  line: (b) => `${(b.d.vals as number[]).reduce((a, c) => a + c, 0)} in ${(b.d.vals as number[]).length} days`,
  board: () => "Open in Outreach",
};

export interface PState {
  key: string;
  spec: CBlock[];
  hist: { spec: CBlock[]; note: PState["note"] }[];
  note: { text: string; when?: string; plain?: boolean } | null;
  text: string;
  hint: string;
  mark: number;
  started: boolean;
  fresh: string[];
  ad: string;
  dec: string;
  deciding: boolean;
  zoom: string;
  outline: boolean;
  arrange: boolean;
  scrollTo: boolean;
}


export function block(b: CBlock, s: BState, P: { who: string }, spec: CBlock[] | null, ads: Ad[]): string {
  const w = s.zoom === b.id ? 12 : b.w;
  const tag = `${TYPE_NAME[b.t] ?? b.t}, ${w} wide, from ${b.src}`;
  const fresh = s.fresh.includes(b.id) ? " cv-new" : "";
  const ar = s.arrange && spec;
  const grip = ar ? `<button class="ar-h" data-a="grip" data-id="${E(b.id)}" aria-label="Move ${E(b.title)}. Drag, or use the arrow keys." title="Drag to move">${GRIP}</button>` : "";
  const can = (how: string): boolean => !!arrangeSpec(spec ?? [], how, b.id, null, false);
  const word = (how: string, label: string): string => `<button class="ar-b${how === "remove" || can(how) ? "" : " off"}" data-a="ar" data-how="${how}" data-id="${E(b.id)}"${how === "remove" || can(how) ? "" : " disabled"}>${label}</button>`;
  const words = ar ? `<div class="ar-w">${word("wider", "Wider")}${word("narrower", "Narrower")}${word("remove", "Remove")}</div>` : "";
  const att = `style="--w:${w}" data-id="${E(b.id)}" data-w="${w}"${ar ? ' draggable="true"' : ""}`;
  if (b.id === "spend" && P.who === "sam")
    return `<section class="b b-lock${fresh}" ${att}><header class="b-h">${grip}<h3>${E(b.title)}</h3></header>${words}<div class="b-body lk"><span class="lk-i">${P_LOCK}</span><p>You do not have access.</p><button data-a="open" data-kind="person" data-id="jordan">Ask ${castName("jordan")}</button></div><i class="b-tag">${E(tag)}, locked</i></section>`;
  const by = b.by ? face(b.by, 20, "idle") : "";
  const aside =
    b.t === "line"
      ? `<button class="b-aside as-b" data-a="zoom" data-id="${E(b.id)}">${s.zoom === b.id ? "Close" : E(b.aside ?? ASIDE["line"]?.(b) ?? "")}</button>`
      : b.aside
        ? `<span class="b-aside">${E(b.aside)}</span>`
        : ASIDE[b.t]
          ? `<span class="b-aside">${E(ASIDE[b.t]?.(b) ?? "")}</span>`
          : "";
  const render = R[b.t];
  return `<section class="b b-${E(b.t)}${s.zoom === b.id ? " zoom" : ""}${fresh}" ${att}><header class="b-h">${grip}<h3>${by}${E(b.title)}</h3>${aside}</header>${words}<div class="b-body">${render ? render(b, s, ads) : ""}</div><i class="b-tag">${E(tag)}</i></section>`;
}

export const requestHtml = (page: CanvasPage | null, spec: CBlock[]): string => {
  return `<div class="cv-pane rq"><div class="rq-in"><span class="rq-f">${face(page?.by ?? "otto", 24, "idle")}</span><p>${E(page?.request ?? "")}</p></div>
<p class="rq-l">${E(page?.name ?? "")} proposes ${spec.length} blocks</p>
<ol class="rq-list">${spec.map((b) => `<li><span class="rq-t">${E(TYPE_NAME[b.t] ?? b.t)}</span><b>${E(b.title)}</b><span class="rq-s">from ${E(b.src)}</span></li>`).join("")}</ol>
<button class="ac-b" data-a="make">Make it</button><p class="rq-n">Nothing else goes on the page.</p></div>`;
};
export const kitHtml = (K: CanvasKit, KS: BState): string => {
  return `<div class="cv-pane kit"><h2 class="k-h">The kit</h2><p class="k-lead">Agents draw a project’s page from these. A page can show anything, and always looks like Vyre.</p>
<div class="k-grid">${K.kit
  .map(([t, name, what]) => {
    const sm = K.samples[t];
    return `<div class="k-t"><div class="k-spec" aria-hidden="true"><div class="k-in">${sm ? block({ id: "k-" + t, ...sm } as CBlock, KS, { who: "jordan" }, null, K.ads) : ""}</div></div><b>${E(name)}</b><span>${E(what)}</span></div>`;
  })
  .join("")}</div>
<h3 class="k-r">The rules</h3><ol class="k-rules">${K.rules.map((r) => `<li>${E(r)}</li>`).join("")}</ol></div>`;
};
