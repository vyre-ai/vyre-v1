// A row page: what happened on the left in the order it happened; beside it what is next, the facts with their source, and who keeps it.
// Writing here is a note on the row that names the keeper: an agent answers under it, a person is asked in Needs you.
import { esc as E } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { HIDDEN, loadRow, dayWords, type RowEvent, type RowPage } from "./row-load.ts";
import { faceSvg } from "../faces/draw.ts";
import { BACK } from "./format.ts";
import { mountFiles } from "./row-files.ts";
import type { RowFiles } from "./row-files.ts";

const MARK: Record<RowEvent["kind"], string> = { person: "", agent: "Agent", outside: "From outside", app: "" };

const two = (n: number): string => String(n).padStart(2, "0");
const clockWords = (at: number): string => {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** An agent has its drawn face; a person the first letter of their name. */
const pic = (id: string, name: string): string =>
  id.startsWith("agt_") ? `<span class="v2-faces rw-pic">${faceSvg(id, 24, "resting")}</span>` : id ? `<span class="rw-pic rw-letter">${E(name.slice(0, 1))}</span>` : `<span class="rw-dot"></span>`;

const eventHtml = (e: RowEvent, i: number): string => {
  const who = e.who || "Someone";
  const mark = MARK[e.kind] && e.who !== MARK[e.kind] ? `<span class="rw-mark ${e.kind}">${MARK[e.kind]}</span>` : "";
  const body = e.open ? `<button class="rw-link" data-a="ev" data-i="${i}">${E(e.text)}</button>` : E(e.text);
  return `<li class="rw-ev ${e.kind}">${pic(e.actorId, who)}<div><b>${E(who)}</b>${mark}<p>${body}</p></div><time>${clockWords(e.at)}</time></li>`;
};

function history(p: RowPage, now: number): string {
  if (!p.events.length) return `<p class="rw-empty">Nothing has happened here yet.</p>`;
  let day = "";
  return `<ol class="rw-list">${p.events
    .map((e, i) => {
      const d = dayWords(e.at, now);
      const head = d === day ? "" : `<li class="rw-day">${d}</li>`;
      day = d;
      return head + eventHtml(e, i);
    })
    .join("")}</ol>`;
}

function beside(p: RowPage): string {
  const next = p.next.length ? p.next.map((n) => `<p>${E(n)}</p>`).join("") : `<p class="rw-empty">Nothing is planned.</p>`;
  const facts = p.facts.length
    ? p.facts.map((f) => `<div class="rw-f"><span>${E(f.name)}</span><b>${E(f.value)}</b>${f.source ? `<small${f.outside ? ` class="outside"` : ""}>${E(f.source)}</small>` : ""}</div>`).join("")
    : `<p class="rw-empty">No facts yet.</p>`;
  const keeper = p.keeper ? `<p class="rw-who">${pic(p.keeper.id, p.keeper.name)}<b>${E(p.keeper.name)}</b></p>` : `<p class="rw-empty">Nobody keeps this yet.</p>`;
  return `<aside class="rw-side"><section><h4>Next</h4>${next}</section><section><h4>Facts</h4>${facts}</section><section><h4>Kept by</h4>${keeper}</section></aside>`;
}

export function mountRow(el: HTMLElement, ctx0: SurfaceCtx): Surface & { hint(): string } {
  let ctx = ctx0;
  // what is drawn again stands in its own place: a window that is open over the page is not drawn away with it
  const pane = el.ownerDocument.createElement("div");
  pane.className = "rw-page";
  el.append(pane);
  let page: RowPage | null = null;
  let files: RowFiles | null = null;
  let dead = false;
  let problem = "";
  let missing = false;
  let off: (() => void) | null = null;
  const id = ctx.id ?? "";
  const [type = "", ...rest] = id.split("~");
  const recordId = rest.join("~");
  el.classList.add("v2-data");

  const hint = (): string => (page?.writable ? (page.keeper ? `Write to ${page.keeper.name}` : "Leave a note") : "");

  function draw(): void {
    if (dead) return;
    const scroll = el.scrollTop;
    const old = el.querySelector<HTMLInputElement>(".rw-box input");
    const typed = old?.value ?? "";
    // drawn again while someone is writing: the cursor stays where it was
    const at: [number | null, number | null] | null = old && old === el.ownerDocument.activeElement ? [old.selectionStart, old.selectionEnd] : null;
    if (!page) {
      const stuck = problem
        ? `<p>${missing ? "" : `<button class="lk" data-a="retry">Try again</button> `}<button class="lk" data-a="list">Back to the list</button></p>`
        : "";
      pane.innerHTML = `<div class="dt-pane"><p class="rw-note"${problem ? ` role="alert"` : ""}>${E(problem || "Opening.")}</p>${stuck}</div>`; // standard-ok: the one value is escaped
    } else {
      const back = page.list ? `<button class="dt-back" data-a="back">${BACK}<span>${E(page.list.name)}</span></button>` : "";
      const notes = [
        page.replying.length ? `<p class="rw-note">${E(page.replying.join(", "))} is answering.</p>` : "",
        page.cut.length ? `<p class="rw-note">Only the newest are shown here. Older ${E(page.cut.join(", "))} are not.</p>` : "",
        page.partly ? `<p class="rw-note">Some of this could not be read. Open it again in a moment.</p>` : "",
        problem ? `<p class="rw-note" role="alert">${E(problem)}</p>` : "",
      ].join("");
      const box = page.writable && ctx.ownBox ? `<form class="rw-box dt-fld"><input aria-label="${E(hint())}" placeholder="${E(hint())}" autocomplete="off"></form>` : "";
      const had = el.ownerDocument.activeElement;
      pane.innerHTML = `<div class="rw">${back}<h2 class="dt-title">${E(page.title)}</h2><div class="rw-cols"><div class="rw-main">${history(page, ctx.now())}${notes}${box}</div>${beside(page)}</div></div>`; // standard-ok: every value inside goes through E (escape) in the functions that build these parts
      if (type !== "db") {
        files ??= mountFiles(el, () => ctx, { type, recordId });
        pane.querySelector(".rw-side section:last-child")?.before(files.node);
        if (had instanceof HTMLElement && files.node.contains(had)) had.focus({ preventScroll: true });
      }
      const input = el.querySelector<HTMLInputElement>(".rw-box input");
      if (input) input.value = typed;
      if (input && at) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(at[0], at[1]);
      }
    }
    el.scrollTop = scroll;
    el.dataset["ready"] = "1";
  }

  async function load(): Promise<void> {
    try {
      page = await loadRow(ctx.data, id, ctx.now());
      problem = problem.startsWith("Not sent") ? problem : "";
    } catch (e) {
      const x = e as { sentence?: string; code?: string };
      // a database's own sentences already say what to do
      missing = type !== "db" && HIDDEN.test(x.code ?? "");
      if (!page) problem = missing ? "This is not here, or you may not see it." : (x.sentence ?? "This could not be read. Try again in a moment.");
    }
    draw();
  }

  async function write(text: string): Promise<void> {
    const keeper = page?.keeper;
    problem = "";
    try {
      await ctx.data.act("data.row.write", { type, recordId, text, ...(keeper ? { mentions: [{ kind: keeper.agent ? "agent" : "person", id: keeper.id }] } : {}) });
    } catch (e) {
      problem = `Not sent: ${(e as { sentence?: string }).sentence ?? "try again in a moment."} You wrote: ${text}`;
    }
    await load();
  }

  const say = (text: string): boolean => {
    const v = text.trim();
    if (!v || !page?.writable) return false;
    void write(v);
    return true;
  };

  const click = (e: Event): void => {
    const b = (e.target as Element).closest<HTMLElement>("[data-a]");
    if (!b) return;
    if (b.dataset["a"] === "retry") {
      problem = "";
      draw();
      void load();
    }
    if (b.dataset["a"] === "list") ctx.onOpen(type === "db" ? { kind: "files" } : type ? { kind: "data", id: type } : { kind: "data" });
    if (b.dataset["a"] === "back" && page?.list) ctx.onOpen({ kind: "data", id: page.list.id });
    const open = b.dataset["a"] === "ev" ? page?.events[Number(b.dataset["i"])]?.open : undefined;
    if (open) ctx.onOpen(open);
  };
  const submit = (e: Event): void => {
    e.preventDefault();
    const input = el.querySelector<HTMLInputElement>(".rw-box input");
    if (input && say(input.value)) input.value = "";
  };
  el.addEventListener("click", click);
  el.addEventListener("submit", submit);
  draw();
  // an agent answers under the note later: the page follows the notes
  if (type !== "db") off = ctx.data.watch("data.row.comments", { type, recordId }, () => { if (page) void load(); });
  void load();

  return {
    update(next: Partial<SurfaceCtx>): void {
      ctx = { ...ctx, ...next };
      draw();
    },
    say,
    hint,
    unmount(): void {
      dead = true;
      off?.();
      files?.unmount();
      el.removeEventListener("click", click);
      el.removeEventListener("submit", submit);
      el.replaceChildren();
      el.classList.remove("v2-data");
      delete el.dataset["ready"];
    },
  };
}
