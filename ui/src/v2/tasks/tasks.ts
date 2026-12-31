// Tasks: one quiet list. What is yours first, then what you gave to others; finished ones when asked for. A press opens where the task is worked on; your own work is ticked off right here.
import { shape } from "../shape.ts";
import { esc } from "../esc.ts";
import { patch } from "../morph.ts";
import { ic } from "../shell/util.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { Ask } from "../shell/types.ts";
import type { Named, Place, Row } from "./queries.ts";
import { answersOf, answerWith, canFinish, closed, dueWord, found, sorted, stateWord } from "./rows.ts";

type Part = "mine" | "given";
/** Drawn at first in each part; "Show more" adds as many again. */
const PAGE = 100;
/** From this many on there is a field to find one. */
const LONG = 12;

const sentenceOf = (e: unknown): string => {
  const s = (e as { sentence?: unknown } | null)?.sentence;
  return typeof s === "string" ? s : "That did not work. Try again.";
};

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let gone = false;
  let off: (() => void)[] = [];
  const S = {
    done: false,
    rows: { mine: null, given: null } as Record<Part, Row[] | null>,
    failed: false,
    q: "",
    shown: { mine: PAGE, given: PAGE } as Record<Part, number>,
    /** the requests among them that wait on the person, by id */
    asks: new Map<string, Ask>(),
    /** the one task a link or a search asked for, until it was found */
    wanted: first.id ?? "",
    /** a task asked for that is in neither list: shown by itself */
    named: null as { title: string; text: string } | null,
    me: "",
    names: new Map<string, string>(),
    /** a task that no chat holds, opened in the list: its own words */
    open: new Map<string, string>(),
    said: new Map<string, string>(),
    busy: new Set<string>(),
    /** the last one ticked off, for Undo */
    ticked: null as { id: string; title: string; state: string } | null,
  };
  const nameOf = (id: string): string => S.names.get(id) ?? "";

  const rowHtml = (r: Row, part: Part): string => {
    const id = esc(r.id);
    const other = part === "given" || r.who !== S.me ? r.who : r.by;
    const name = other && other !== S.me ? nameOf(other) : "";
    const who = name ? `${other === r.who ? "With" : "From"} ${name}` : "";
    const due = dueWord(r, ctx.now());
    const words = S.open.get(r.id);
    const said = S.said.get(r.id);
    const two = answersOf(S.asks.get(r.id));
    const off = S.busy.has(r.id) ? ' aria-disabled="true"' : "";
    const answers = two ? `<div class="tk-two"><button class="tk-b on" data-act="yes" data-id="${id}"${off}>${esc(two.yes)}</button><button class="tk-b" data-act="no" data-id="${id}"${off}>${esc(two.no)}</button></div>` : "";
    const tick = canFinish(r, S.me)
      ? `<button class="tk-tick" data-act="finish" data-id="${id}" aria-label="Finish ${esc(r.title)}" title="Finish"${off}>${ic("check")}</button>`
      : `<span class="tk-tick${closed(r) ? " on" : ""}" aria-hidden="true">${r.state === "done" ? ic("check") : ""}</span>`;
    return `<li class="tk-row" data-key="${id}">${tick}<div class="tk-in"><button class="tk-main" data-act="open" data-id="${id}"${words === undefined ? "" : ' aria-expanded="true"'}><b>${esc(r.title)}</b><span class="tk-s">${[who, stateWord(r)].filter(Boolean).map(esc).join(", ")}</span></button>${
      words === undefined ? "" : `<p class="tk-more">${esc(words)}</p>`
    }${answers}${said ? `<p class="tk-err" role="alert">${esc(said)}</p>` : ""}</div>${due ? `<span class="tk-due${due.late ? " late" : ""}">${esc(due.text)}</span>` : ""}</li>`;
  };

  const partHtml = (part: Part, title: string, all: Row[]): string => {
    if (all.length === 0) return "";
    const left = all.length - S.shown[part];
    return `<section data-key="${part}"><h2>${title}</h2><ul class="tk-list">${all.slice(0, S.shown[part]).map((r) => rowHtml(r, part)).join("")}</ul>${left > 0 ? `<button class="tk-w" data-act="more" data-id="${part}">Show ${Math.min(left, PAGE)} more</button>` : ""}</section>`;
  };

  const listHtml = (): string => {
    if (S.failed) return `<p class="tk-q" data-key="failed">The tasks could not be read. <button class="tk-w" data-act="again">Try again</button></p>`;
    if (!S.rows.mine || !S.rows.given) return `<div data-key="wait">${shape("rows", 4)}</div>`;
    const { mine, given } = sorted(S.rows.mine, S.rows.given);
    const [a, b] = [found(mine, S.q, nameOf), found(given, S.q, nameOf)];
    if (a.length + b.length > 0) return partHtml("mine", "Yours", a) + partHtml("given", "Given to others", b);
    const none = S.q.trim() ? "Nothing here has these words." : S.done ? "Nothing finished yet." : "No open tasks.";
    return `<p class="tk-q" data-key="none">${none}</p>`;
  };

  const namedHtml = (): string => (S.named ? `<section data-key="named"><h2>The one you opened</h2><ul class="tk-list"><li class="tk-row"><div class="tk-in"><p><b>${esc(S.named.title)}</b></p><p class="tk-more">${esc(S.named.text)}</p></div></li></ul></section>` : "");

  const draw = (): void => {
    if (gone) return;
    el.classList.add("v2", "v2-tasks");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.setAttribute("data-theme", ctx.theme);
    const count = (S.rows.mine?.length ?? 0) + (S.rows.given?.length ?? 0);
    const find = count >= LONG || S.q ? `<input class="tk-find" id="tk-find" type="search" placeholder="Find a task" aria-label="Find a task" autocomplete="off">` : "";
    const t = S.ticked;
    const note = t ? `<p class="tk-note" data-key="note" role="status"><span>${esc(t.state === "done" ? `Finished: ${t.title}` : `Handed in to be checked: ${t.title}`)}</span>${t.state === "done" ? '<button class="tk-w" data-act="undo">Undo</button>' : ""}</p>` : "";
    patch(el, `<div class="tk"><div class="tk-h"><h1>Tasks</h1><button class="tk-w" data-act="done" aria-pressed="${S.done}">${S.done ? "Show open" : "Show finished"}</button></div>${find}${note}${namedHtml()}${listHtml()}</div>`); // standard-ok: every value in these strings goes through esc() where it is put in, tested with hostile words
  };

  /** Read both parts and keep following them. An answer for the other list (open or finished) is dropped. */
  const load = async (): Promise<void> => {
    for (const f of off) f();
    off = [];
    const done = S.done;
    const mineStill = (): boolean => !gone && done === S.done;
    S.failed = false;
    S.rows = { mine: null, given: null };
    draw();
    const take = (part: Part) => (v: unknown): void => {
      if (!mineStill() || !Array.isArray(v)) return;
      S.rows[part] = v as Row[];
      S.failed = false;
      draw();
    };
    off = (["mine", "given"] as const).map((part) => ctx.data.watch(`tasks.${part}`, { done }, take(part)));
    off.push(ctx.data.watch("tasks.asks", {}, (v) => { if (mineStill()) { takeAsks(v); draw(); } }));
    void readAsks().then(draw);
    /* what a watch already brought stays on the page; what is still missing is said */
    const [mine, given] = await Promise.all([ctx.data.get("tasks.mine", { done }), ctx.data.get("tasks.given", { done })]).catch(() => [null, null]);
    take("mine")(mine);
    take("given")(given);
    if (!mineStill()) return;
    S.failed = !S.rows.mine || !S.rows.given;
    draw();
    if (!S.failed) seek();
  };

  const takeAsks = (v: unknown): void => {
    if (Array.isArray(v)) S.asks = new Map((v as Ask[]).map((a) => [a.id, a]));
  };
  /** Without them the list still stands: a request then opens the chat that asked. */
  const readAsks = async (): Promise<void> => {
    const v = await ctx.data.get("tasks.asks", {}).catch(() => null);
    if (!gone) takeAsks(v);
  };

  /** Shows the task a link or a search named: open ones first, then the finished ones. */
  const seek = (): void => {
    const id = S.wanted;
    if (!id) return;
    const part = (["mine", "given"] as const).find((p) => S.rows[p]?.some((r) => r.id === id));
    if (part) {
      S.wanted = "";
      S.shown[part] = Math.max(S.shown[part], S.rows[part]!.length);
      void open(id, false).then(() => el.querySelector(`.tk-row[data-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" }));
    } else {
      if (S.done) {
        S.wanted = "";
        void name(id);
      }
      S.done = !S.done;
      void load();
    }
  };

  /** In neither list, so it is someone else's: read it by itself. */
  const name = async (id: string): Promise<void> => {
    const p = (await ctx.data.get("tasks.place", { id }).catch(() => null)) as Place | null;
    if (gone) return;
    S.named = { title: p?.title || "That task could not be read", text: p?.text || "" };
    draw();
  };

  const again = async (): Promise<void> => {
    const done = S.done;
    const [mine, given] = await Promise.all([ctx.data.get("tasks.mine", { done }), ctx.data.get("tasks.given", { done }), readAsks()]).catch(() => [null, null]);
    if (gone || done !== S.done) return;
    if (Array.isArray(mine)) S.rows.mine = mine as Row[];
    if (Array.isArray(given)) S.rows.given = given as Row[];
  };

  const rowOf = (id: string): Row | undefined => S.rows.mine?.find((r) => r.id === id) ?? S.rows.given?.find((r) => r.id === id);

  /** `go`: also leave for the chat or goal it lives in. */
  const open = async (id: string, go = true): Promise<void> => {
    if (go && S.open.delete(id)) return draw();
    S.said.delete(id);
    try {
      const p = (await ctx.data.get("tasks.place", { id })) as Place | null;
      if (gone) return;
      if (p?.open && go) return void ctx.onOpen({ ...p.open, title: rowOf(id)?.title ?? "" });
      S.open.set(id, p?.text || "Nothing more was written about this task.");
    } catch (e) {
      S.said.set(id, sentenceOf(e));
    }
    draw();
  };

  const answer = async (id: string, yes: boolean): Promise<void> => {
    const a = S.asks.get(id);
    if (!a || S.busy.has(id)) return;
    S.busy.add(id);
    S.said.delete(id);
    draw();
    try {
      const { act, input } = answerWith(a, yes);
      await ctx.data.act(act, input);
      S.asks.delete(id);
      await again();
    } catch (e) {
      S.said.set(id, sentenceOf(e));
    }
    S.busy.delete(id);
    draw();
  };

  const change = async (a: "tasks.finish" | "tasks.reopen", id: string, title: string): Promise<void> => {
    if (S.busy.has(id)) return;
    S.busy.add(id);
    S.said.delete(id);
    draw();
    try {
      const v = (await ctx.data.act(a, { id })) as { state?: string } | null;
      S.ticked = a === "tasks.finish" ? { id, title, state: v?.state || "done" } : null;
      await again();
    } catch (e) {
      /* a refused Undo is said where Undo was: the row is not on the page any more */
      if (rowOf(id)) S.said.set(id, sentenceOf(e));
      else if (S.ticked) S.ticked = { id, title: `${title}. ${sentenceOf(e)}`, state: "done" };
    }
    S.busy.delete(id);
    draw();
  };

  const click = (e: Event): void => {
    const b = (e.target as Element | null)?.closest<HTMLElement>("[data-act]");
    if (!b || !el.contains(b)) return;
    const id = b.dataset["id"] ?? "";
    switch (b.dataset["act"]) {
      case "open": return void open(id);
      case "finish": return void change("tasks.finish", id, rowOf(id)?.title ?? "");
      case "yes": return void answer(id, true);
      case "no": return void answer(id, false);
      case "undo": return S.ticked ? void change("tasks.reopen", S.ticked.id, S.ticked.title) : undefined;
      case "more": S.shown[id as Part] += PAGE; return draw();
      case "again": return void load();
      case "done":
        S.done = !S.done;
        S.ticked = null;
        S.shown = { mine: PAGE, given: PAGE };
        return void load();
    }
  };
  const input = (e: Event): void => {
    const t = e.target as HTMLInputElement;
    if (t.id !== "tk-find") return;
    S.q = t.value;
    S.shown = { mine: PAGE, given: PAGE };
    draw();
  };

  const names = async (): Promise<void> => {
    const [me, all] = await Promise.all([ctx.data.get("session.me").catch(() => null), ctx.data.get("session.principals").catch(() => null)]);
    S.me = (me as Named | null)?.id ?? "";
    S.names = new Map((Array.isArray(all) ? (all as Named[]) : []).map((p) => [p.id, p.name]));
    draw();
  };

  el.addEventListener("click", click);
  el.addEventListener("input", input);
  const offNames = ctx.data.watch("session.principals", {}, () => void names());
  void names();
  void load();
  return {
    update(c) {
      const id = c.id !== ctx.id ? c.id : undefined;
      ctx = { ...ctx, ...c };
      draw();
      if (id) {
        S.wanted = id;
        S.named = null;
        if (S.rows.mine && S.rows.given) seek();
      }
    },
    hint: () => "Ask for something to be done",
    unmount() {
      gone = true;
      offNames();
      for (const f of off) f();
      el.removeEventListener("click", click);
      el.removeEventListener("input", input);
      el.innerHTML = "";
      el.classList.remove("v2", "v2-tasks", "dark");
    },
  };
}
