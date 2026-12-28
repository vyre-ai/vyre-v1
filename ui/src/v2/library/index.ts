// The Library (round 8, next-library): a field, one sentence with pressable numbers, what the team touched today, and any kind opened in place.
// mount(el, ctx) draws it. Tokens: q=<text>, kind=tables|files|loops|apps|learned|vault, table=<id>, fill=<doc id>, pass=<token for the table>, still.
import { whoName } from "../../../../lib/who.ts";
import { castName } from '../cast.ts';
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mount as mountData } from "../data/index.ts";
import type { Counts, Index, Item, KindId, Touch, Touched } from "./queries.ts";

import { AG, DIRECT, IC, KIND, MARK, NAMES, NO_SCREEN, OWN, age, face, scan, templateLine, word } from "./bits.ts";
import { alsoHere, countLine, nothing, streamHead } from "./sentence.ts";
import { searchOver } from "./search.ts";
import { fragment, setMarkup } from "./markup.ts";
import { tidy } from "./tidy.ts";
import { loadLibrary } from "./load.ts";
import { waySayer } from "../shell/path-say.ts";
export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let dead = false;
  const ac = new AbortController();
  let index: Index | null = null;
  let counts: Counts | null = null;
  let touched: Touched = { projects: {}, touched: [] };
  let records: string[] = [];
  let unlisted: KindId[] = [];
  let child: Surface | null = null;
  let mo: MutationObserver | null = null;

  const S = {
    q: "",
    kind: null as string | null,
    table: null as string | null,
    more: {} as Record<string, boolean>,
    tk: "",
    pass: [] as string[],
    shared: {} as Record<string, boolean>,
    fill: {} as Record<string, boolean>,
    filled: {} as Record<string, string>,
    used: {} as Record<string, boolean>,
    why: {} as Record<string, string>,
  };
  const still = (): boolean => (ctx.start ?? []).includes("still");

  const itemsOf = (id: string): Item[] => index?.[id as KindId] ?? [];
  const { find, named, thingLine, closest } = searchOver(itemsOf);

  const sentence = (nw: boolean): string => (counts ? countLine(counts, nw, S.q ? null : S.kind) : "");
  /** A row that opens its thing, or, for a thing with no screen yet, a line that is only read. */
  const line = (it: { k: string; id: string }, cls: string, inner: string): string =>
    NO_SCREEN.has(it.k) ? `<div class="${cls}">${inner}</div>` : `<button class="${cls}" data-a="open" data-ok="${it.k}" data-oid="${esc(it.id)}">${inner}</button>`;
  const row = (it: Item, opt: { what?: string | undefined } = {}): string => {
    const who = it.who ? face(it.who, 22) : "";
    const a = it.t || age(it.m);
    return line(it, "lb-row", `
    <span class="lb-mark">${IC[MARK[it.k]]}</span>
    <span class="lb-tx"><b>${esc(it.name)}</b><i>${esc(opt.what ?? it.what ?? it.where ?? "")}</i>${it.exact && it.k === "running" ? '<u class="lb-ex">exact steps</u>' : ""}</span>
    <span class="lb-who">${who}</span><span class="lb-age">${esc(a)}</span>`);
  };
  const slotAll = (extra = ""): string =>
    `<div class="lb-slot"><button class="lb-ln" data-a="all" title="Everything" aria-label="Back to everything">${IC.back}</button><span class="lb-lab">${S.q ? "Results" : (KIND[S.kind ?? ""]?.label ?? "")}</span>${extra}</div>`;

  function stream(): string {
    const groups: Record<string, Touch[]> = {};
    touched.touched
      .slice()
      .sort((a, b) => a.m - b.m)
      .forEach((t) => {
        (groups[t.p] = groups[t.p] ?? []).push(t);
      });
    const order = Object.keys(groups).sort((a, b) => (groups[a]?.[0]?.m ?? 0) - (groups[b]?.[0]?.m ?? 0));
    const more = counts ? alsoHere(counts) : "";
    return (
      streamHead(touched) +
      order
        .map(
          (p) =>
            `<section class="lb-g"><button class="lb-gh" data-a="open" data-ok="project" data-oid="${esc(p)}">${esc(touched.projects[p] ?? p)}</button>${(groups[p] ?? []).map((t) => row({ ...t, k: t.k, m: t.m }, {})).join("")}</section>`,
        )
        .join("") +
      more
    );
  }
  function results(): string {
    const nm = named(S.q);
    const gs = find(S.q);
    const first = nm[0];
    const head = slotAll() + (first ? thingLine(S.q, first.it) : "");
    if (!gs.length) {
      const cl = closest(S.q);
      if (nm.length) {
        const seen = new Set<string>();
        const its = nm
          .map((x) => x.it)
          .filter((x) => !seen.has(x.k + x.id) && seen.add(x.k + x.id))
          .slice(0, 3);
        return head + `<section class="lb-g">${its.map((t) => row(t, { what: t.where })).join("")}</section>`;
      }
      if (cl.length) return head + `<p class="lb-note">Nothing is called “${esc(S.q)}”. The closest names:</p><section class="lb-g">${cl.map((t) => row(t, { what: t.where })).join("")}</section>`;
      return head + `<div class="lb-none"><p>Nothing in the Library matches “${esc(S.q)}”.</p><button class="lb-ln" data-a="ask">Ask ${castName("sage")} to look for it</button></div>`;
    }
    return (
      head +
      gs
        .map(({ g, hits }) => {
          const cap = S.more[g.id] ? hits.length : 5;
          const extra = hits.length - cap;
          return `<section class="lb-g"><div class="lb-gh plain"><span>${g.label}</span><em>${hits.length}</em></div>${hits.slice(0, cap).map((h) => row(h.it, { what: h.outside ? h.why : h.it.where })).join("")}${extra > 0 ? `<button class="lb-more" data-a="more" data-k="${g.id}">Show ${extra} more</button>` : ""}</section>`;
        })
        .join("")
    );
  }
  const plain = (id: string): string => (itemsOf(id).length ? `<section class="lb-g">${itemsOf(id).map((t) => row(t, { what: t.where })).join("")}</section>` : nothing(id, unlisted));

  /** A kind this surface draws itself: its rows with one action each. */
  const r2 = (it: Item, meta: string, act: string, why?: string): string =>
    `<div class="lb-r2">${line(it, "lb-row lb-rb", `<span class="lb-mark">${IC[MARK[it.k]]}</span><span class="lb-tx two"><b>${esc(it.name)}</b><i>${meta}</i></span><span class="lb-who">${it.who ? face(it.who, 22) : ""}</span>`)}${act}${why ? `<span class="lb-why" role="status">${esc(why)}</span>` : ""}</div>`;
  const who = (id: string | undefined): string => (id ? whoName(id, AG[id] ?? NAMES[id]) : "");
  function ownView(k: string): string {
    if (!itemsOf(k).length) return slotAll() + nothing(k, unlisted);
    if (k === "skills")
      return (
        slotAll() +
        `<section class="lb-g">` +
        itemsOf("skills")
          .map((s) => {
            const on = S.shared[s.id] ?? s.shared ?? false;
            return r2(s, `Learned by ${esc(who(s.who))} ${age(s.m)} ago, used ${s.uses ?? 0} times`, `<button class="lb-act${on ? " done" : ""}" data-a="share" data-id="${esc(s.id)}">${on ? "Shared with the Space" : "Share with the Space"}</button>`);
          })
          .join("") +
        `</section>`
      );
    if (k === "sessions")
      return (
        slotAll(`<button class="lb-ln r end" data-a="import"><span>Bring in more</span></button>`) +
        `<section class="lb-g">` +
        itemsOf("sessions")
          .map(
            (s) =>
              line({ k: "sessions", id: s.id }, "lb-row", `<span class="lb-mark">${IC.folder}</span><span class="lb-tx"><b>${esc(s.name)}</b><i>${[s.cc ? `${s.cc} from Claude Code` : "", s.cx ? `${s.cx} from Codex` : ""].filter(Boolean).join(", ")}</i></span><span class="lb-who"></span><span class="lb-age">${age(s.m)}</span>`),
          )
          .join("") +
        `</section>`
      );
    if (k === "templates")
      return (
        slotAll() +
        `<section class="lb-g">` +
        itemsOf("templates")
          .map((t) => {
            const used = S.used[t.id];
            return r2(
              t,
              `${templateLine(t)}${t.exact ? '. <u class="lb-ex">exact steps</u>' : ""}`,
              used ? `<span class="lb-act done">${t.who ? `Set up by ${esc(who(t.who))}` : "Set up"}</span>` : `<button class="lb-act" data-a="use" data-id="${esc(t.id)}">Use it</button>`,
              S.why[t.id],
            );
          })
          .join("") +
        `</section>`
      );
    if (k === "docs")
      return (
        slotAll() +
        `<section class="lb-g">` +
        itemsOf("docs")
          .map((d) => {
            const st = S.fill[d.id];
            const done = S.filled[d.id];
            const act = done
              ? `<span class="lb-act done">Filled for ${esc(done)}, waiting for your OK</span>`
              : st
                ? `<span class="lb-act pick">${records.map((r) => `<button class="lb-w" data-a="fill" data-id="${esc(d.id)}" data-r="${esc(r)}">${esc(r)}</button>`).join("")}</span>`
                : records.length ? `<button class="lb-act" data-a="fillopen" data-id="${esc(d.id)}">Fill from a record</button>` : "";
            return r2(d, `Word template, fills ${esc(d.blanks ?? "")}`, act);
          })
          .join("") +
        `</section>`
      );
    return "";
  }

  /** Files and tables are the data surface, mounted in place; the other kinds are plain lists here and open their own surface when pressed. */
  function drawKind(): void {
    const body = el.querySelector<HTMLElement>(".lb-body");
    if (!body) return;
    const kind = S.kind ?? "";
    const crumb = kind === "tables" && S.table ? `<span class="lb-sep">${IC.chev}</span><button class="lb-ln r" data-a="tables"><span>Tables</span></button>` : "";
    const tpl = kind === "loops" ? `<button class="lb-ln r end" data-a="kind" data-k="templates"><span>From templates</span></button>` : "";
    setMarkup(body, slotAll(crumb + tpl) + `<div class="lb-host" data-k="${esc(kind)}"><div class="lb-m"></div></div>`);
    const m = body.querySelector<HTMLElement>(".lb-m");
    if (!m) return;
    if (kind !== "tables" && kind !== "files") {
      m.replaceWith(fragment(plain(kind)));
      scan(body);
      return;
    }
    const view = kind === "files" ? "mounts" : S.table ? "table" : "tables";
    child = mountData(m, {
      view,
      ...(kind === "tables" && S.table ? { id: S.table } : {}),
      theme: ctx.theme,
      start: (still() ? ["still"] : []).concat(["nofield"], S.pass),
      data: ctx.data,
      now: ctx.now,
      later: ctx.later,
      onAction: (a) => ctx.onAction(a),
      onOpen: (x) => inner(x),
    });
    scan(body);
  }
  function inner(x: { kind: string; id?: string; view?: string; start?: string[] }): void {
    if (x.kind === "data" && S.kind === "tables") {
      if (x.id && x.id !== "mounts" && x.id !== "leads") {
        S.table = x.id;
        return draw();
      }
    }
    ctx.onOpen(x);
  }

  const sayWay = waySayer((a) => ctx.onAction(a));
  function wayNow(): Array<{ id: string; name: string }> {
    if (S.q) return [{ id: "results", name: "Results" }];
    const label = S.kind ? KIND[S.kind]?.label : undefined;
    return label ? [{ id: S.kind!, name: label }] : [];
  }

  function draw(): void {
    if (dead) return;
    sayWay(wayNow());
    const st = el.scrollTop;
    child?.unmount();
    child = null;
    const sw = el.querySelector<HTMLElement>(".lb-sw");
    const body = el.querySelector<HTMLElement>(".lb-body");
    if (!sw || !body) return;
    setMarkup(sw, sentence(el.clientWidth > 0 && el.clientWidth < 760));
    if (S.q) setMarkup(body, results());
    else if (S.kind && OWN.has(S.kind)) setMarkup(body, ownView(S.kind));
    else if (S.kind) drawKind();
    else setMarkup(body, stream());
    scan(body);
    tidy(body, S.kind, S.table);
    el.scrollTop = st;
    el.dataset.ready = "1";
  }

  function applyStart(): void {
    const tk = ctx.start ?? [];
    const key = tk.join("|");
    if (S.tk === key) return;
    S.tk = key;
    S.q = "";
    S.kind = null;
    S.table = null;
    S.more = {};
    S.pass = [];
    tk.forEach((x) => {
      if (x.indexOf("pass=") === 0) S.pass.push(x.slice(5));
      if (x.indexOf("q=") === 0) S.q = decodeURIComponent(x.slice(2));
      if (x.indexOf("kind=") === 0 && KIND[x.slice(5)]) S.kind = x.slice(5);
      if (x.indexOf("table=") === 0) {
        S.kind = "tables";
        S.table = x.slice(6);
      }
      if (x.indexOf("fill=") === 0) {
        S.kind = "docs";
        S.fill[x.slice(5)] = true;
      }
    });
  }

  function findText(text: string): void {
    S.q = String(text ?? "").trim();
    if (S.q) {
      S.kind = null;
      S.table = null;
    }
    S.more = {};
    draw();
  }

  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element).closest<HTMLElement>("[data-a]");
      if (!b || !el.contains(b)) return;
      const a = b.dataset.a;
      const id = b.dataset.id ?? "";
      const act = (x: { type: string; [k: string]: unknown }): void => ctx.onAction(x);
      const send = (name: string, input: unknown): void => void ctx.data.act(name, input).catch((e: unknown) => act({ type: "fault", name, message: String(e) }));
      if (a === "kind") {
        const k = b.dataset.k ?? "";
        const d = k === "vault" && !itemsOf(k).length ? { kind: "vault" } : DIRECT[k]; // with no keys yet, the Vault itself has the box to add one
        if (d) return ctx.onOpen({ ...d });
        S.q = "";
        S.kind = S.kind === k && !S.table ? null : k;
        S.table = null;
        draw();
      } else if (a === "tables") {
        S.table = null;
        draw();
      } else if (a === "all") {
        S.q = "";
        S.kind = null;
        S.table = null;
        draw();
      } else if (a === "more") {
        S.more[b.dataset.k ?? ""] = true;
        draw();
      } else if (a === "ask") act({ type: "ask", text: "Find " + S.q });
      else if (a === "thing") act({ type: "thing", id, text: S.q });
      else if (a === "share") {
        const was = S.shared[id] ?? itemsOf("skills").find((s) => s.id === id)?.shared ?? false;
        S.shared[id] = !was;
        send("library.share-skill", { id, on: !was });
        act({ type: "share-skill", id, on: !was });
        draw();
      } else if (a === "use") {
        S.used[id] = true;
        delete S.why[id];
        // "Set up" is only said of what was set up, and the numbers follow it.
        void ctx.data.act("library.use-template", { id }).then(recount, (e: unknown) => {
          delete S.used[id];
          const said = (e as { sentence?: unknown } | null)?.sentence;
          S.why[id] = typeof said === "string" ? said : "That was not set up.";
          act({ type: "fault", name: "library.use-template", message: String(e) });
          if (!dead) draw();
        });
        act({ type: "use-template", id });
        draw();
      } else if (a === "import") {
        send("library.import-sessions", {});
        act({ type: "import-sessions" });
      } else if (a === "fillopen") {
        S.fill[id] = true;
        draw();
      } else if (a === "fill") {
        const r = b.dataset.r ?? "";
        S.filled[id] = r;
        delete S.fill[id];
        send("library.fill", { id, record: r });
        act({ type: "fill", id, record: r });
        draw();
      } else if (a === "open") {
        const k = b.dataset.ok ?? "";
        const oid = b.dataset.oid ?? "";
        if (k === "data" && oid === "leads") return ctx.onOpen({ kind: "data", view: "table", id: oid });
        if (k === "doc") return ctx.onOpen({ kind: "file", id: oid });
        ctx.onOpen({ kind: k, id: oid });
      }
    },
    { signal: ac.signal },
  );

  function shell(): void {
    el.classList.add("v2-library");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.dataset.theme = ctx.theme;
    el.classList.toggle("still", still());
    el.innerHTML = `<div class="lb-col"><div class="lb-sw"></div><div class="lb-body"></div></div>`;
    const body = el.querySelector<HTMLElement>(".lb-body");
    if (body) {
      mo = new MutationObserver(() => tidy(body, S.kind, S.table));
      mo.observe(body, { childList: true, subtree: true });
    }
  }
  async function load(): Promise<void> {
    const r = await loadLibrary(ctx);
    if (dead) return;
    index = r.index;
    counts = r.counts;
    touched = r.touched;
    records = r.records;
    unlisted = r.unlisted;
    applyStart();
    draw();
  }
  async function recount(): Promise<void> {
    const r = await loadLibrary(ctx);
    if (dead) return;
    index = r.index;
    counts = r.counts;
    unlisted = r.unlisted;
    draw();
  }
  shell();
  void load();

  return {
    way(id) {
      if (id === "results") return;
      if (!id) {
        S.q = "";
        S.kind = null;
      }
      S.table = null;
      draw();
    },
    update(next) {
      ctx = { ...ctx, ...next };
      el.classList.toggle("dark", ctx.theme === "dark");
      el.dataset.theme = ctx.theme;
      if (next.data) void load();
      if (next.start) applyStart();
      if (index) draw();
    },
    say(text) {
      const q = String(text ?? "").trim();
      if (!q) return false;
      findText(q);
      return true;
    },
    hint: () => "Find in Library",
    unmount() {
      dead = true;
      ac.abort();
      mo?.disconnect();
      child?.unmount();
      el.replaceChildren();
      el.classList.remove("v2-library", "dark", "still");
      delete el.dataset.ready;
    },
  };
}
