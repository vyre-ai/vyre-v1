// The viewer's markup: one drawer for each kind of file, and the redraw (split from file.ts). Every value from data goes through esc().
import { actsHtml } from "./file-name.ts";
import { moveChoices } from "./file-move.ts";
import { mdHtml } from "../md.ts";
import { agentName, esc as E, face, mmss, money, scanFaces, setMarkup, w } from "./dom.ts";
import { changes, textOf, workLine } from "./file-work.ts";
import { otherHtml } from "./file-other.ts";
import { docHtml, googleLead, gridHtml } from "./file-google.ts";
import type { Block, Cell, DocxPara, SheetTab, Slide, Suggestion } from "./types.ts";
import { COLS, IMG_FALLBACK } from "./file-types.ts";
import type { SgState, FileScope } from "./file-types.ts";

export function drawFile(k: FileScope, hooks: { bindImage(): void; bindFrame(): void }): void {
  const { f, s, root } = k;
  if (!f || !s || !root) return;
  const F = f;
  const S = s;
  const R = root;
  const st = (n: number): SgState | undefined => S.sg[n];
  const openSg = (): Suggestion[] => F.sg.filter((g) => st(g.n) === "open");
  const lvl = (): number => {
    const v = S.look != null ? S.vers.find((x) => x.n === S.look) : S.vers[0];
    return v?.lvl ? v.lvl : 3;
  };

  const tracked = (text: string): { h: string; rows: number[] } => {
    const rows: number[] = [];
    const h = String(text)
      .split(/(\{\{\d+\}\})/)
      .map((p) => {
        const m = /^\{\{(\d+)\}\}$/.exec(p);
        if (!m) return E(p);
        const n = +(m[1] ?? 0);
        const g = F.sg.find((x) => x.n === n);
        if (!g) return "";
        rows.push(n);
        const v = st(n);
        if (v === "open") return (g.from ? `<del>${E(g.from)}</del>` : "") + (g.to ? `<ins>${E(g.to)}</ins>` : "");
        return E(v === "accepted" ? g.to : g.from);
      })
      .join("");
    return { h, rows };
  };
  const sgRow = (n: number): string => {
    const g = F.sg.find((x) => x.n === n);
    if (!g) return "";
    const v = st(n);
    if (v === "open")
      return `<div class="sg rise" data-n="${n}"><span class="sgf">${face(g.agent, 16)}</span><span class="sgt"><b>${E(agentName(g.agent))}</b> ${E(g.why)}</span><span class="sga">${w("accept", "Accept", `data-n="${n}"`)}${w("leave", "Leave", `data-n="${n}"`, "q")}</span></div>`;
    return `<div class="sg done"><span class="sgf"></span><span class="sgt grey">${v === "accepted" ? "Accepted." : "Left as it is."}</span><span class="sga">${w("undo", "Undo", `data-n="${n}"`, "q")}</span></div>`;
  };
  const rowsFor = (ns: number[]): string =>
    ns
      .filter((n) => !S.shown.has(n))
      .map((n) => {
        S.shown.add(n);
        return sgRow(n);
      })
      .join("");
  const blk = (tag: string, text: string, cls = ""): string => {
    const t = tracked(text);
    return `<${tag}${cls ? ` class="${cls}"` : ""}>${t.h}</${tag}>${rowsFor(t.rows)}`;
  };
  const allRows = (): string => F.sg.map((g) => rowsFor([g.n])).join("");

  /* ---------- the head ---------- */
  const agoW = (a: string): string => (/^(Yesterday|Today)$/.test(a) ? a.toLowerCase() : /^((Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\d+ [A-Z]/.test(a) ? "on " + a : a);
  const whoWord = (who: string): string => (who === "jordan" ? "You" : /^(usr|svc)_/.test(who) ? E(agentName(who)) : w("agent", E(agentName(who)), `data-id="${E(who)}"`, "q"));
  const sgCount = (): string => {
    if (!F.sg.length) return "";
    const o = openSg();
    const first = o[0];
    if (!first) return "Nothing waits on you here.";
    return `<span class="sgc">${o.length} suggestion${o.length > 1 ? "s" : ""} from ${w("agent", E(agentName(first.agent)), `data-id="${E(first.agent)}"`, "q")}.</span>`;
  };
  /** the words being changed began from a version that is no longer the newest */
  const moved = (): boolean => (S.editing !== undefined && !!F.edit && F.edit.base !== S.editBase) || (S.cells !== undefined && !!F.cells && F.cells.base !== S.cells) || (S.office !== undefined && !!F.office && F.office.base !== S.office);
  const placeChoices = (): string => S.moveto !== undefined ? moveChoices(S.moveto) : `<div class="ch rise"><button class="co" data-a="placego"><span class="cl">Open ${E(F.place)}<i>Go to the ${F.folder ? "folder" : "project"} this file lives in</i></span></button>
  ${F.readOnly ? "" : `<button class="co" data-a="moveask"><span class="cl">Move it somewhere else<i>Say where, and it goes there</i></span></button>`}
  <button class="co" data-a="shareask"><span class="cl">Share it<i>Choose who can see it</i></span></button></div>`;
  /** A real sheet takes the whole window: its name is in the title bar already, and what is left to say is one quiet line. */
  const grid = F.kind === "sheet" && F.sheet?.real === true;
  const head = (note = ""): string => {
    const v0 = S.vers[0];
    // a name, a face and a date; the version, the place and what waits on you are each one press
    const by = v0 ? `<span class="by">${face(v0.who, 20)}${whoWord(v0.who)}</span><span class="tn">${E(v0.ago)}</span>` : "";
    return `<h1 class="hs"><span class="fn">${E(F.name)}</span></h1>
  <p class="sub meta">${by}${w("vers", "Version " + (v0?.n ?? 1))}<span>in ${w("place", E(F.place))}</span>${sgCount()}${note ? `<span class="ld">${note}</span>` : ""}</p>${actsHtml(S.naming, F.readOnly, S.editing !== undefined || S.cells !== undefined || S.office !== undefined ? (moved() ? "moved" : "open") : F.edit || F.cells || F.office ? "offered" : undefined)}${S.popen ? placeChoices() : ""}`;
  };
  const versions = (): string => {
    if (!S.vopen) return "";
    const show = S.older ? S.vers : S.vers.slice(0, 5);
    return `<div class="vl rise"><ul>${show
      .map(
        (v, i) => `<li class="vr${S.look === v.n ? " on" : ""}"><span class="vn tn">Version ${v.n}</span><span class="vw">${v.who === "jordan" ? "You" : E(agentName(v.who))}, ${E(v.ago)}. ${E(v.note)}.</span>
    <span class="va">${i === 0 && S.look == null ? '<span class="grey">This is the one you see</span>' : (S.look === v.n ? '<span class="grey">Looking at it</span>' : w("look", "Look at it", `data-n="${v.n}"`)) + (i === 0 ? "" : w("restore", "Bring it back", `data-n="${v.n}"`))}</span></li>`,
      )
      .join("")}</ul>
    ${S.vers.length > 5 && !S.older ? `<div class="more grey">${w("older", S.vers.length - 5 + " older versions", "", "q")}</div>` : ""}</div>`;
  };
  const lookBanner = (): string => {
    if (S.look == null) return "";
    const v = S.vers.find((x) => x.n === S.look);
    if (!v) return "";
    return `<div class="lk rise">You are looking at version ${v.n}, by ${v.who === "jordan" ? "you" : E(agentName(v.who))}, ${E(agoW(v.ago))}. ${E(v.note)}. ${w("restore", "Bring it back", `data-n="${v.n}"`)} or ${w("now", "go back to now")}.${F.blocksAt ? "" : ' <span class="grey">Older text is not drawn for this file.</span>'}</div>`;
  };

  /* ---------- kinds ---------- */
  const docHTML = (blocks: Block[]): string => `<div class="doc">${blocks.map(([t, x]) => blk(t, x, t === "p" ? "" : t)).join("")}</div>`;
  const kindDoc = (): string => {
    if (F.google?.lines) return docHtml(F.google.lines, F.google.edit && S.look == null);
    if (F.md !== undefined) return `<div class="doc md">${mdHtml(F.md)}</div>`;
    const blocks = F.blocksAt ? (F.blocksAt[lvl()] ?? F.blocksAt[3] ?? []) : (F.blocks ?? []);
    const places = F.places
      ? `<section class="pls"><h2 class="h2">It shows in ${F.places.length === 6 ? "six" : F.places.length} places.</h2><div class="pl">${F.places
          .map(([n, v]) => {
            const t = tracked(v);
            return `<div class="pr"><span class="pn">${w("placeopen", E(n), `data-id="${E(n)}"`, "q")}</span><span class="pv">${t.h}</span></div>${rowsFor(t.rows)}`;
          })
          .join("")}</div></section>`
      : "";
    return docHTML(blocks) + places;
  };

  const paper = (inner: string, label: string): string => `<figure class="paper"><div class="pp">${inner}</div><figcaption class="grey sm">${E(label)}</figcaption></figure>`;
  const kindPdf = (): string => {
    const P = F.pdf;
    if (!P) return F.docx ? kindDocx() : "";
    const total = P.invoices.reduce((a, r) => a + r.amount, 0);
    const sum = `<div class="ph">${E(P.title)}</div><div class="pk">${E(P.sub)}</div>${P.invoices
      .map((r, i) => `<div class="pl2"><span class="tn grey">${i + 1}</span><span>${E(r.client)}</span><span class="tn">${money(r.amount)}</span></div>`)
      .join("")}<div class="pl2 tot"><span></span><span>Total, ${P.invoices.length} invoices</span><span class="tn">${money(total)}</span></div>`;
    const inv = (i: number): { h: string; rows: number[] } => {
      const r = P.invoices[i];
      if (!r) return { h: "", rows: [] };
      const t = tracked(P.footer);
      return {
        h: `<div class="ph">Invoice ${1040 + i + 1}</div><div class="pk">${E(r.client)}. December 2026.</div><div class="pl2"><span></span><span>${E(r.line)}</span><span class="tn">${money(r.amount)}</span></div><div class="pl2 tot"><span></span><span>Due</span><span class="tn">${money(r.amount)}</span></div><div class="pf">${t.h}</div>`,
        rows: t.rows,
      };
    };
    const shownCount = S.more ? P.invoices.length : 2;
    let out = paper(sum, `Page 1 of ${P.pages}`);
    for (let i = 0; i < shownCount; i++) {
      const v = inv(i);
      out += paper(v.h, `Page ${i + 2} of ${P.pages}`) + rowsFor(v.rows);
    }
    out += S.more ? "" : `<div class="more grey">${w("morepages", P.invoices.length - 2 + " more pages, one invoice each", "", "q")}</div>`;
    return `<div class="papers">${out}</div>`;
  };

  const kindDocx = (): string => {
    const pages: DocxPara[][] = F.docx ?? [];
    return `<div class="pages">${pages
      .map(
        (pg, i) => `<div class="pgx"><div class="pgb">${pg
          .map((p) => {
            const tr = tracked(p.text);
            return `<div class="pb"><${p.tag}${p.tag === "p" ? "" : ` class="${p.tag}"`}>${tr.h}</${p.tag}>${rowsFor(tr.rows)}${p.note ? `<aside class="mn">${face(p.note.agent, 16)}<span><b>${E(agentName(p.note.agent))}</b> ${E(p.note.text)}</span></aside>` : ""}</div>`;
          })
          .join("")}</div><div class="pcap grey sm">Page ${i + 1} of ${pages.length}</div></div>`,
      )
      .join("")}</div>`;
  };

  const slides = (): Slide[] => F.slides ?? [];
  const slideHTML = (i: number): string => {
    const sl = slides()[i];
    if (!sl) return "";
    return `<div class="sl"><div class="sli${sl.title ? " ti" : ""}"><div class="st">${E(sl.t)}</div>${sl.b
      .map((l) => `<div class="sb">${tracked(l).h}</div>`)
      .join("")}</div></div>`;
  };
  const kindPptx = (): string => {
    // a newer version may have fewer slides than the one that was showing
    if (!slides()[S.slide]) S.slide = 0;
    const i = S.slide;
    const sl = slides()[i];
    if (!sl) return "";
    const rows = [...new Set(sl.b.join(" ").match(/\{\{\d+\}\}/g) ?? [])].map((m) => +m.replace(/\D/g, ""));
    return `<div class="deck"><div class="fs">${slides()
      .map(
        (_, k) => `<button class="th${k === i ? " on" : ""}" data-a="slide" data-n="${k}" aria-label="Slide ${k + 1}"${k === i ? ' aria-current="true"' : ""}><span class="tnum tn">${k + 1}</span><span class="tth">${slideHTML(k).replace(/\{\{\d+\}\}/g, "")}</span></button>`,
      )
      .join("")}</div>
    <div class="big"><div class="bs">${slideHTML(i)}</div><p class="grey sm bn">${E(sl.note)}</p>${rowsFor(rows)}</div></div>`;
  };

  const lineAt = (L: [number, string, string][], t: number): number => {
    let k = 0;
    L.forEach((l, i) => {
      if (t >= l[0]) k = i;
    });
    return k;
  };
  const frameSVG = (): string =>
    `<svg viewBox="0 0 640 360" class="vsvg" aria-hidden="true"><rect width="640" height="360" class="vbg"/><rect x="28" y="28" width="286" height="304" rx="10" class="vp1"/><rect x="326" y="28" width="286" height="304" rx="10" class="vp2"/>
  <circle cx="171" cy="140" r="46" class="vh"/><path d="M92 300c0-52 36-80 79-80s79 28 79 80z" class="vh"/><circle cx="469" cy="140" r="46" class="vh"/><path d="M390 300c0-52 36-80 79-80s79 28 79 80z" class="vh"/></svg>`;
  const transcript = (): string => {
    const M = F.media;
    if (!M) return "";
    const k = lineAt(M.lines, S.t);
    return `<div class="tr" data-tr>${M.lines
      .map((l, i) => {
        const tr = tracked(l[2]);
        return `<div class="tl${k === i ? " act" : ""}" role="button" tabindex="0"${k === i ? ' aria-current="true"' : ""} data-a="jump" data-t="${l[0]}" data-i="${i}"><span class="tt tn">${mmss(l[0])}</span><span class="ts">${E(l[1])}</span><span class="tx">${tr.h}</span></div>${rowsFor(tr.rows)}`;
      })
      .join("")}</div>`;
  };
  const kindVideo = (): string => {
    const M = F.media;
    if (!M) return "";
    return `<div class="av"><div class="vside"><div class="vfr">${frameSVG()}<span class="vlab l1">${E(M.names?.[0] ?? "")}</span><span class="vlab l2">${E(M.names?.[1] ?? "")}</span></div>
  <div class="ctl"><span role="button" tabindex="0" class="w" data-a="play">${S.playing ? "Pause" : "Play"}</span><span class="tn grey"><span data-tm>${mmss(S.t)}</span> of ${mmss(M.len)}</span></div>
  <div class="trk" data-trk="${M.len}"><span class="trf" data-trf style="width:${((S.t / M.len) * 100).toFixed(2)}%"></span></div></div>${transcript()}</div>`;
  };
  const bars = Array.from({ length: 64 }, (_, i) => Math.round(8 + 38 * Math.abs(Math.sin(i * 0.61) * Math.cos(i * 0.19 + 1)) + 6 * Math.abs(Math.sin(i * 2.3))));
  const kindAudio = (): string => {
    const M = F.media;
    if (!M) return "";
    return `<div class="av vm"><div class="vside"><div class="wave" data-trk="${M.len}">${bars
      .map((h, i) => `<span class="bar${i / bars.length <= S.t / M.len ? " pl" : ""}" style="height:${h}px"></span>`)
      .join("")}</div>
  <div class="ctl"><span role="button" tabindex="0" class="w" data-a="play">${S.playing ? "Pause" : "Play"}</span><span class="tn grey"><span data-tm>${mmss(S.t)}</span> of ${mmss(M.len)}</span></div></div>${transcript()}</div>`;
  };

  const kindCode = (): string =>
    `<div class="code">${(F.code ?? [])
      .map((ln, i) => {
        const tr = tracked(ln);
        const cm = /^\s*\/\//.test(ln);
        return `<div class="cd"><span class="ln tn">${i + 1}</span><code class="${cm ? "cm" : ""}">${tr.h || " "}</code></div>${rowsFor(tr.rows)}`;
      })
      .join("")}</div>`;

  const sheetTabs = (): SheetTab[] => {
    const sh = F.sheet;
    if (!sh) return [];
    return st(1) === "accepted" && sh.accepted ? sh.accepted : sh.tabs;
  };
  const subst = (v: string): string =>
    v.replace(/\{\{(\d+)\}\}/g, (_m, d: string) => {
      const g = F.sg.find((x) => x.n === +d);
      return g ? (st(g.n) === "accepted" ? (g.to ?? "") : (g.from ?? "")) : "";
    });
  const numeric = F.id === "plans27";
  const kindSheet = (): string => {
    if (F.sheet?.real) return gridHtml(F);
    const tabs = sheetTabs();
    const tb = tabs[Math.min(S.tab, tabs.length - 1)];
    if (!tb) return "";
    const c = S.cell && S.cell.tab === S.tab ? S.cell : null;
    const tabWords =
      tabs.length > 1
        ? `<p class="tabs">Sheets: ${tabs
            .map((t, i) => w("tab", E(t.name), `data-n="${i}"`, i === S.tab ? "on" : ""))
            .reduce((a, x, i, arr) => a + (i === 0 ? "" : i === arr.length - 1 ? " and " : ", ") + x, "")}.</p>`
        : `<p class="tabs grey">One sheet, ${tb.rows.length} rows. The top row stays in view as you scroll.</p>`;
    let say = "Press any cell and it says how it was made.";
    if (c) {
      const cell = tb.rows[c.r]?.[c.c];
      if (cell) say = `${COLS[c.c] ?? ""}${c.r + 2} is ${E(subst(cell.v) || "empty")}. ${E(cell.f || "Nothing is in it.")}`;
    }
    const g =
      '<table class="sh"><thead><tr><th class="rn"></th>' + tb.head.map((_, i) => `<th class="lt">${COLS[i] ?? ""}</th>`).join("") + '</tr><tr class="hr"><th class="rn tn">1</th>' +
      tb.head.map((h, i) => `<th class="hd${i && numeric ? " num" : ""}">${E(h)}</th>`).join("") + "</tr></thead><tbody>" +
      tb.rows
        .map(
          (r, ri) =>
            `<tr><th class="rn tn">${ri + 2}</th>` +
            r
              .map((cell: Cell, ci) => {
                const t = tracked(cell.v);
                const sel = c && c.r === ri && c.c === ci;
                return `<td class="${sel ? "sel " : ""}${ci && numeric ? "num " : ""}${ri === tb.rows.length - 1 && numeric ? "tot" : ""}" tabindex="${sel || (!c && !ri && !ci) ? 0 : -1}" data-a="cell" data-r="${ri}" data-c="${ci}">${t.h}</td>`;
              })
              .join("") +
            "</tr>",
        )
        .join("") + "</tbody></table>";
    return `<div class="sheet">${tabWords}<p class="say sm grey" role="status" data-say>${say}</p><div class="gw">${g}</div></div>`;
  };

  const IMG = F.image ?? { ...IMG_FALLBACK, src: "", crop: undefined };
  const natH = (): number => (S.cropped && IMG.crop ? IMG.crop.h : IMG.h || IMG_FALLBACK.h);
  const pct = (): number => {
    const b = R.querySelector<HTMLElement>(".im");
    const r = b ? b.getBoundingClientRect() : { width: 800, height: 500 };
    return Math.round(Math.min(r.width / (IMG.w || IMG_FALLBACK.w), r.height / natH()) * S.zoom * 100);
  };
  const kindImage = (): string =>
    `<div class="imgk"><p class="zline grey" data-zl ${IMG.w ? "" : "hidden"}><span data-full>${S.cropped ? `Cropped to ${IMG.w} by ${natH()}.` : `Full size is ${IMG.w} by ${IMG.h}.`}</span> Showing it at <span class="zp tn" data-zp>${pct()}</span>%. ${w("zoomto", "Fit", 'data-z="fit"', S.zoom === 1 && S.fitMode ? "on" : "")}, ${w("zoomto", "100%", 'data-z="100"')} or ${w("zoomto", "200%", 'data-z="200"')}. Zoom with the wheel or two fingers, move it by dragging.</p>
  <div class="im" data-im><div class="imw" data-imw><div class="hsvg" data-pic></div></div></div></div>`;

  const kindHtml = (): string => `<div class="hfx"><div class="hfx-in" data-frame></div></div>`;

  const kindOther = (): string => otherHtml(F);

  const KIND: Record<string, () => string> = { doc: kindDoc, pdf: kindPdf, docx: kindDocx, pptx: kindPptx, video: kindVideo, audio: kindAudio, code: kindCode, sheet: kindSheet, image: kindImage, html: kindHtml, other: kindOther };
  const lead = (): string => {
    if (F.google) return googleLead(F);
    if (F.kind === "sheet" && F.sheet?.real) return E(F.lead ?? "");
    switch (F.kind) {
      case "pdf":
      case "video":
      case "audio":
        return E(F.lead ?? "");
      case "pptx":
        return F.lead ? E(F.lead) : `${slides().length} slides. Slide ${S.slide + 1} is showing, with what to say under it.`;
      case "docx":
        return `${(F.docx ?? []).length} pages, with notes from the agents in the margin.`;
      case "code":
        return F.lead ? `${E(F.lead)} ${w("run", "Run it")}.` : "";
      default:
        return "";
    }
  };

  /* ---------- draw ---------- */
  const scTop = R.querySelector<HTMLElement>(".sc")?.scrollTop ?? 0;
  const keep = R.querySelector<HTMLElement>("[data-tr]")?.scrollTop ?? 0;
  S.shown = new Set();
  // what the agent changed stands where the text was, old and new, until it is kept or undone
  const now = textOf(F);
  const redline = S.work?.changed && S.look == null && (F.kind === "doc" || F.kind === "code") && now !== null;
  // the first line end after the tag is the reader's to drop, so one is given to it
  const body = S.office !== undefined ? `<div class="xo" data-office data-edit tabindex="-1"></div>${moved() ? `<p class="fed-k">Somebody saved this after you started. Theirs:</p>${(KIND[F.kind] ?? kindOther)()}` : ""}` : S.cells !== undefined ? `<div class="xg" data-grid data-edit tabindex="-1"></div>${moved() ? `<p class="fed-k">Somebody saved this after you started. Theirs:</p>${kindSheet()}` : ""}` : S.editing !== undefined ? `<textarea class="fed${F.kind === "code" ? " mono" : ""}" data-edit aria-label="Words of ${E(F.name)}">\n${E(S.editing)}</textarea>${moved() ? `<p class="fed-k">Somebody saved this after you started. Theirs:</p><pre class="fed-theirs${F.kind === "code" ? " mono" : ""}" data-theirs>${E(F.edit!.text)}</pre>` : ""}` : redline ? changes(S.work!.work.before, now, S.work!.work.agentId) : (KIND[F.kind] ?? kindOther)();
  const working = S.work ? workLine(S.work.work, S.work.changed, S.work.said) : "";
  // the editor shows the page or slide as it is, so the line about what is not shown would be wrong while it is open
  const ld = S.office !== undefined ? "" : lead();
  const rest = S.cells === undefined && (F.kind === "sheet" || F.kind === "image") ? allRows() : "";
  setMarkup(R, `<div class="sc${F.kind === "sheet" ? " fit" : ""}${grid ? " grid" : ""}"><div class="col k-${E(F.kind)}">${grid ? head(ld) : head()}${working}${ld && !grid ? `<p class="ld grey">${ld}</p>` : ""}${versions()}${lookBanner()}<div class="bodyk">${body}</div>${rest ? `<div class="sgs">${rest}</div>` : ""}<div class="pad"></div></div></div>
    <div class="cmp"><div class="cc">${S.note ? `<p class="nt grey sm rise">${E(S.note)}${S.sent ? ` ${w("chat", "Open the chat")}` : ""}</p>` : ""}</div></div>`);
  R.dataset["ready"] = "1";
  if (S.naming !== undefined) R.querySelector<HTMLElement>("[data-rename]")?.focus({ preventScroll: true });
  const sc = R.querySelector<HTMLElement>(".sc");
  if (sc) sc.scrollTop = scTop;
  const tr = R.querySelector<HTMLElement>("[data-tr]");
  if (tr) {
    tr.scrollTop = keep;
    const a = tr.querySelector<HTMLElement>(".act");
    if (a && !keep && a.offsetTop + a.offsetHeight > tr.clientHeight) tr.scrollTop = a.offsetTop - 80;
  }
  if (S.reveal && sc) {
    const o = R.querySelector(S.reveal);
    S.reveal = null;
    if (o) {
      const r = o.getBoundingClientRect();
      const b = sc.getBoundingClientRect();
      if (r.bottom > b.bottom - 90) sc.scrollTop += r.top - b.top - 160;
    }
  }
  scanFaces(R);
  hooks.bindImage();
  hooks.bindFrame();
}

