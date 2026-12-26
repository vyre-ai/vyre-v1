// Vyre for Chrome: the side panel (head with the thread switcher, the conversation, the held card, the Overview with Spent) and the capsule, over the same data as the desktop.
// mount(el, ctx): ctx.view is "side" or "capsule"; ctx.id is the project (side) or the tab (capsule). All state lives inside mount; every effect goes through ctx.data.act.
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { AgentsAccess, Capsule, GoalSnap, Side, Thread } from "./queries.ts";
import { capsule, heldCard, newUi, sidePanel } from "./view.ts";
import type { Data, SpendBy, Ui } from "./view.ts";

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  const ui: Ui = newUi();
  const data: Partial<Data> = {};
  let thread: string | undefined;
  let alive = true;
  let loaded = false;
  let stopPoll: () => void = () => undefined;
  let stops: (() => void)[] = [];

  const isCap = (): boolean => ctx.view === "capsule";
  const id = (): string => ctx.id ?? "calls";
  const proj = (): string => (isCap() ? data.capsule?.project?.id : data.side?.project.id) ?? id();
  const tell = (a: { type: string; [k: string]: unknown }): void => ctx.onAction(a);

  for (const t of ctx.start ?? []) {
    if (t === "overview") ui.page = "overview";
    else if (t === "threads") ui.thOpen = true;
    else if (t === "spent") {
      ui.page = "overview";
      ui.spentOpen = true;
    } else if (t.startsWith("by=")) ui.spendBy = t.slice(3) as SpendBy;
  }

  const draw = (): void => {
    if (!alive) return;
    el.classList.add("v2", "v2-chrome", `v-${isCap() ? "capsule" : "side"}`);
    if (ctx.theme === "dark") el.setAttribute("data-theme", "dark");
    else el.removeAttribute("data-theme");
    const d: Data = { side: data.side as Side, threads: data.threads ?? [], snap: data.snap ?? null, capsule: data.capsule ?? null, agents: data.agents ?? null };
    const empty = loaded ? (isCap() ? '<div class="vcx-cap vcx-glass"><span class="vcx-lb vcx-grey">Nothing here yet.</span></div>' : '<p class="vcx-ref">Nothing here yet.</p>') : "";
    if (isCap()) el.innerHTML = d.capsule ? capsule(d, ui) : empty; // standard-ok: view.ts escapes every value from data with esc()
    else el.innerHTML = data.side ? sidePanel(d, ui) : empty; // standard-ok: view.ts escapes every value from data with esc()
  };

  const names = (): string[] => (isCap() ? ["chrome.capsule"] : ["chrome.side", "chrome.threads", "goal.snap", "chrome.agents"]);
  const input = (q: string): unknown =>
    q === "chrome.capsule" ? { tab: id() } : q === "chrome.agents" ? {} : q === "goal.snap" ? { id: data.side?.goalId ?? id() } : q === "chrome.threads" ? { project: proj() } : { project: proj(), ...(thread ? { thread } : {}) };
  const put = (q: string, v: unknown): void => {
    if (q === "chrome.side") data.side = v as Side;
    else if (q === "chrome.threads") data.threads = v as Thread[];
    else if (q === "goal.snap") data.snap = v as GoalSnap;
    else if (q === "chrome.agents") data.agents = v as AgentsAccess;
    else data.capsule = v as Capsule;
  };

  /** The held cards are told apart by id. When only a held card changed (the same act held again with more requests), that card is replaced where it stands: no second card, nothing else redrawn, no flicker. */
  const sameButHeld = (a: Side, b: Side): boolean => JSON.stringify({ ...a, held: a.held.map((h) => h.id) }) === JSON.stringify({ ...b, held: b.held.map((h) => h.id) });
  const patchHeld = (prev: Side | undefined, next: Side): boolean => {
    if (!prev || ui.page !== "chat" || !sameButHeld(prev, next)) return false;
    for (const h of next.held) {
      if (JSON.stringify(prev.held.find((x) => x.id === h.id)) === JSON.stringify(h)) continue;
      const card = el.querySelector(`[data-held="${h.id.replace(/["\\]/g, "")}"]`) as HTMLElement | null;
      if (!card) return false;
      card.outerHTML = heldCard(h); // standard-ok: heldCard escapes every value from data with esc()
    }
    return true;
  };
  /** Take one answer in; true when the screen needs a full draw. */
  const commit = (q: string, v: unknown): boolean => {
    const prev = data.side;
    put(q, v);
    return q !== "chrome.side" || !v || !patchHeld(prev, v as Side);
  };

  async function reload(): Promise<void> {
    let dirty = false;
    const where = (): string => `${ctx.view}|${ctx.id}|${thread ?? ""}`;
    const at = where();
    for (const q of names()) {
      try {
        const v = await ctx.data.get(q, input(q));
        if (where() !== at) return; // another project or thread was opened since, and reads its own
        if (alive && commit(q, v)) dirty = true;
      } catch { // standard-ok: a failed read keeps what was shown
        if (where() !== at) return;
      }
    }
    loaded = true;
    // nothing pushes a held card that grows, so the side reads again on the host's clock
    stopPoll();
    if (alive && !isCap()) stopPoll = ctx.later(5000, () => void reload());
    if (dirty || !data.side && !data.capsule) draw();
  }
  const subscribe = (): void => {
    stops.forEach((s) => s());
    stops = names().map((q) =>
      ctx.data.watch(q, input(q), (v) => {
        if (!alive) return;
        if (commit(q, v)) draw();
      }),
    );
  };
  const act = async (name: string, body: unknown): Promise<void> => {
    ui.notice = "";
    try {
      await ctx.data.act(name, body);
    } catch (e) {
      // the answer to a card that failed is said in its own words (a card that changed: "It changed. Look again."), and the cards are read again so what shows is what is true
      if (name === "chrome.approve" || name === "chrome.hold") ui.notice = (e as { sentence?: string }).sentence || "That did not go through. Look again.";
    }
    await reload();
    if (ui.notice) draw();
  };

  const send = (text: string): void => {
    const t = text.trim();
    if (!t) return;
    ui.draft = "";
    void act("chrome.send", { thread: data.side?.thread.id ?? "", text: t, ...(isCap() ? { once: true } : {}) });
    tell({ type: "send", project: proj(), text: t, once: isCap() });
  };

  const onClick = (e: Event): void => {
    const b = (e.target as Element | null)?.closest?.("[data-a]") as HTMLElement | null;
    if (!b || !el.contains(b)) return;
    const a = b.dataset.a ?? "";
    const k = b.dataset.id ?? "";
    const h = data.side?.held.find((x) => x.id === k);
    if (a === "overview") {
      ui.page = "overview";
      ui.thOpen = false;
      draw();
    } else if (a === "back" || a === "backchat") {
      ui.page = "chat";
      draw();
    } else if (a === "threads") {
      ui.thOpen = !ui.thOpen;
      draw();
    } else if (a === "thdone") {
      ui.thDone = !ui.thDone;
      draw();
    } else if (a === "thread") {
      thread = k;
      ui.thOpen = false;
      subscribe();
      void reload();
      tell({ type: "thread", project: proj(), thread: k });
    } else if (a === "newth") {
      ui.thOpen = false;
      void act("chrome.thread.new", { project: proj() });
    } else if (a === "spent") {
      ui.spentOpen = !ui.spentOpen;
      draw();
    } else if (a === "agents") {
      const open = !(data.agents?.open ?? false);
      void act(open ? "chrome.agents.open" : "chrome.agents.close", {});
      tell({ type: "agents", open });
    } else if (a === "spby") {
      ui.spendBy = k as SpendBy;
      draw();
    } else if (a === "approve" && h) {
      void act("chrome.approve", { id: h.id, kind: h.kind, ...(h.taskId ? { taskId: h.taskId } : {}), ...(h.digest ? { digest: h.digest } : {}) });
      tell({ type: "approve", project: proj(), what: h.kind, cost: h.cost ?? "", count: h.count ?? 0 });
    } else if (a === "hold" && h) {
      void act("chrome.hold", { id: h.id, ...(h.taskId ? { taskId: h.taskId } : {}), ...(h.holdId ? { holdId: h.holdId } : {}) });
      tell({ type: "hold", project: proj() });
    } else if (a === "stop") {
      void act("chrome.stop", {});
      tell({ type: "stop" });
    } else if (a === "resume") {
      void act("chrome.stop", { resume: true });
      tell({ type: "stop", resume: true });
    } else if (a === "go") {
      const i = el.querySelector("[data-cin]") as HTMLInputElement | null;
      send(i?.value ?? ui.draft);
    } else if (a === "project") ctx.onOpen({ kind: "project", id: proj() });
    else if (a === "mic") tell({ type: "voice" });
    else if (a === "history" || a === "smaller" || a === "close") tell({ type: a });
  };
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLInputElement | null;
    if (t?.matches?.("[data-cin]") && e.key === "Enter") send(t.value);
    else if (e.key === "Escape") {
      if (ui.thOpen) {
        ui.thOpen = false;
        draw();
      } else if (ui.page === "overview") {
        ui.page = "chat";
        draw();
      } else tell({ type: "close" });
    }
  };
  const onInput = (e: Event): void => {
    const t = e.target as HTMLInputElement | null;
    if (t?.matches?.("[data-cin]")) ui.draft = t.value;
    else if (t?.matches?.("[data-thq]")) {
      ui.thQ = t.value;
      draw();
      const n = el.querySelector("[data-thq]") as HTMLInputElement | null;
      if (n) {
        n.focus();
        n.setSelectionRange(n.value.length, n.value.length);
      }
    }
  };
  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey as EventListener);
  el.addEventListener("input", onInput);

  draw();
  subscribe();
  void reload();

  return {
    update(next: Partial<SurfaceCtx>): void {
      const prev = `${ctx.view}|${ctx.id}`;
      ctx = { ...ctx, ...next };
      if (`${ctx.view}|${ctx.id}` !== prev) {
        for (const k of Object.keys(data)) delete (data as Record<string, unknown>)[k];
        thread = undefined;
        subscribe();
        void reload();
      } else draw();
    },
    hint: () => "Ask about this page, or say what to do here",
    unmount(): void {
      alive = false;
      stopPoll();
      stops.forEach((s) => s());
      stops = [];
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKey as EventListener);
      el.removeEventListener("input", onInput);
      el.innerHTML = "";
    },
  };
}
