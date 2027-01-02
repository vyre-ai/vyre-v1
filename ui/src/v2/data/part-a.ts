// The data surface, part A: see index.ts. Its functions share one Scope per mount and reach the other parts through Scope.f.
import { CastName, castName } from "../cast.ts";
import { compareCells } from "../table/columns.ts";
import { NO_TABLE, type Scope } from "./scope.ts";
import type { ColumnAsk, Resolved, XCDef } from "./fns.ts";
import type { Clause, Col, DRow, EditLike, MenuState, Opts, Sp, Store, TState, Table } from "./types.ts";
import { CHEV, E, MON, NAMES, P, SEARCH, TICK, WD, XI, addDays, dnum, dow, face, fdate, money, nf } from "./format.ts";
import type { Cell, ColType, Row, TableDef } from "./queries.ts";

export function installA(Z: Scope): void {
  const { TABLES, PLANS, LOADED, CHG } = Z;
  const V = Z.v;
  const TB = (id: string): Table => TABLES[id] ?? NO_TABLE;
  const frel = (iso: string): string => {
    const d = Math.round(dnum(V.TODAY) - dnum(iso));
    if (d <= 0) return "Today";
    if (d === 1) return "Yesterday";
    if (d < 14) return `${d} days ago`;
    if (d < 60) return `${Math.round(d / 7)} weeks ago`;
    return `${Math.round(d / 30)} months ago`;
  };
  const firstId = (): string => Object.keys(TABLES)[0] ?? "customers";
  const chgLine = (i: number) => {
    const rs = CHG[i];
    if (!rs) return "";
    const by: Record<string, number> = {};
    rs.forEach((r) => {
      by[r[0]] = (by[r[0]] || 0) + 1;
    });
    const top = Object.keys(by).sort((a, b) => (by[b] ?? 0) - (by[a] ?? 0))[0] ?? "";
    return `${rs.length} changes this week, ${by[top]} by ${NAMES[top]}`;
  };
  function changesHtml(i: number) {
    const t = ST.mounts,
      rs = CHG[i];
    if (!rs) return "";
    const lim = t.more[i] ? rs.length : 5;
    return `<div class="dt-chs">${rs
      .slice(0, lim)
      .map((r, ri) => {
        const key = i + ":" + ri,
          see = t.see[key],
          back = t.back[key];
        return `<div class="dt-cr"><span class="dt-cw">${face(r[0], 24, "resting")}</span><span class="dt-ct"><b>${NAMES[r[0]]} ${r[1]} ${E(r[2])}</b><span>${E(r[4])}, in ${E(r[3])}</span></span>${back ? "" : `<span class="dt-ca"><button data-a="csee" data-k="${key}">${see ? "Hide the change" : "See what changed"}</button><button data-a="cback" data-k="${key}">Bring it back</button></span>`}${back ? `<p class="dt-bk">Brought back. The newer version stays in the history. <button class="dt-lk" data-a="cundo" data-k="${key}">Undo</button></p>` : ""}${see && !back ? `<div class="dt-df"><p>${E(r[5])}</p><div><i>Before</i><span>${E(r[6])}</span></div><div><i>Now</i><span>${E(r[7])}</span></div></div>` : ""}</div>`;
      })
      .join(
        "",
      )}${rs.length > lim ? `<div class="dt-gm"><button data-a="cmore" data-i="${i}">Show ${rs.length - lim} more</button></div>` : ""}</div>`;
  }
  const ASK_TEXT = "Our customers, their plan, and when we last spoke";

  /* ---------- types, filters, columns made by asking ---------- */
  const COLTY: Record<string, ColType> = {
    plan: "enum",
    owner: "enum",
    stage: "enum",
    status: "enum",
    source: "enum",
    seats: "num",
    amount: "num",
    price: "num",
    customers: "num",
    rating: "num",
    spoke: "ago",
    issued: "ago",
    date: "ago",
    renew: "ahead",
    close: "ahead",
  };
  const dAgo = (iso: string) => Math.round(dnum(V.TODAY) - dnum(iso));
  const priceOf = (p: Cell) => (PLANS.find((x) => x[0] === p) || [0, 0])[1];
  const XC: Record<string, XCDef> = {
    dsince: {
      t: "Days since spoke",
      w: "116px",
      num: 1,
      ty: "num",
      val: (r: Row) => dAgo(String(r.spoke)),
      formula: "Today minus Last spoke, counted in days.",
      by: "mira",
      only: "customers",
    },
    yearly: {
      t: "Yearly value",
      w: "108px",
      num: 1,
      money: 1,
      ty: "num",
      val: (r: Row) => Number(r.seats) * priceOf(r.plan) * 12,
      formula: "Seats times the plan’s price a seat, times 12.",
      by: "sage",
      only: "customers",
    },
    torenew: {
      t: "Days to renew",
      w: "108px",
      num: 1,
      ty: "num",
      val: (r: Row) => -dAgo(String(r.renew)),
      formula: "Renewal date minus today, counted in days.",
      by: "mira",
      only: "customers",
    },
    mrr: {
      t: "MRR",
      w: "96px",
      num: 1,
      money: 1,
      ty: "num",
      src: "Stripe",
      fresh: "current, 1 min ago",
      val: (r: Row) => (r.stage === "Won" ? Number(r.seats) * 29 : null),
      formula: "Matched by company in Stripe. Blank until the company has a subscription.",
      by: "rook",
      only: "deals",
    },
  };

  const DNCWHY: Record<string, string> = {
    Unsubscribed: "Used the unsubscribe link in an email.",
    "Asked by mail": "Wrote back and asked not to be contacted.",
    "Legal hold": "A legal hold covers this person. Nothing may be sent.",
    "Bounced twice": "The address bounced twice, so nothing more is sent to it.",
  };

  Object.assign(COLTY, { why: "enum", added: "ago", last: "ago" });

  const xcol = (k: string): Col => (XC[k] ? Object.assign({ k }, XC[k]) : (CUSTOM[k] ?? { k, t: k, w: "96px" }));
  const colsOf = (id: string, sp: Sp): Col[] => TB(id).cols.concat(sp.x.map(xcol));
  const cval = (c: Col, r: Row): Cell => (c.val ? c.val(r) : r[c.k]);
  const ALIAS: Record<string, string> = {
    "last spoke": "spoke",
    spoke: "spoke",
    spoken: "spoke",
    renews: "renew",
    renewal: "renew",
    renew: "renew",
    closes: "close",
    close: "close",
    "days since spoke": "dsince",
    "days since we last spoke": "dsince",
  };
  const LANES: Record<string, string[]> = {
    plan: ["Starter", "Team", "Business"],
    stage: ["Talking", "Proposal", "Contract", "Won", "Found", "Emailed", "Replied", "Interested", "Booked", "Not now"],
  };
  const distinct = (s: TState, k: string): string[] => {
    const set = [...new Set(s.rows.map((r) => String(r[k])))];
    const o = LANES[k];
    return o ? o.filter((x) => set.includes(x)) : set.sort();
  };
  const test = (c: Col, cl: Clause, r: Row): boolean => {
    const v = cval(c, r);
    if (c.ty === "enum") return (String(v) === String(cl.v)) === (cl.op === "is");
    if (v == null) return false;
    if (c.ty === "num") return cl.op === "over" ? Number(v) > Number(cl.v) : Number(v) < Number(cl.v);
    const d = c.ty === "ago" ? dAgo(String(v)) : -dAgo(String(v));
    if (c.ty === "ago") return cl.op === "over" ? d > Number(cl.v) : d <= Number(cl.v);
    return cl.op === "within" ? d >= 0 && d <= Number(cl.v) : d > Number(cl.v);
  };
  const OPS: Record<string, Array<[string, string]>> = {
    enum: [
      ["is", "is"],
      ["is not", "is not"],
    ],
    num: [
      ["over", "over"],
      ["under", "under"],
    ],
    ago: [
      ["over", "over"],
      ["within", "within the last"],
    ],
    ahead: [
      ["within", "within"],
      ["after", "after"],
    ],
  };
  const opLabel = (c: Col, cl: Clause) =>
    ((OPS[c.ty ?? ""] ?? []).find((x) => x[0] === cl.op) ?? OPS[c.ty ?? ""]?.[0] ?? ["", ""])[1];
  const valLabel = (c: Col, cl: Clause): string =>
    c.ty === "enum"
      ? String(cl.v)
      : c.ty === "num"
        ? c.money
          ? money(cl.v)
          : String(cl.v)
        : c.ty === "ago" && cl.op === "over"
          ? `${cl.v} days ago`
          : `${cl.v} days`;
  const PRESETS: Record<string, number[]> = {
    num: [1, 5, 10, 25, 50, 100],
    money: [500, 5000, 10000, 25000],
    days: [7, 14, 30, 60, 90],
  };
  const presets = (c: Col): number[] =>
    c.ty === "num" ? (c.money ? (PRESETS.money ?? []) : (PRESETS.num ?? [])) : (PRESETS.days ?? []);
  const defClause = (c: Col, s: TState): Clause =>
    c.ty === "enum"
      ? { k: c.k, op: "is", v: distinct(s, c.k)[0] ?? "" }
      : { k: c.k, op: OPS[c.ty ?? ""]?.[0]?.[0] ?? "over", v: c.ty === "num" ? (presets(c)[2] ?? 0) : 30 };

  function parseFilter(id: string, s: TState, sp: Sp, text: string): Clause[] | null {
    const cols = colsOf(id, sp).filter((c) => c.ty),
      out = [];
    for (const p of text
      .split(/\s+and\s+/i)
      .map((x) => x.trim())
      .filter(Boolean)) {
      const m = p.match(
        /^(.+?)\s+(is not|isn'?t|is|are|over|more than|older than|under|less than|fewer than|within the last|within|in the last|in the next|in|after)\s+(.+)$/i,
      );
      if (!m) return null;
      const name = (m[1] ?? "").toLowerCase().replace(/^(the|their)\s+/, ""),
        w = (m[2] ?? "").toLowerCase(),
        val = (m[3] ?? "").trim();
      const c =
        cols.find((x) => x.t.toLowerCase() === name || x.k === name || ALIAS[name] === x.k) ||
        cols.find((x) => x.t.toLowerCase().startsWith(name));
      if (!c) return null;
      if (c.ty === "enum") {
        if (!/^(is|are|is not|isnt|isn't)$/.test(w)) return null;
        const want = val.toLowerCase().replace(/\s+plans?$/, ""),
          hit = distinct(s, c.k).find((x) => x.toLowerCase() === want);
        if (!hit) return null;
        out.push({ k: c.k, op: /not|n'?t/.test(w) ? "is not" : "is", v: hit });
      } else {
        const n = parseInt((val.match(/\d[\d,]*/) || [""])[0].replace(/,/g, ""), 10);
        if (isNaN(n)) return null;
        let op;
        if (c.ty === "num")
          op = /^(over|more than)$/.test(w) ? "over" : /^(under|less than|fewer than)$/.test(w) ? "under" : null;
        else if (c.ty === "ago")
          op = /^(over|more than|older than)$/.test(w)
            ? "over"
            : /^(under|less than|within|within the last|in the last|in)$/.test(w)
              ? "within"
              : null;
        else
          op = /^(within|in|in the next|under|less than)$/.test(w)
            ? "within"
            : /^(after|over|more than)$/.test(w)
              ? "after"
              : null;
        if (!op) return null;
        out.push({ k: c.k, op, v: n });
      }
    }
    return out.length ? out : null;
  }
  /* "add a column: ..." returns { k } or { msg } */
  function parseColumn(id: string, text: string): ColumnAsk {
    const m = text.match(/^(?:add|show|make)\s+(?:a\s+|the\s+)?(?:new\s+)?column\b\s*:?\s*(.*)$/i);
    if (!m) return null;
    const t = (m[1] ?? "").toLowerCase();
    const k = /days?\s+since|since\s+(we|last)|last\s+(spoke|talked|contact)/.test(t)
      ? "dsince"
      : /year|annual|arr\b/.test(t)
        ? "yearly"
        : /renew/.test(t)
          ? "torenew"
          : /mrr|stripe|recurring/.test(t)
            ? "mrr"
            : "";
    if (k && XC[k]?.only === id) return { k };
    const have = Object.keys(XC)
      .filter((x) => XC[x]?.only === id)
      .map((x) => XC[x]?.t ?? x);
    return {
      msg: have.length
        ? `${castName("mira")} can add ${have.join(", ")} to ${TB(id).name}. Try one of those.`
        : `Nothing to add to ${TB(id).name} by asking yet.`,
    };
  }

  /* ---------- state ---------- */
  const ST: Store = {
    tables: { draft: "", plan: false, made: false },
    mounts: { draft: "", sent: "", chg: -1, more: {}, see: {}, back: {} },
    t: {},
  };
  const newSp = (): Sp => ({ f: [], g: "", x: [] });
  const TS = (id: string): TState => {
    const have = ST.t[id];
    if (have) return have;
    const c = TB(id);
    const s: TState = (ST.t[id] = {
      rows: (LOADED[id]?.rows ?? []).map((x, i) => ({ ...x, _i: i })),
      sort: [c.sort[0], c.sort[1]],
      view: "table",
      sp: { table: newSp(), board: newSp(), cards: newSp() },
      views: [],
      find: "",
      shown: 40,
      edit: null,
      saved: "",
      undo: null,
      where: false,
      moved: false,
      tried: "",
      menu: null,
      sel: new Set(),
      bdraft: "",
      fx: "",
      saving: null,
      gshow: {},
      gcol: {},
      tot: [c.tot[0], c.tot[1]],
      open: null,
      held: false,
      heldOpen: -1,
      addd: "",
      cur: null,
      blk: null,
      anchor: null,
      hist: {},
      ag: {},
      fsave: null,
      clash: null,
      fresh: new Set(),
      nrv: "",
      newcol: null,
      histOpen: null,
      fill: null,
      pend: null,
      order: [],
      tick: 0,
      cols: null,
      prov: null,
      hm: null,
    });
    if (id === "notes") s.view = "cards";
    if (id === "customers") {
      s.views.push({ key: "v1", name: "Quiet Team accounts" });
      s.sp.v1 = { f: c.demo.f.map((x) => Object.assign({}, x)), g: "owner", x: ["dsince"] };
    }
    return s;
  };
  const SP = (s: TState) => s.sp[s.view] || (s.sp[s.view] = newSp());
  const isTableKind = (s: TState) => s.view !== "board" && s.view !== "cards";

  /* ---------- table helpers ---------- */
  const cell = (c: Col, r: DRow) => {
    const v = cval(c, r);
    if (v == null) return c.custom ? "" : "-";
    if (c.date === "rel") return frel(String(v));
    if (c.date === "abs") return fdate(String(v), V.TODAY);
    if (c.money) return money(Number(v));
    if (c.k === "rating") return v + " of 5";
    if (c.num && typeof v === "number") return v.toLocaleString("en-US");
    return v;
  };
  const view = (id: string, s: TState) => {
    const sp = SP(s),
      cols = colsOf(id, sp),
      q = s.find.trim().toLowerCase();
    let r = s.rows.map((x, i) => ((x._i = i), x));
    sp.f.forEach((cl) => {
      const c = cols.find((x) => x.k === cl.k);
      if (c) r = r.filter((x) => test(c, cl, x));
    });
    if (q) r = r.filter((x) => Object.values(x).some((v) => String(v).toLowerCase().includes(q)));
    let k = s.sort[0],
      d = s.sort[1],
      col = cols.find((x) => x.k === k);
    if (!col) {
      k = TB(id).sort[0];
      d = TB(id).sort[1];
      col = cols.find((x) => x.k === k);
    }
    const by = col;
    if (!by) return r;
    // the order of two values is the shared table's (numbers as numbers, words with digits read as numbers); an empty value stays last either way
    return r.slice().sort((a: DRow, b: DRow) => {
      const x = cval(by, a),
        y = cval(by, b);
      if (x == null || y == null) return Number(x == null) - Number(y == null) || a._i - b._i;
      return compareCells(x, y) * d || a._i - b._i;
    });
  };

  const aggOf = (id: string, s: TState, rows: DRow[], c: Col) => {
    const fn = s.tot[0];
    if (fn === "count") return nf(rows.length);
    const vs = rows.map((r) => cval(c, r)).filter((v): v is number => typeof v === "number"),
      sum = vs.reduce((a, b) => a + b, 0);
    const n = fn === "sum" ? sum : vs.length ? sum / vs.length : 0;
    const out = fn === "average" ? (c.money ? nf(Math.round(n)) : nf(Math.round(n * 10) / 10)) : nf(n);
    return (c.money ? "$" : "") + out;
  };
  const NOUN1 = (c: Pick<TableDef, "one" | "noun">, n: number): string =>
    n === 1 ? c.one || c.noun.replace(/s$/, "") : c.noun;
  const word = (s: TState, m: string, i: number, label: string, cls?: string) =>
    `<span class="dt-w"><button class="dt-wd${cls ? " " + cls : ""}" data-a="m" data-m="${m}" data-i="${i}" aria-haspopup="menu" aria-expanded="${!!(s.menu && s.menu.m === m && s.menu.i === i)}">${label}</button>${s.menu && s.menu.m === m && s.menu.i === i ? menuHtml(s) : ""}</span>`;
  function menuItems(id: string, s: TState, sp: Sp, mm: MenuState): Array<[string, string, boolean]> {
    const cols = colsOf(id, sp);
    if (mm.m === "k")
      return cols.filter((c) => c.ty).map((c): [string, string, boolean] => [c.k, c.t, sp.f[mm.i]?.k === c.k]);
    const cl = sp.f[mm.i],
      c = cl && cols.find((x) => x.k === cl.k);
    if (mm.m === "op")
      return (c && cl ? (OPS[c.ty ?? ""] ?? []) : []).map((o): [string, string, boolean] => [
        o[0],
        o[1],
        cl?.op === o[0],
      ]);
    if (mm.m === "v")
      return !c
        ? []
        : c.ty === "enum"
          ? distinct(s, c.k).map((v): [string, string, boolean] => [v, v, cl?.v === v])
          : presets(c).map((n): [string, string, boolean] => [
              String(n),
              c.ty === "num" ? (c.money ? money(n) : String(n)) : `${n} days`,
              cl?.v === n,
            ]);
    if (mm.m === "g")
      return ([["", "Nothing", !sp.g]] as Array<[string, string, boolean]>).concat(
        cols.filter((c) => c.ty === "enum").map((c): [string, string, boolean] => [c.k, c.t, sp.g === c.k]),
      );
    if (mm.m === "agg")
      return ([["count", "Count", s.tot[0] === "count"]] as Array<[string, string, boolean]>).concat(
        cols.some((c) => c.num)
          ? ([
              ["sum", "Sum", s.tot[0] === "sum"],
              ["average", "Average", s.tot[0] === "average"],
            ] as Array<[string, string, boolean]>)
          : [],
      );
    if (mm.m === "aggc")
      return cols.filter((c) => c.num).map((c): [string, string, boolean] => [c.k, c.t, s.tot[1] === c.k]);
    return [];
  }
  function menuHtml(s: TState) {
    const mc = V.MENU_CTX,
      mm = s.menu;
    if (!mc || !mm) return "";
    const { id, sp } = mc;
    return `<div class="dt-menu${mm.m === "agg" || mm.m === "aggc" ? " up" : ""}" role="menu">${menuItems(id, s, sp, mm)
      .map(
        (it) =>
          `<button role="menuitem" data-a="mpick" data-v="${E(it[0])}"><span class="dt-mt">${it[2] ? TICK : ""}</span>${E(it[1])}</button>`,
      )
      .join("")}</div>`;
  }

  function head(id: string, s: TState, o: Opts) {
    const c = TB(id);
    const live = c.down ? `<span class="dt-st warn">${E(c.fresh)}</span>` : `<span class="dt-st">${E(c.fresh)}</span>`;
    const own = c.own || s.moved;
    const lives = own ? `Lives in this Space` : `Lives in ${E(c.note)}: ${E(c.src)}`;
    if (c.lead)
      return `<header class="dt-hd"><button class="dt-back" data-a="back" aria-label="Company">${P('<path d="M10 4L6 8l4 4"/>', 1.8)}<span>Company</span></button>
  <h1 class="dt-title">${E(c.name)}</h1><p class="dt-lead">${c.lead(s)}</p></header>`;
    const allc = colsOf(id, SP(s)),
      ou = allc.filter((x) => x.outside).length;
    const oc = ou
      ? `<span class="dt-dot">\u00B7</span><span class="dt-ou">${ou} of ${allc.length} ${ou === 1 ? "columns is" : "columns are"} outside text</span>`
      : "";
    return `<header class="dt-hd"><button class="dt-back" data-a="back" aria-label="Company">${P('<path d="M10 4L6 8l4 4"/>', 1.8)}<span>Company</span></button>
  <h1 class="dt-title">${E(c.name)}</h1>
  <p class="dt-live"><span class="dt-lv">${lives}</span>${own ? "" : '<button class="dt-lk" data-a="src">' + (id === "customers" ? "Open the sheet" : id === "deals" ? "Open in HubSpot" : "Open the database") + "</button>"}<span class="dt-dot">${own ? "" : "\u00B7"}</span>${live}${oc}</p></header>`;
  }

  function downBanner(id: string, s: TState) {
    const c = TB(id);
    if (!c.down) return "";
    return `<div class="dt-warn" role="status"><div class="dt-wt"><b>As of 14:02.</b> HubSpot is not answering. Showing Vyre’s copy.<span class="dt-wm">${E(s.tried || "Edits are kept here and go to HubSpot when it answers.")}</span></div><button class="dt-wb" data-a="retry">Try again</button></div>`;
  }

  function where(id: string, s: TState) {
    const c = TB(id);
    if (c.own && !s.moved) return "";
    if (s.moved)
      return `<div class="dt-where open"><div class="dt-wh-in"><p class="dt-p"><b>Moved.</b> ${E(c.name)} now lives in this Space. ${E(c.note)} stays as it was.</p></div></div>`;
    return `<div class="dt-where${s.where ? " open" : ""}"><div class="dt-wh-in">
    <div class="dt-kv"><span>Source</span><b>${E(c.note)}, ${E(c.src)}</b></div>
    <div class="dt-kv"><span>Sign-in</span><button class="dt-lk" data-a="vault">Kept in the Vault</button></div>
    <div class="dt-kv"><span>Copy in Vyre</span><b>${c.down ? "Last good copy, 14:02" : "Current, " + c.fresh.replace(/^Current, /, "")}</b></div>
    <p class="dt-p">Vyre keeps a copy for speed, search and history. Changes go both ways.</p>
    <button class="dt-sec" data-a="move">Move it into this Space</button></div></div>`;
  }

  function toolbar(id: string, s: TState) {
    const c = TB(id);
    const tabs: string[][] = [["table", "Table"]].concat(c.board ? [["board", c.boardName ?? ""]] : []).concat(
      [["cards", "Cards"]],
      s.views.map((v) => [v.key, v.name]),
    );
    return `<div class="dt-bar"><nav class="dt-tabs" role="tablist">${tabs.map((t) => `<button class="${s.view === t[0] ? "on" : ""}" role="tab" aria-selected="${s.view === t[0]}" data-a="tab" data-k="${t[0]}">${E(t[1])}</button>`).join("")}</nav>
  <div class="dt-tools"><label class="dt-find">${SEARCH}<input data-a="find" type="text" value="${E(s.find)}" placeholder="Find" aria-label="Find in ${E(c.name)}"></label>
  ${c.own && !s.moved ? "" : `<button class="dt-wbtn${s.where ? " on" : ""}" data-a="where" aria-expanded="${s.where}">Where it lives${CHEV}</button>`}</div></div>
  <p class="dt-hint">${E(c.hint)}</p>`;
  }

  function sentence(id: string, s: TState, sp: Sp) {
    const cols = colsOf(id, sp);
    return `<div class="dt-sent" role="group" aria-label="Filter">${sp.f
      .map((cl, i) => {
        const c = cols.find((x) => x.k === cl.k);
        if (!c) return "";
        return (
          (i ? '<span class="dt-and">and</span>' : "") +
          word(s, "k", i, E(i ? c.t.toLowerCase() : c.t)) +
          word(s, "op", i, E(opLabel(c, cl))) +
          word(s, "v", i, E(valLabel(c, cl)))
        );
      })
      .join("")}<button class="dt-x" data-a="fclear" aria-label="Clear the filter">${XI}</button></div>`;
  }

  function viewLine(id: string, s: TState, sp: Sp, n: number) {
    const c = TB(id),
      cols = colsOf(id, sp),
      tk = isTableKind(s);
    const gcol = sp.g && cols.find((x) => x.k === sp.g);
    const right = [];
    if (sp.f.length) right.push(`<button class="dt-wd q" data-a="selall">Select all ${nf(n)}</button>`);
    if (tk && !s.views.some((v) => v.key === s.view) && (sp.f.length || sp.g || sp.x.length)) {
      right.push(
        s.saving != null
          ? `<span class="dt-sv"><input data-a="svname" value="${E(s.saving)}" aria-label="Name this view"><button class="dt-sec sm" data-a="svok">Save</button></span>`
          : `<button class="dt-wd q" data-a="sv">Save as a view</button>`,
      );
    }
    if (tk && c.cols.some((x) => x.ty === "enum"))
      right.push(word(s, "g", 0, gcol ? `grouped by <b>${E(gcol.t)}</b>` : "Group by", "q"));
    if (!sp.f.length && !right.length) return "";
    return `<div class="dt-vl">${sp.f.length ? sentence(id, s, sp) : "<span></span>"}<div class="dt-vr">${right.join("")}</div></div>`;
  }

  function srcLine(id: string, s: TState, sp: Sp) {
    const c = TB(id),
      xs = sp.x.map(xcol).filter((x) => x.src);
    if (!xs.length) return "";
    const rows = [[c.note, c.cols.map((x) => x.t).join(", "), c.fresh.toLowerCase(), c.down]];
    [...new Set(xs.map((x) => x.src))].forEach((sr) => {
      const g = xs.filter((x) => x.src === sr);
      rows.push([sr, g.map((x) => x.t).join(", "), g[0]?.fresh ?? ""]);
    });
    const mine = sp.x.map(xcol).filter((x) => !x.src);
    if (mine.length) rows.push(["Worked out here", mine.map((x) => x.t).join(", "), "always current"]);
    return `<div class="dt-srcs" aria-label="Source of each column">${rows.map((r) => `<div class="dt-sr"><b>${E(r[0])}</b><span>${E(r[1])}</span><i${r[3] ? ' class="warn"' : ""}>${E(r[2])}</i></div>`).join("")}</div>`;
  }

  function effLo(x: Col, narrow2: boolean, hasX: number) {
    return x.lo || (narrow2 && hasX && x.lo2);
  }
  /* ---------- editing in place ---------- */
  const LIVE: Record<string, Opts> = {};
  const CUSTOM: Record<string, Col> = {};

  function parseDate(t0: string, c?: Col | null) {
    const t = String(t0 || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    if (!t) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    if (t === "today") return V.TODAY;
    if (t === "tomorrow") return addDays(V.TODAY, 1);
    if (t === "yesterday") return addDays(V.TODAY, -1);
    if (t === "next week") return addDays(V.TODAY, 7);
    if (t === "last week") return addDays(V.TODAY, -7);
    if (t === "next month") return addDays(V.TODAY, 30);
    const w0 = t.replace(/^(next|on|this|last) /, "");
    let m: string[] | null;
    const wi = w0.length >= 3 ? WD.findIndex((x) => x.toLowerCase().startsWith(w0)) : -1;
    if (wi >= 0 && /^(next |on |this )?[a-z]+$/.test(t)) {
      let d = (wi - dow(V.TODAY) + 7) % 7;
      if (d === 0) d = 7;
      return addDays(V.TODAY, d);
    }
    m = t.match(/^in (\d+) (day|week|month)s?$/);
    if (m) return addDays(V.TODAY, +(m[1] ?? 0) * (m[2] === "day" ? 1 : m[2] === "week" ? 7 : 30));
    m = t.match(/^(\d+) (day|week|month)s? ago$/);
    if (m) return addDays(V.TODAY, -+(m[1] ?? 0) * (m[2] === "day" ? 1 : m[2] === "week" ? 7 : 30));
    m =
      t.match(/^(\d{1,2}) ([a-z]{3})[a-z]*(?: (\d{4}))?$/) ||
      (t.match(/^([a-z]{3})[a-z]* (\d{1,2})(?:,? (\d{4}))?$/) || []).map((x, i, a) =>
        i === 1 ? (a[2] ?? "") : i === 2 ? (a[1] ?? "") : x,
      );
    if (m && m[1]) {
      const mi = MON.findIndex((x) => x.toLowerCase() === m[2]);
      if (mi < 0) return null;
      const day = +m[1],
        pad = (n: number) => String(n).padStart(2, "0");
      const mk = (y: number) => `${y}-${pad(mi + 1)}-${pad(day)}`,
        ok = (iso: string) => +iso.slice(5, 7) === mi + 1 && +iso.slice(8, 10) === day;
      if (m[3]) {
        const iso = mk(+m[3]);
        return ok(addDays(iso, 0)) ? iso : null;
      }
      const y = +V.TODAY.slice(0, 4),
        ahead = c && c.ty === "ahead",
        a = mk(y);
      if (!ok(addDays(a, 0))) return null;
      return ahead ? (a >= V.TODAY ? a : mk(y + 1)) : a <= V.TODAY ? a : mk(y - 1);
    }
    return null;
  }
  const EXAMPLE: Record<string, string> = { seats: "12", amount: "5000", price: "29", customers: "40", rating: "4" };
  const kindOf = (c: Col) =>
    c.ty === "enum" ? (c.k === "owner" ? "person" : "choice") : c.date ? "date" : c.num ? "number" : "text";
  const choicesOf = (s: TState, c: Col) =>
    c.k === "owner" ? [`${CastName("jordan")}`, `${CastName("priya")}`, "Sam"] : distinct(s, c.k);
  const lockMsg = (id: string, c: Col) => {
    const t = TB(id);
    if (t.readonly) return t.readonly;
    if (t.locked && t.locked[c.k]) return t.locked[c.k];
    if (c.val) return `${c.t} is worked out from other columns. Change those instead.`;
    return "";
  };
  const UNIT = (c: Col) =>
    c.money || c.k === "amount" || c.k === "price"
      ? ["pre", "$"]
      : c.k === "seats"
        ? ["suf", "seats"]
        : c.k === "rating"
          ? ["suf", "of 5"]
          : c.k === "customers"
            ? ["suf", "customers"]
            : null;
  const curText = (c: Col, r: DRow) => {
    const v = cval(c, r);
    if (v == null) return "";
    if (c.date) return fdate(String(v), V.TODAY);
    return String(v);
  };
  const saveText = (id: string, s: TState) => {
    const c = TB(id);
    if (s.moved || c.own) return "Saved.";
    if (id === "customers") return "Saved to Google Sheets: Customers 2026.";
    if (id === "deals")
      return c.down ? "Kept in Vyre. HubSpot is not answering, so it goes there when it does." : "Saved to HubSpot.";
    return "Saved.";
  };
  const srcLabel = (id: string) =>
    id === "customers" ? "the sheet" : id === "deals" ? "HubSpot" : id === "invoices" ? "the database" : "the start";
  const who = (by: string, id: string) =>
    by === "jordan" ? "You" : by === "src" ? `Set in ${srcLabel(id)}` : NAMES[by] || by;
  function optionsOf(s: TState, c: Col, e: EditLike) {
    const list = choicesOf(s, c),
      t = e.typed && e.val.trim() ? e.val.trim().toLowerCase() : "";
    return t ? list.filter((x) => x.toLowerCase().startsWith(t)) : list;
  }
  function hiOf(s: TState, c: Col, e: EditLike) {
    const list = choicesOf(s, c),
      f = optionsOf(s, c, e);
    return e.dd != null
      ? Math.min(e.dd, Math.max(0, f.length - 1))
      : e.typed && e.val.trim()
        ? 0
        : Math.max(0, list.indexOf(e.orig));
  }
  function resolve(id: string, s: TState, c: Col, text: Cell, e: EditLike | null): Resolved {
    const k = kindOf(c),
      t = String(text == null ? "" : text).trim();
    if (k === "choice" || k === "person") {
      const list = choicesOf(s, c),
        ee = e || { typed: true, val: t, dd: null, orig: "" };
      const f = optionsOf(s, c, ee),
        exact = list.find((x) => x.toLowerCase() === t.toLowerCase());
      const hit = ee.dd != null ? f[Math.min(ee.dd, f.length - 1)] : exact || (ee.typed && t ? f[0] : null);
      return hit
        ? { ok: 1, v: hit }
        : { ok: 0, msg: `${c.t} is ${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}.` };
    }
    if (k === "number") {
      const n0 = t.replace(/\b(seats?|customers?|of 5)\b/gi, "").replace(/[,$\s]/g, "");
      if (!/^-?\d+(\.\d+)?$/.test(n0)) return { ok: 0, msg: `${c.t} takes a number, like ${EXAMPLE[c.k] || 12}.` };
      let n = Number(n0);
      if (n < 0) return { ok: 0, msg: `${c.t} cannot be below 0.` };
      if (c.k === "rating") {
        n = Math.round(n);
        if (n < 1 || n > 5) return { ok: 0, msg: "Rating is 1 to 5." };
      } else n = Math.round(n * 100) / 100;
      if (c.k === "seats" || c.k === "customers" || c.k === "amount") n = Math.round(n);
      return { ok: 1, v: n };
    }
    if (k === "date") {
      const p = parseDate(t, c);
      return p ? { ok: 1, v: p } : { ok: 0, msg: "Try a date like 14 Mar, next Friday or in 2 weeks." };
    }
    if (!t && !c.custom) return { ok: 0, msg: `${c.t} cannot be empty.` };
    return { ok: 1, v: t };
  }
  Object.assign(Z.f, {
    chgLine,
    changesHtml,
    ASK_TEXT,
    COLTY,
    dAgo,
    priceOf,
    XC,
    DNCWHY,
    xcol,
    colsOf,
    cval,
    ALIAS,
    LANES,
    distinct,
    test,
    OPS,
    opLabel,
    valLabel,
    PRESETS,
    presets,
    defClause,
    parseFilter,
    parseColumn,
    ST,
    newSp,
    TS,
    SP,
    isTableKind,
    cell,
    view,
    aggOf,
    NOUN1,
    word,
    menuItems,
    menuHtml,
    head,
    downBanner,
    where,
    toolbar,
    sentence,
    viewLine,
    srcLine,
    effLo,
    LIVE,
    CUSTOM,
    parseDate,
    EXAMPLE,
    kindOf,
    choicesOf,
    lockMsg,
    UNIT,
    curText,
    saveText,
    srcLabel,
    who,
    optionsOf,
    hiOf,
    resolve,
    frel,
    firstId,
  });
}
