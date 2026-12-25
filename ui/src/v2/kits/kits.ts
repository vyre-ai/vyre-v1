// Ready-made: the one list of Kits, for a new company (setup lands here, with Skip) and for later (one line in Settings opens it).
// A row opens in place to say what comes with it; one button adds it; then the first thing to do is one press away.
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { Change, KitRow, Offer } from "./queries.ts";
import { shape } from "../shape.ts";

type Row = KitRow & { offer: Offer };
interface State {
  rows: Row[] | null;
  company: string;
  failed: boolean;
  open: string;
  contents: Record<string, Change[] | "failed">;
  busy: string;
  said: Record<string, string>;
}

/** What a Kit brings, in the words people use. Page layouts and other parts nobody chooses a Kit for are left out. */
const GROUPS: readonly [string, readonly string[]][] = [
  ["Agents", ["agent"]],
  ["Forms", ["form"]],
  ["Automations", ["journey", "automation", "runbook"]],
  ["Tables", ["record_type"]],
];
const nameOf = (c: Change): string => c.title.replace(/^(Add|Change|Remove) /, "");

/** A company whose name has one of a Kit's words sees that Kit first; otherwise the list is by title. */
export function ordered(rows: readonly Row[], company: string): Row[] {
  const said = new Set(company.toLowerCase().split(/[^a-z0-9]+/));
  const fits = (r: Row): number => (r.offer.words.some((w) => said.has(w)) ? 0 : 1);
  return [...rows].sort((a, b) => fits(a) - fits(b) || a.offer.title.localeCompare(b.offer.title));
}

const refusal = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.startsWith("permission.")) return "Only an owner or admin of your company can add this. Ask one of them.";
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  /* a sentence that already says what to press stands alone: it may also say that part of it was added */
  if (typeof sentence === "string" && sentence.includes("Press Add")) return sentence;
  return `It was not added. ${typeof sentence === "string" ? `${sentence} ` : ""}Press Add to try again.`;
};

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let gone = false;
  const S: State = { rows: null, company: "", failed: false, open: "", contents: {}, busy: "", said: {} };
  /* setup lands on "w/kits/first" */
  const first = ctx.id === "first";

  const contentsHtml = (r: Row): string => {
    const c = S.contents[r.kitId];
    if (c === undefined) return `<p class="kt-q">Reading what comes with it.</p>`;
    if (c === "failed") return `<p class="kt-q">What comes with it could not be read. <button class="kt-w" data-a="retry" data-id="${esc(r.kitId)}">Try again</button></p>`;
    const lines = GROUPS.map(([label, kinds]) => {
      const names = c.filter((x) => kinds.includes(x.kind)).map(nameOf);
      return names.length ? `<dt>${label}</dt><dd>${names.map(esc).join(", ")}</dd>` : "";
    }).join("");
    return `<dl class="kt-dl">${lines}</dl>`;
  };

  const bodyHtml = (r: Row): string => {
    if (r.installed) return `<div class="kt-body"><button class="kt-btn" data-a="first" data-id="${esc(r.kitId)}">${esc(r.offer.first)}</button></div>`;
    const said = S.said[r.kitId];
    /* the button being pressed is only marked off: a disabled one drops the keyboard's place */
    const busy = S.busy === r.kitId;
    const off = busy ? ' aria-disabled="true"' : S.busy !== "" || !Array.isArray(S.contents[r.kitId]) ? " disabled" : "";
    return `<div class="kt-body">${contentsHtml(r)}${said ? `<p class="kt-err" role="alert">${esc(said)}</p>` : ""}<button class="kt-btn" data-a="add" data-id="${esc(r.kitId)}"${off}>${busy ? "Adding" : "Add"}</button></div>`;
  };

  const rowHtml = (r: Row): string => {
    const open = S.open === r.kitId;
    return `<li class="kt-row${open ? " on" : ""}"><button class="kt-head" data-a="open" data-id="${esc(r.kitId)}" aria-expanded="${open}"><span class="kt-t"><b>${esc(r.offer.title)}</b><span>${esc(r.offer.summary)}</span></span>${r.installed ? "<em>Added</em>" : ""}</button>${open ? bodyHtml(r) : ""}</li>`;
  };

  const listHtml = (): string => {
    if (S.failed) return `<p class="kt-q">The list could not be read. <button class="kt-w" data-a="reload">Try again</button></p>`;
    if (S.rows === null) return shape("rows", 5);
    if (S.rows.length === 0) return `<p class="kt-q">There is nothing ready-made to add yet.</p>`;
    return `<ul class="kt-list">${ordered(S.rows, S.company).map(rowHtml).join("")}</ul>`;
  };

  /* the whole list is drawn anew, so the keyboard's place is noted first and given back: the same button, or its row when that one is gone */
  const heldNow = (): (() => void) => {
    const act = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
    if (!act?.dataset?.["a"] || !el.contains(act)) return () => {};
    const { a, id } = act.dataset;
    return () => {
      const all = Array.from(el.querySelectorAll<HTMLButtonElement>("[data-a]")).filter((b) => b.dataset["id"] === id && !b.disabled);
      (all.find((b) => b.dataset["a"] === a) ?? all.find((b) => b.dataset["a"] === "open"))?.focus();
    };
  };

  const draw = (): void => {
    if (gone) return;
    const giveBack = heldNow();
    el.classList.add("v2", "v2-kits");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.setAttribute("data-theme", ctx.theme);
    const foot = first ? `<div class="kt-foot"><button class="kt-w" data-a="skip">${S.rows?.some((r) => r.installed) ? "Done" : "Skip"}</button></div>` : "";
    el.innerHTML = `<div class="kt"><h1>Start from something ready-made</h1><p class="kt-lead">Each one comes with agents, forms and tables you can change later.</p>${listHtml()}${foot}</div>`; // standard-ok: every value in these strings goes through esc() where it is put in, tested with hostile names
    giveBack();
  };

  const kitsNow = async (): Promise<KitRow[]> => ((await ctx.data.get("kits.list")) as { kits?: KitRow[] } | null)?.kits ?? [];

  const load = async (): Promise<void> => {
    S.failed = false;
    S.rows = null;
    draw();
    try {
      const [kits, space] = await Promise.all([kitsNow(), ctx.data.get("session.space").catch(() => null)]);
      S.rows = kits.filter((k): k is Row => k.offer !== undefined);
      S.company = String((space as { name?: unknown } | null)?.name ?? "");
    } catch {
      S.failed = true;
    }
    draw();
  };

  const readContents = async (kitId: string): Promise<void> => {
    delete S.contents[kitId];
    draw();
    try {
      const v = (await ctx.data.get("kits.contents", { kitId })) as { changes?: Change[] } | null;
      S.contents[kitId] = v?.changes ?? "failed";
    } catch {
      S.contents[kitId] = "failed";
    }
    draw();
  };

  const add = async (kitId: string): Promise<void> => {
    if (S.busy) return;
    S.busy = kitId;
    delete S.said[kitId];
    draw();
    let added = true;
    try {
      await ctx.data.act("kits.add", { kitId });
    } catch (e) {
      /* somebody else may have added it meanwhile: then there is nothing left to do */
      added = await kitsNow().then((k) => k.some((x) => x.kitId === kitId && x.installed), () => false);
      if (!added) S.said[kitId] = refusal(e);
    }
    S.busy = "";
    const row = S.rows?.find((r) => r.kitId === kitId);
    if (row && added) row.installed = true;
    draw();
  };

  const click = (e: Event): void => {
    const b = (e.target as Element | null)?.closest<HTMLElement>("[data-a]");
    if (!b || !el.contains(b)) return;
    const a = b.dataset["a"];
    const id = b.dataset["id"] ?? "";
    const row = S.rows?.find((r) => r.kitId === id);
    if (a === "open") {
      S.open = S.open === id ? "" : id;
      if (S.open && !row?.installed && !Array.isArray(S.contents[id])) void readContents(id);
      else draw();
    } else if (a === "retry") void readContents(id);
    else if (a === "reload") void load();
    else if (a === "add") void add(id);
    else if (a === "first" && row) ctx.onOpen({ kind: "data", id: row.offer.type });
    else if (a === "skip") ctx.onOpen({ kind: "home" });
  };

  el.addEventListener("click", click);
  void load();
  return {
    update(c) {
      ctx = { ...ctx, ...c };
      draw();
    },
    hint: () => "Ask for something ready-made",
    unmount() {
      gone = true;
      el.removeEventListener("click", click);
      el.innerHTML = "";
      el.classList.remove("v2", "v2-kits", "dark");
    },
  };
}
