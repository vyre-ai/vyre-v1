// The record of learning an app: views learn (one app) and new (an app being learned now). Pure markup; every value goes through esc().
import { esc } from "../esc.ts";
import type { AppRecord } from "./queries.ts";
import { face } from "./render.ts";

const P = (d: string) =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I: Record<string, string> = {
  check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'),
  chevR: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  chevD: P('<path d="M4.5 6.5L8 10l3.5-3.5"/>'),
  arrow: P('<path d="M3 8h10M9 4l4 4-4 4"/>'),
  key: P('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>'),
  API: P('<path d="M5.5 4L2.5 8l3 4M10.5 4l3 4-3 4"/>'),
  Browser: P('<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M2 6.2h12"/>'),
  MCP: P(
    '<circle cx="4" cy="8" r="1.8"/><circle cx="12" cy="4.5" r="1.8"/><circle cx="12" cy="11.5" r="1.8"/><path d="M5.7 7.3l4.6-2.1M5.7 8.7l4.6 2.1"/>',
  ),
};
const sec = (label: string, n: string, body: string, right = "") =>
  `<section class="sec"><div class="sl"><span>${esc(label)}</span>${n ? `<span class="n">${esc(n)}</span>` : ""}${right ? `<span class="r">${right}</span>` : ""}</div>${body}</section>`;
const done = (t: string, d: string) =>
  `<div class="st"><span class="ck">${I["check"]}</span><span class="t">${esc(t)}</span>${d ? `<span class="d">${esc(d)}</span>` : ""}</div>`;
const head = (sub: string, via: string) =>
  sub || via
    ? `<header class="hd"><div class="tx">${sub ? `<div class="sub st1">${esc(sub)}</div>` : ""}</div>${via && I[via] ? `<span class="via" title="Reached by ${esc(via)}">${I[via]}</span>` : ""}</header>`
    : "";
const toolHead = (last: string) => `<div class="tl h"><span>Tool</span><span>Kind</span><span></span>${last}</div>`;
const toolRow = (t: AppRecord["tools"][number]) =>
  `<div class="tl"><span class="nm">${esc(t.name)}</span><span class="sb"><span class="k">${esc(t.kind)}</span><span class="ask">${t.ask ? "<i></i>asks first" : ""}</span><span class="c">${t.calls == null ? "" : t.calls + "<em> calls</em>"}</span></span><span class="u">${esc(t.last)}</span></div>`;
const fixCard = (r: NonNullable<AppRecord["fix"]>) =>
  `<div class="fix"><div class="tt">${esc(r.text)}</div><div class="tm">${r.steps.map((s, i) => `${i ? '<span class="ln"></span>' : ""}<div class="p"><span class="dt"></span><b>${esc(s.t)}</b><span>${esc(s.d)}</span></div>`).join("")}</div></div>`;
const skillCard = (r: AppRecord, open: boolean) => {
  const s = r.skill!;
  return `<div class="skill${open ? " open" : ""}"><div class="sh"><b>${esc(s.title)}</b><button class="ibt" data-a="skill" data-id="${esc(r.id)}" title="${open ? "Close" : "Open"}" aria-label="${open ? "Close" : "Open"}" aria-expanded="${open}">${open ? I["chevD"] : I["chevR"]}</button></div>${s.lines.map((l) => `<p>${esc(l)}</p>`).join("")}<div class="xt">${s.more.map((l) => `<p>${esc(l)}</p>`).join("")}</div></div>`;
};
const usersRow = (r: AppRecord) =>
  `<div class="use">${r.use.map((w) => `<button data-a="agent" data-id="${esc(w.id)}">${face(w, 22)}<span>${esc(w.name)}</span></button>`).join("")}</div><div class="usnote">${esc(r.usenote)}</div>`;
const vaultRow = (r: AppRecord) =>
  r.vault
    ? `<div class="vrow">${I["key"]}<span>${esc(r.vault)}</span><button data-a="vault" data-id="${esc(r.id)}">Open the Vault</button></div>`
    : "";
const miniBar = '<div class="bar"><i></i><i></i><i></i></div>';

export function recordPage(r: AppRecord, skillOpen: boolean): string {
  const asks = r.tools.filter((t) => t.ask).length;
  const tools = r.tools.length
    ? sec(
        "Tools",
        String(r.toolCount),
        toolHead('<span style="text-align:right">Calls so far</span><span style="text-align:right">Last used</span>') +
          r.tools.map(toolRow).join("") +
          (r.toolCount > r.tools.length ? `<div class="more">and ${r.toolCount - r.tools.length} more</div>` : "") +
          vaultRow(r),
        asks ? `${asks} ask first` : "",
      )
    : "";
  const routines = r.routines.length
    ? sec(
        "Routines",
        String(r.routines.length),
        r.routines
          .map(
            (x) =>
              `<div class="rt"><div><div class="nm">${esc(x.name)}</div><div class="ln">${esc(x.line)}</div><div class="ln2">${esc(x.detail)}</div>${x.ask ? '<div class="ask"><i></i>asks first, it costs money</div>' : ""}</div><div class="shot"><div class="mp">${miniBar}<div class="pg"><div class="h"></div><s style="width:80%"></s><s style="width:62%"></s></div></div></div></div>`,
          )
          .join("") + vaultRow(r),
      )
    : "";
  return `${head(r.head, r.via)}<p class="gist">${esc(r.gist)}</p>${r.steps.length ? sec("How it went", "", r.steps.map((s) => done(s.t, s.d)).join("")) : ""}${routines}${tools}${r.skill ? sec("Skill", "", skillCard(r, skillOpen)) : ""}${r.fix ? fixCard(r.fix) : ""}${r.use.length ? sec("Who may use it", "", usersRow(r)) : ""}`;
}

/** An app being learned now: a step at a time, then the tools tried. The provider moves the step; this only draws it. */
export function newPage(r: AppRecord): string {
  const L = r.learning ?? { step: 6, total: 5, tried: r.tools.length, of: r.tools.length };
  const fin = L.step >= 6,
    step = Math.min(L.step, 5),
    shown = fin ? 5 : step;
  let rows = "";
  for (let i = 1; i <= shown; i++) {
    const s = r.steps[i - 1] ?? { t: "", d: "" },
      last = !fin && i === step;
    if (last)
      rows += `<div class="st now in" data-agent="${esc(r.by.id)}" style="--p:${i === 4 ? Math.max(0.04, L.tried / Math.max(1, L.of)) : 0.5}"><span class="face">${face(r.by, 20)}</span><span class="t">${esc(s.t)}</span><span class="d">${i === 4 ? esc(L.tried + " of " + L.of) : esc(s.d)}</span></div>`;
    else rows += done(s.t, i === 4 ? `${L.of} of ${L.of} worked` : s.d);
  }
  const tried =
    step >= 3 || fin
      ? sec(
          "Tools",
          String(r.toolCount),
          `<div class="tried">${toolHead('<span style="text-align:right">Tried</span>')}${r.tools
            .map((t, i) => {
              const st =
                fin || step > 4 || (step === 4 && i < L.tried) ? "ok" : step === 4 && i === L.tried ? "run" : "wait";
              return `<div class="tl"><span class="nm">${esc(t.name)}</span><span class="sb"><span class="k">${esc(t.kind)}</span><span class="ask">${t.ask ? "<i></i>asks first" : ""}</span></span><span class="tr ${st}">${st === "ok" ? I["check"] + "Worked" : st === "run" ? "<i></i>Trying" : "Waiting"}</span></div>`;
            })
            .join("")}</div>`,
        )
      : "";
  const foot = fin
    ? `<div class="donebar"><div class="tx">${esc(r.name)} is ready<span>${r.tools.length} tools tried, ${r.tools.filter((t) => t.ask).length} of them ask first. Any agent can use it.</span></div><button class="btn pri" data-a="apps">See it in Connectors${I["arrow"]}</button></div>`
    : "";
  return `${head(fin ? r.head : `${r.by.name} is learning it now`, step >= 2 ? r.via : "")}<p class="gist">${esc(fin ? r.gist : "Nobody has built an integration for this app. An agent is learning it, one step at a time.")}</p>${sec("How it goes", "", rows)}${tried}${foot}`;
}
