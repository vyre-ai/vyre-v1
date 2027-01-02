// The data surface, part D: see index.ts. Its functions share one Scope per mount and reach the other parts through Scope.f.
import { newRow, withRowIds } from "./writes.ts";
import { CastName, castName } from "../cast.ts";
import { NO_TABLE, type Scope } from "./scope.ts";
import type { Fns } from "./fns.ts";
import type { Col, DataAct, DRow, Opts, Prov, TState, Table } from "./types.ts";
import { NAMES, addDays, fdate, money, nf } from "./format.ts";
import type { Row, Source, TableDef } from "./queries.ts";

const WRITES = new Set([
  "edit-cells",
  "add-row",
  "add-column",
  "save-view",
  "move-table",
  "make-table",
  "dnc-add",
  "note",
  "restore",
  "mount",
]);
export function installD(Z: Scope): void {
  const { TABLES, LOADED, SRC, SRCASK } = Z;
  const V = Z.v;
  const TB = (id: string): Table => TABLES[id] ?? NO_TABLE;
  const colsOf: Fns["colsOf"] = (...a) => Z.f.colsOf(...a);
  const parseFilter: Fns["parseFilter"] = (...a) => Z.f.parseFilter(...a);
  const parseColumn: Fns["parseColumn"] = (...a) => Z.f.parseColumn(...a);
  const newSp: Fns["newSp"] = (...a) => Z.f.newSp(...a);
  const TS: Fns["TS"] = (...a) => Z.f.TS(...a);
  const SP: Fns["SP"] = (...a) => Z.f.SP(...a);
  const view: Fns["view"] = (...a) => Z.f.view(...a);
  const NOUN1: Fns["NOUN1"] = (...a) => Z.f.NOUN1(...a);
  const saveText: Fns["saveText"] = (...a) => Z.f.saveText(...a);
  const resolve: Fns["resolve"] = (...a) => Z.f.resolve(...a);
  const firstId: Fns["firstId"] = (...a) => Z.f.firstId(...a);
  const setBlock: Fns["setBlock"] = (...a) => Z.f.setBlock(...a);
  const ensureHist: Fns["ensureHist"] = (...a) => Z.f.ensureHist(...a);
  const applyOps: Fns["applyOps"] = (...a) => Z.f.applyOps(...a);
  const startEdit: Fns["startEdit"] = (...a) => Z.f.startEdit(...a);
  const commitEdit: Fns["commitEdit"] = (...a) => Z.f.commitEdit(...a);
  const addRow: Fns["addRow"] = (...a) => Z.f.addRow(...a);
  const doPaste: Fns["doPaste"] = (...a) => Z.f.doPaste(...a);
  const agentEdit: Fns["agentEdit"] = (...a) => Z.f.agentEdit(...a);
  const whenWord: Fns["whenWord"] = (...a) => Z.f.whenWord(...a);
  const hist: Fns["hist"] = (...a) => Z.f.hist(...a);
  const effCols: Fns["effCols"] = (...a) => Z.f.effCols(...a);
  const render: Fns["render"] = (...a) => Z.f.render(...a);
  const tableSpec: Fns["tableSpec"] = (...a) => Z.f.tableSpec(...a);
  const afterFilter: Fns["afterFilter"] = (...a) => Z.f.afterFilter(...a);
  const COLTY = Z.f.COLTY;
  const XC = Z.f.XC;
  const DNCWHY = Z.f.DNCWHY;
  const ST = Z.f.ST;
  function askFind(o: Opts, id: string, s: TState) {
    const t = s.find.trim();
    if (!t) return;
    const cm = parseColumn(id, t);
    if (cm) {
      s.find = "";
      if ("msg" in cm) {
        s.saved = cm.msg;
        s.undo = null;
      } else {
        const sp = tableSpec(s),
          x = XC[cm.k];
        if (!sp.x.includes(cm.k)) sp.x.push(cm.k);
        s.fx = cm.k;
        s.saved = `${NAMES[x?.by ?? ""]} added ${x?.t ?? cm.k}.`;
        s.undo = { view: s.view, k: cm.k };
        act(o, { type: "add-column", id, key: cm.k, agent: x?.by ?? "", text: t });
      }
      render(o);
      return;
    }
    const sp = SP(s),
      g = t.match(/^group(?:ed)?\s+by\s+(.+)$/i);
    if (g) {
      const c = colsOf(id, sp).find(
        (x) =>
          x.ty === "enum" && (x.t.toLowerCase() === (g[1] ?? "").toLowerCase() || x.k === (g[1] ?? "").toLowerCase()),
      );
      if (c) {
        tableSpec(s).g = c.k;
        s.find = "";
        render(o);
      }
      return;
    }
    const fl = parseFilter(id, s, sp, t);
    if (fl) {
      sp.f = sp.f.concat(fl);
      s.find = "";
      afterFilter(s);
      render(o);
    }
  }
  const LINKT: Record<string, string> = { "northwind.example/pricing": `${CastName("northwind")} pricing` };
  function addEntry(o: Opts, id: string, s: TState) {
    const t = s.addd.trim();
    if (!t) return;
    if (id === "dnc") {
      const why = /unsub/i.test(t)
        ? "Unsubscribed"
        : /legal|hold/i.test(t)
          ? "Legal hold"
          : /bounce/i.test(t)
            ? "Bounced twice"
            : "Asked by mail";
      const name = t
        .replace(
          /\b(unsubscribed?|unsubscribe|asked( by)?( mail| email)?|by mail|legal( hold)?|hold|bounced?( twice)?)\b/gi,
          "",
        )
        .replace(/[\s,.:;-]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!name) return;
      s.rows.unshift({ _i: 0, name, co: null, why, added: V.TODAY });
      s.saved = `Added ${name} to the list. Every send checks it first.`;
      s.undo = null;
      act(o, { type: "dnc-add", name, why });
    } else {
      const m = t.match(/^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?)$/i);
      if (m) {
        const host = m[1] ?? "",
          title =
            LINKT[host] ||
            ((host.split("/")[0] ?? "").split(".").slice(-2, -1)[0] ?? "").replace(/^./, (x) => x.toUpperCase()) +
              " page";
        s.rows.unshift({
          _i: 0,
          name: title,
          text: "",
          link: title,
          host,
          from: "Typed by you",
          agent: "",
          added: V.TODAY,
        });
      } else {
        const cut = t.length > 48 ? t.slice(0, 48).replace(/\s+\S*$/, "") : t;
        s.rows.unshift({
          _i: 0,
          name: cut,
          text: t.length > 48 ? t : "",
          link: "",
          host: "",
          from: "Typed by you",
          agent: "",
          added: V.TODAY,
        });
      }
      s.saved = "Kept in Notes.";
      s.undo = null;
      act(o, { type: "note", text: t });
    }
    s.addd = "";
    s.sel.clear();
    s.shown = 40;
    s.find = "";
    render(o);
  }
  function saveView(o: Opts, id: string, s: TState) {
    let name = (s.saving || "").trim() || "New view";
    for (let n = 2; s.views.some((v) => v.name === name); n++) name = name.replace(/ \d+$/, "") + " " + n;
    const base = SP(s),
      key = "v" + s.views.length + "_" + ++V.keySeq;
    s.views.push({ key, name });
    s.sp[key] = { f: base.f.map((x) => Object.assign({}, x)), g: base.g, x: base.x.slice() };
    s.sp[s.view] = newSp();
    s.view = key;
    s.saving = null;
    s.sel.clear();
    s.saved = `Saved as ${name}. It stays current as the rows change.`;
    s.undo = null;
    act(o, { type: "save-view", id, name });
    render(o);
  }
  function bulkSend(o: Opts, id: string, s: TState) {
    const text = s.bdraft.trim(),
      n = s.sel.size;
    if (!text || !n) return;
    const m = text.match(/^(?:ask|tell|have)\s+(mira|otto|sage|rook)\s+(?:to\s+)?(.+)$/i);
    const ag = m ? (m[1] ?? "").toLowerCase() : "mira",
      task = (m ? (m[2] ?? "") : text).replace(/[.\s]+$/, "");
    act(o, { type: "ask", agent: ag, text: task, count: n, table: id, rows: [...s.sel] });
    s.saved = `One ask sent to ${NAMES[ag]}, for ${nf(n)} ${NOUN1(TB(id), n)}: ${task}.`;
    s.undo = null;
    s.sel.clear();
    s.bdraft = "";
    render(o);
  }
  function mAdd(o: Opts) {
    const t = ST.mounts,
      v = t.draft.trim();
    if (!v) return;
    t.draft = "";
    t.sent = "Reading it now. It will appear in this list when it can be reached.";
    act(o, { type: "mount", text: v });
    render(o);
  }

  /* ---------- how a row reads: the words that go with each table; the data itself comes from V.ctx.data ---------- */
  function display(def: TableDef): Pick<Table, "line" | "lead" | "detail" | "newRow"> {
    const id = def.id;
    const first = def.cols[0]?.k ?? "name";
    const o: Partial<Pick<Table, "lead" | "detail" | "newRow">> = {};
    const lines: Record<string, (r: DRow) => string> = {
      customers: (r) => `${r.seats} ${r.seats === 1 ? "seat" : "seats"}, renews ${fdate(String(r.renew), V.TODAY)}`,
      deals: (r) => `${money(Number(r.amount))}, close ${fdate(String(r.close), V.TODAY)}`,
      invoices: (r) => `${money(Number(r.amount))}, ${String(r.status).toLowerCase()}`,
      plans: (r) => `${money(Number(r.price))} a seat, ${r.customers} customers`,
      reviews: (r) => `${r.rating} of 5, ${String(r.source).toLowerCase()}`,
      dnc: (r) => `${r.why}, ${fdate(String(r.added), V.TODAY)}`,
      notes: (r) => String(r.text || r.link || ""),
      leads: (r) => `${r.stage}, ${r.seats} seats`,
    };
    const line = lines[id] ?? ((r: DRow) => String(r[first] ?? ""));
    if (id === "dnc") {
      o.lead = (s: TState) =>
        `${nf(s.rows.length)} people are never contacted. Every send is checked against this list first, and <button class="dt-wd" data-a="held" aria-expanded="${!!s.held}">${V.HELD.length} were held back this week</button>.`;
      o.detail = (r: DRow) => `${r.why} on ${fdate(String(r.added), V.TODAY)}. ${DNCWHY[String(r.why)] ?? ""}`;
    }
    if (id === "notes") o.lead = () => "Yours alone. Take a note, paste a link, or keep one from a chat.";
    if (def.newPh) {
      o.newRow =
        id === "customers"
          ? (name: string) => ({
              name,
              plan: "Starter",
              seats: 1,
              owner: `${CastName("jordan")}`,
              spoke: V.TODAY,
              renew: addDays(V.TODAY, 365),
            })
          : id === "deals"
            ? (name: string) => ({
                name,
                stage: "Talking",
                seats: 1,
                amount: 348,
                owner: `${CastName("jordan")}`,
                close: addDays(V.TODAY, 30),
              })
            : (name: string) => ({ [first]: name });
    }
    return { ...o, line };
  }
  function buildTable(def: TableDef): Table {
    const t: Table = { ...def, cols: def.cols.map((x) => ({ ...x })), ...display(def) };
    t.cols.forEach((x) => {
      {
        const ty = COLTY[x.k];
        if (!x.ty && ty) x.ty = ty;
      }
    });
    t.noun = t.noun || "rows";
    t.demo = t.demo || { f: [], g: "" };
    t.tot = t.tot || ["count", t.cols[0]?.k ?? ""];
    t.hint = t.hint || "";
    return t;
  }
  async function loadTable(id: string): Promise<string> {
    if (LOADED[id]) return id;
    const [def, page] = await Promise.all([
      V.ctx.data.get("data.table.def", { id }),
      V.ctx.data.get("data.table.rows", { id }),
    ]);
    const got = def
      ? {
          def: { ...(def as TableDef), rows: (page as { total: number } | null)?.total ?? 0 },
          rows: (page as { rows: Row[] } | null)?.rows ?? [],
        }
      : null;
    if (!got) {
      const alt = V.LIST.find((x) => x.id !== id)?.id;
      return alt && !LOADED[alt] ? loadTable(alt) : (alt ?? id);
    }
    LOADED[id] = got;
    delete ST.t[id]; // anything that looked before the rows came kept an empty table
    TABLES[id] = buildTable(got.def);
    return id;
  }

  /* ---------- effects: every write goes through V.ctx.data.act, and the shell is told what happened ---------- */
  const act = (o: Opts, a: DataAct): void => {
    if (a.type === "edit-cell")
      a = {
        type: "edit-cells",
        ...(a.id !== undefined ? { id: a.id } : {}),
        cells: [{ row: a.row ?? 0, key: a.key ?? "", value: a.value }],
      };
    if (a.type === "add-row") a = { ...a, key: TB(a.id ?? "").cols[0]?.k ?? "name" };
    if (WRITES.has(a.type)) {
      const { type, ...rest } = a;
      const table = a.id ? ST.t[a.id] : null;
      const send = (input: unknown): Promise<unknown> => V.ctx.data.act(`data.${type}`, input as never);
      // cells carry their row's id, which a row just added gets only with the server's answer
      const sent =
        type === "edit-cells"
          ? withRowIds(a.cells ?? [], table?.rows ?? []).then((cells) => send({ ...rest, cells }))
          : send(rest);
      const row = type === "add-row" ? table?.rows[a.row ?? -1] : undefined;
      if (row) newRow(row, sent);
      sent.catch((e: unknown) => {
        if (!table) return;
        // a column the server refused is not there: take it off and say why
        if (type === "add-column") tableSpec(table).x = tableSpec(table).x.filter((k) => k !== a.key);
        const why = type === "add-column" && e instanceof Error ? e.message : "Your change is kept here.";
        table.fsave = { text: `That did not save. ${why}`, undo: null };
        render(o);
      });
    }
    V.ctx.onAction(a);
  };

  /* ---------- the Source of a value: a session edit speaks for itself, anything else is asked for ---------- */
  const srcKey = (id: string, r: DRow, x: Col): string => `${id}:${r._i}:${x.k}`;
  function provOf(id: string, s: TState, r: DRow, x: Col): Prov {
    const h = s.hist[r._i + ":" + x.k],
      last = h && h[h.length - 1],
      hs = hist(id, r, x);
    if (last && last.by !== "src" && !x.outside)
      return {
        lines: [
          last.by === "jordan"
            ? `Typed by ${castName("jordan")}, ${whenWord(last.at)}.`
            : `Written by ${NAMES[last.by]}, ${whenWord(last.at)}.`,
        ],
        hist: hs,
      };
    const got = SRC[srcKey(id, r, x)];
    if (got)
      return {
        lines: got.lines,
        outside: got.outside,
        main: got.main && { label: got.main.label, src: got.main.open },
        hist: got.history,
      };
    return { lines: ["Reading where this came from."], hist: hs };
  }
  function askSource(o: Opts, id: string, s: TState): void {
    const p = s.prov;
    const r = p && s.rows[p.i];
    const x = r && colsOf(id, SP(s)).find((c) => c.k === p.k);
    if (!r || !x) return;
    r._i = p.i;
    const key = srcKey(id, r, x);
    if (SRC[key] || SRCASK.has(key)) return;
    const h = s.hist[r._i + ":" + x.k],
      last = h && h[h.length - 1];
    if (last && last.by !== "src" && !x.outside) return;
    SRCASK.add(key);
    const { _i: _drop, ...plain } = r;
    void _drop;
    const done = (v: Source): void => {
      SRC[key] = v;
      SRCASK.delete(key);
      if (!V.dead) render(o);
    };
    V.ctx.data
      .get("data.source", {
        table: id,
        index: r._i,
        key: x.k,
        row: plain,
        col: { k: x.k, src: x.src, val: !!x.val, formula: x.formula, by: x.by, outside: !!x.outside },
      })
      .then((v) => done(v as Source))
      .catch(() =>
        done({ kind: "typed", lines: ["Where this came from could not be read. Try again."], history: hist(id, r, x) }),
      );
  }

  /* ---------- start tokens on a table (the prototype's own pictures) ---------- */
  function applyTokens(o: Opts, tk: string[]): void {
    if (o.view === "table") {
      const id = TB(o.id) ? o.id : firstId(),
        s = TS(id),
        key = "k" + tk.join("|");
      if (s.tk !== key) {
        s.tk = key;
        if (tk.includes("view=board") && TB(id).board) s.view = "board";
        if (tk.includes("where")) s.where = true;
        if (tk.includes("edit") && TB(id).edit) {
          const rs = view(id, s),
            e = TB(id).edit,
            r = e ? rs[e.row] : undefined;
          const ci = e ? (s.cols || colsOf(id, SP(s))).findIndex((x) => x.k === e.k) : -1;
          if (e && r) startEdit(o, id, s, r._i, ci, e.val);
          if (s.edit) s.edit.typed = false;
          s.focusEd = false;
          s.fsave = { text: saveText(id, s), undo: { ops: [] } };
        }
        tk.forEach((x) => {
          if (x.indexOf("find=") === 0) s.find = decodeURIComponent(x.slice(5));
        });
        if (tk.includes("held")) {
          s.held = true;
          s.heldOpen = 0;
        }
        const d = TB(id).demo,
          sp = s.sp.table ?? SP(s);
        if (tk.includes("filter") || tk.includes("bulk")) sp.f = d.f.map((x) => Object.assign({}, x));
        if (tk.includes("group")) sp.g = d.g;
        if (d.x && (tk.includes("formula") || (tk.includes("joined") && XC[d.x]?.src))) {
          sp.x = [d.x];
          if (tk.includes("formula")) s.fx = d.x;
        }
        if (tk.includes("savedview") && s.views[0]) s.view = s.views[0].key;
        const T = (x: string) => tk.includes(x);
        tk.forEach((x) => {
          if (x.indexOf("where=") !== 0) return;
          const m = x.slice(6).split(":"),
            vr0 = view(id, s),
            row = vr0[+(m[0] ?? 0)];
          s.cols = effCols(id, s);
          const ci0 = s.cols.findIndex((c) => c.k === m[1]);
          if (row && ci0 >= 0) {
            s.cur = { i: row._i, c: ci0 };
            s.prov = { i: row._i, k: m[1] ?? "" };
          }
        });
        if (T("hostile")) {
          const vr0 = view(id, s),
            row = vr0.find((r) => r.hostile);
          s.cols = effCols(id, s);
          if (row) {
            s.cur = { i: row._i, c: s.cols.findIndex((c) => c.k === "notes") };
            s.prov = { i: row._i, k: "notes" };
          }
        }
        if (T("headmenu")) {
          s.hm = id === "leads" ? "notes" : id === "reviews" ? "name" : "plan";
        }
        if (
          [
            "cell",
            "choice",
            "date",
            "wrong",
            "saved",
            "block",
            "fill",
            "paste",
            "newrow",
            "newcol",
            "agent",
            "clash",
            "history",
            "boardedit",
            "locked",
          ].some(T)
        ) {
          if (T("boardedit") && TB(id).board) s.view = "board";
          const vr = view(id, s);
          s.shown = T("paste") || T("newrow") ? 8 : s.shown;
          s.order = vr.slice(0, s.shown).map((r) => r._i);
          s.cols = effCols(id, s);
          const ci = (k: string) => (s.cols ?? []).findIndex((x) => x.k === k),
            rowAt = (p: number): DRow => vr[p] ?? vr[0] ?? { _i: 0, name: "" },
            ow = ci("owner");
          if (T("cell")) s.cur = { i: rowAt(2)._i, c: ci("seats") };
          if (T("choice")) {
            startEdit(o, id, s, rowAt(1)._i, ci(id === "deals" ? "stage" : "plan"), null);
            s.focusEd = false;
          }
          if (T("date")) {
            startEdit(o, id, s, rowAt(1)._i, ci(id === "deals" ? "close" : "renew"), "next friday");
            s.focusEd = false;
          }
          if (T("wrong")) {
            startEdit(o, id, s, rowAt(2)._i, ci("seats"), "twelve");
            s.focusEd = false;
            const sc = s.cols?.[ci("seats")];
            const rr = sc && s.edit ? resolve(id, s, sc, "twelve", s.edit) : null;
            if (s.edit && rr) s.edit.err = rr.ok ? "" : rr.msg;
          }
          if (T("saved")) {
            const r = rowAt(1),
              k = id === "deals" ? "stage" : "plan",
              nv = id === "deals" ? "Contract" : r.plan === "Team" ? "Business" : "Team";
            applyOps(o, id, s, [{ i: r._i, k, old: r[k], v: nv }], "");
            s.cur = { i: r._i, c: ci(k) };
          }
          if (T("block")) {
            setBlock(s, { r: 2, c: ow }, { r: 6, c: ow });
            s.anchor = { r: 2, c: ow };
            s.cur = { i: rowAt(6)._i, c: ow };
          }
          if (T("fill")) {
            setBlock(s, { r: 2, c: ow }, { r: 15, c: ow });
            s.anchor = { r: 2, c: ow };
            s.cur = { i: rowAt(2)._i, c: ow };
            startEdit(o, id, s, rowAt(2)._i, ow, "Sam");
            s.focusEd = false;
            commitEdit(o, id, s, {});
            s.focusConf = false;
          }
          if (T("paste")) {
            s.cur = { i: rowAt(0)._i, c: 0 };
            doPaste(
              o,
              id,
              s,
              "Harbor Dental\tTeam\t14\nLantern Hill Dental\tStarter\t3\nJuniper Smiles\tBusiness\t40",
              Infinity,
            );
          }
          if (T("newrow")) {
            const i = addRow(id, s, "Lantern Hill Dental");
            s.order.push(i);
            s.fsave = { text: `Added Lantern Hill Dental. ${saveText(id, s)}`, undo: { ops: [], added: [i] } };
            s.nrv = "Harbor Dental";
          }
          if (T("newcol")) s.newcol = "Renewal owner";
          if (T("agent")) {
            const r = rowAt(3),
              old = r.owner;
            r.owner = old === "Sam" ? `${CastName("priya")}` : "Sam";
            ensureHist(s, r._i, "owner", old).push({ v: r.owner, by: "mira", at: "2 min ago" });
            s.ag[r._i + ":owner"] = { by: "mira", at: "2 min ago", n: 1 };
            s.cur = { i: r._i, c: ow };
          }
          if (T("clash")) {
            const r = rowAt(2);
            startEdit(o, id, s, r._i, ci("seats"), String(Number(r.seats) + 2));
            s.focusEd = false;
            agentEdit(id, { row: r._i, key: "seats", value: Number(r.seats) + 3, by: "mira" });
            commitEdit(o, id, s, {});
            s.cur = { i: r._i, c: ci("seats") };
          }
          if (T("history")) {
            const r = vr.slice(0, 8).find((x) => Number(x.seats) >= 9) || rowAt(3),
              cur = Number(r.seats);
            s.hist[r._i + ":seats"] = [
              { v: Math.max(1, cur - 6), by: "priya", at: "3 Nov" },
              { v: Math.max(1, cur - 3), by: "mira", at: "21 Nov" },
              { v: cur, by: "jordan", at: "Thursday 16:20" },
            ];
            s.cur = { i: r._i, c: ci("seats") };
            s.histOpen = { i: r._i, k: "seats" };
          }
          if (T("boardedit")) {
            const mv = vr.find((r) => r.plan === "Team");
            if (mv) {
              applyOps(
                o,
                id,
                s,
                [{ i: mv._i, k: "plan", old: mv.plan, v: "Business" }],
                `Moved ${mv.name} to Business.`,
              );
            }
            const first = view(id, s).find((r) => r.plan === TB(id).lanes?.[0]) || view(id, s)[0];
            const ce = TB(id).cardEdit;
            if (first && ce)
              s.edit = {
                i: first._i,
                k: ce,
                c: -1,
                val: String(first[ce]),
                orig: String(first[ce]),
                typed: false,
                dd: null,
                err: "",
                t0: s.tick,
                card: true,
              };
          }
          if (T("locked")) s.cur = { i: rowAt(1)._i, c: ci("amount") };
        }
        if (tk.includes("bulk")) {
          s.sel = new Set(view(id, s).map((r) => r._i));
          s.bdraft =
            id === "deals"
              ? `ask ${castName("otto")} to check these before the call`
              : `ask ${castName("mira")} to draft a check-in for these`;
        }
      }
    }
  }
  Object.assign(Z.f, {
    askFind,
    LINKT,
    addEntry,
    saveView,
    bulkSend,
    mAdd,
    display,
    buildTable,
    loadTable,
    act,
    srcKey,
    provOf,
    askSource,
    applyTokens,
  });
}
