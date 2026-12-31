// The Mail surface: Waiting, Mail, Texts and Today, worked by an agent. Ported from prototypes/next-mail (VyreMail).
// mount draws what model.ts says, and turns presses and typing into calls on it. No state outside the closure (surface rule 3).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { createModel } from "./model.ts";
import { waySayer } from "../shell/path-say.ts";

export type { Queries } from "./queries.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  let theme: "light" | "dark" = ctx.theme === "dark" ? "dark" : "light";
  let dead = false;
  let live = ctx;

  el.textContent = "";
  const root = document.createElement("div");
  root.className = "v2 v2-mail";
  root.dataset["theme"] = theme;
  el.appendChild(root);

  const model = createModel(
    {
      data: ctx.data,
      onAction: (a) => live.onAction(a),
      onOpen: (t) => live.onOpen(t),
      now: () => live.now(), later: (fn, ms) => { live.later(ms, fn); }, changed: () => { if (!dead) render(); },
    },
    { view: ctx.view, start: ctx.start, theme, id: ctx.id },
  );

  const sayWay = waySayer((a) => live.onAction(a));
  /** The letter that stands open on the screen, under Needs you or further down. */
  const openRow = (): HTMLElement | null => root.querySelector(".nr.open > .rh") as HTMLElement | null;
  /** The letter the address names ("" for none), kept until its row has arrived. */
  let wanted: string | null = null;
  const follow = (): void => {
    if (wanted === null) return;
    const row = openRow(), shown = row?.dataset["id"] ?? "";
    const to = wanted ? Array.from(root.querySelectorAll(".nr > button.rh") as ArrayLike<HTMLElement>).find((b) => b.dataset["id"] === wanted) : row;
    // no row for it (yet, or ever): a letter or conversation is read by itself, anything else waits for its row
    if (shown !== wanted && !to) { if (model.openOne(wanted)) wanted = null; return; }
    wanted = null;
    if (shown !== (to?.dataset["id"] ?? "") || (row && to === row)) pressOf(to!);
  };
  function render(): void {
    const old = root.querySelector(".sc") as HTMLElement | null;
    const top = model.state.noscroll ? 0 : old ? old.scrollTop : 0;
    model.state.noscroll = false;
    root.innerHTML = model.html(); // standard-ok: model.html wraps every value from data in esc(), tested in the hostile-input tests
    const nsc = root.querySelector(".sc") as HTMLElement | null;
    if (nsc) nsc.scrollTop = top;
    const af = root.querySelector("[data-focus]") as HTMLElement | null;
    if (af) { af.focus({ preventScroll: true }); af.removeAttribute("data-focus"); }
    const rv = model.state.reveal;
    if (rv && nsc) {
      model.state.reveal = null;
      const o = root.querySelector(rv) as HTMLElement | null;
      if (o) { const fit = o.offsetTop + o.offsetHeight + 24 - nsc.clientHeight; nsc.scrollTop = Math.max(0, Math.min(fit, o.offsetTop - 20)); }
    }
    const f = (globalThis as { VyFaces?: { scan?: (r: HTMLElement) => void } }).VyFaces;
    if (f && f.scan) f.scan(root);
    const id = openRow()?.dataset["id"] ?? "";
    const name = id ? model.subjectOf(id) : "";
    sayWay(name ? [{ id, name }] : []);
    follow();
  }

  /* "Write a new mail" in the window's More menu */
  root.addEventListener("mail-new", () => void model.press("new", {}), sig);
  root.addEventListener("input", (e) => {
    const t = e.target as HTMLElement & { value?: string };
    const v = t.value ?? "";
    if (t.dataset["draft"]) model.type("draft", t.dataset["draft"], v);
    else if (t.dataset["cdraft"]) model.type("cdraft", "", v);
    else if (t.dataset["cto"]) model.type("cto", "", v);
    else if (t.dataset["csubj"]) model.type("csubj", "", v);
  }, sig);

  const pressOf = (b: HTMLElement): void => { void model.press(b.dataset["a"] ?? "", { ...b.dataset } as Record<string, string>); };
  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("[data-a]") as HTMLElement | null;
    if (b && root.contains(b)) { wanted = null; pressOf(b); }
  }, sig);
  // a word you can press is a span with role=button: Enter and Space press it, as on a button
  root.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if ((e.key === "Enter" || e.key === " ") && t.getAttribute && t.getAttribute("role") === "button" && t.dataset["a"]) { e.preventDefault(); pressOf(t); }
  }, sig);

  render();
  void model.ready.then(() => { if (!dead) render(); });

  return {
    update(next) {
      live = { ...live, ...next };
      if (next.theme && next.theme !== theme) { theme = next.theme === "dark" ? "dark" : "light"; root.dataset["theme"] = theme; model.setTheme(theme); }
      if (next.view !== undefined) model.setView(next.view);
      if (typeof next.id === "string") { wanted = next.id; follow(); }
    },
    way(id) {
      const row = openRow();
      if (!id && row) void model.press(row.dataset["a"] ?? "", { id: row.dataset["id"] ?? "" });
    },
    say: (text) => model.say(text),
    hint: () => model.hint(),
    unmount() { dead = true; ac.abort(); el.textContent = ""; },
  };
}
