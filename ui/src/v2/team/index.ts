// Team: everyone, one agent, one person, making a new agent and letting an outside one join. All state is inside mount().
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountJoin } from "./join.ts";
import { listHtml } from "./list.ts";
import { loadEveryone, loadSheet } from "./model.ts";
import type { Everyone, Sheet } from "./model.ts";
import { mountNew } from "./new.ts";
import type { Child } from "./new.ts";
import { agentHtml, personHtml, tabOf } from "./profile.ts";
import type { Look, Tab } from "./profile.ts";
import type { Model } from "./queries.ts";

export function mount(
  el: HTMLElement,
  ctx0: SurfaceCtx,
): Surface & { say(t: string, files?: File[]): boolean; hint(): string } {
  let ctx = ctx0;
  let gone = false;
  let gen = 0;
  const ac = new AbortController();
  let at = ctx.id ?? "";
  let everyone: Everyone | null = null;
  let sheet: Sheet | null = null;
  let child: Child | null = null;
  let failed = false;
  let note = "";
  let left = "";
  let tab: Tab | undefined;
  let asking = false;
  let editing: Look["editing"] = "";
  let models: Model[] | "failed" | null = null;

  el.classList.add("v2", "v2-team");
  el.tabIndex = -1;

  const person = () => everyone?.people.find((p) => p.id === at);
  const isAgent = (): boolean => !!everyone?.members.some((m) => m.id === at);
  const name = (): string => sheet?.who.name ?? "";
  /** the agent whose page this is, by the name in the list, so the box knows it before the whole page is read */
  const agent = (): string => everyone?.members.find((m) => m.id === at)?.name ?? "";

  /** The window is called after the agent on its page. Told a moment later: the shell may still be mounting this screen. */
  let called = "Team";
  function tell(): void {
    void Promise.resolve().then(() => {
      const title = agent() || "Team";
      if (gone || title === called) return;
      called = title;
      ctx.onAction({ type: "title", title });
    });
  }

  function body(): string {
    if (failed)
      return `<p class="undo">Team could not be read. <button class="lk" data-a="retry">Try again</button></p>`;
    if (!everyone) return `<p class="undo">Opening Team.</p>`;
    const p = person();
    if (p) return personHtml(p, everyone, asking);
    if (at && isAgent()) {
      if (!sheet) return `<p class="undo">Opening.</p>`;
      const teams = [...new Set(everyone.members.flatMap((m) => (m.team ? [m.team] : [])))];
      const manage = everyone.admin || sheet.who.ownerId === everyone.me;
      return agentHtml(sheet, everyone, {
        tab: tabOf(sheet, tab),
        now: ctx.now(),
        me: everyone.me,
        manage,
        asking,
        editing,
        models,
        teams,
      });
    }
    return listHtml(everyone, left);
  }

  function draw(): void {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    if (child) return;
    const spot = (x: HTMLElement): string => ["a", "k", "id", "i"].map((k) => x.dataset[k] ?? "").join("|");
    const active = el.ownerDocument.activeElement as HTMLElement | null;
    const had = active && el.contains(active) && active.dataset["a"] ? spot(active) : "";
    const top = el.scrollTop;
    const said = note ? `<p class="undo" role="alert">${esc(note)}</p>` : "";
    el.innerHTML = said + body(); // standard-ok: every value from data goes through esc()
    el.scrollTop = top;
    const field = el.querySelector<HTMLInputElement>("form input");
    if (field) field.focus({ preventScroll: true });
    else if (had)
      Array.from(el.querySelectorAll<HTMLElement>("[data-a]"))
        .find((x) => spot(x) === had)
        ?.focus({ preventScroll: true });
    // Escape is heard here, so a redraw that took the focus away gives it back to the screen
    if (at && !el.contains(el.ownerDocument.activeElement)) el.focus({ preventScroll: true });
  }

  const drop = (): void => {
    child?.unmount();
    child = null;
  };

  function childScreen(): void {
    if (!everyone || child) return;
    el.innerHTML = "<div></div>"; // standard-ok: an empty box for the child screen
    el.dataset["theme"] = ctx.theme;
    const box = el.firstElementChild as HTMLElement;
    const members = everyone.members;
    child =
      at === "new"
        ? mountNew(box, ctx, { members, made: (id) => go(id), join: () => go("join") })
        : mountJoin(box, ctx, { members, back: () => go("") });
  }

  /** `quiet`: read again behind a page that already shows the team, so a read that fails leaves it as it is */
  async function load(quiet = false): Promise<void> {
    const g = ++gen;
    failed = false;
    try {
      const all = await loadEveryone(ctx.data);
      if (g !== gen) return;
      everyone = all;
      tell();
      if (at === "new" || at === "join") return childScreen();
      if (at && isAgent()) {
        draw();
        const s = await loadSheet(ctx.data, at);
        if (g !== gen) return;
        sheet = s;
      }
      draw();
    } catch {
      if (g !== gen || quiet) return;
      failed = true;
      draw();
    }
  }

  function go(to: string): void {
    drop();
    at = to;
    sheet = null;
    tab = undefined;
    asking = false;
    editing = "";
    note = "";
    if (to) left = "";
    el.scrollTop = 0;
    draw();
    tell();
    ctx.onAction({ type: "at", id: to });
    void load();
  }

  /** Words from the box on an agent\x27s page go into the person\x27s main chat with it, which then opens. */
  let sends = 0;
  async function send(text: string): Promise<void> {
    const id = at;
    const title = agent();
    note = "";
    try {
      const { threadId } = (await ctx.data.act("team.main", { id })) as { threadId: string };
      await ctx.data.act("team.post", { threadId, text, key: `team:${id}:${ctx.now()}:${++sends}` });
      ctx.onOpen({ kind: "chat", id: threadId, title });
    } catch (e) {
      ctx.onAction({ type: "unsent", text });
      note = (e as { sentence?: string }).sentence ?? "That did not send. Try again.";
      draw();
    }
  }

  /** A huddle is held in a chat: here, the main one. */
  async function huddle(): Promise<void> {
    note = "";
    try {
      const { threadId } = (await ctx.data.act("team.main", { id: at })) as { threadId: string };
      ctx.onOpen({ kind: "huddle", id: threadId, view: "huddle" });
    } catch (e) {
      note = (e as { sentence?: string }).sentence ?? "The huddle did not start. Try again.";
      draw();
    }
  }

  /** One effect, then the page is read again. A refusal is said in the words the product gave. */
  async function act(run: () => Promise<unknown>, after: () => void = () => undefined): Promise<void> {
    note = "";
    try {
      await run();
    } catch (e) {
      note = (e as { sentence?: string }).sentence ?? "That did not work. Try again.";
      return draw();
    }
    editing = "";
    asking = false;
    after();
    await load();
  }

  /** The list opens at once and fills when the accounts have answered. */
  async function pickModel(): Promise<void> {
    const id = at;
    editing = "model";
    models = null;
    draw();
    let got: Model[] | "failed" = "failed";
    try {
      got = ((await ctx.data.get("team.models", { id })) as { models: Model[] } | null)?.models ?? "failed";
    } catch {
      got = "failed"; // said in the list itself, with Try again
    }
    if (gone || at !== id || editing !== "model") return;
    models = got;
    draw();
  }

  function press(d: DOMStringMap): void {
    const id = at;
    switch (d["a"]) {
      case "open":
      case "person":
        return go(d["id"] ?? "");
      case "new":
        return go("new");
      case "all":
        return go("");
      case "retry":
        return void load();
      case "autos":
        return ctx.onOpen({ kind: "autos" });
      case "invite":
        return ctx.onOpen({ kind: "settings", view: "team" });
      case "talk":
        return ctx.onOpen({ kind: "agent", id, title: name() });
      case "huddle":
        return void huddle();
      case "message":
        return ctx.onOpen({ kind: "person", id, title: person()?.name ?? "" });
      case "chat":
        return ctx.onOpen({ kind: "chat", id: d["id"] ?? "", title: d["title"] ?? "" });
      case "tab":
        tab = d["k"] as Tab;
        return draw();
      case "edit":
        if (d["k"] === "model") return void pickModel();
        editing = d["k"] as Look["editing"];
        return draw();
      case "cancel":
        editing = "";
        return draw();
      case "ask":
      case "suspend-ask":
      case "keep":
        asking = d["a"] !== "keep";
        return draw();
      case "model":
        return void act(() => ctx.data.act("team.model", { id, model: d["id"] ?? "" }));
      case "line":
        return void act(() => ctx.data.act("team.line", { id, act: d["k"], asks: d["asks"] === "1" }));
      case "forget":
        return void act(() => ctx.data.act("team.forget", { id, line: sheet?.taught[Number(d["i"])] ?? "" }));
      case "pause":
        return void act(() => ctx.data.act(sheet?.who.status === "paused" ? "team.resume" : "team.pause", { id }));
      case "suspend":
      case "letback":
        return void act(() => ctx.data.act(d["a"] === "suspend" ? "team.suspend" : "team.letback", { id }));
      case "remove": {
        const was = name();
        return void act(
          () => ctx.data.act("team.remove", { id }),
          () => {
            left = was;
            at = "";
            sheet = null;
          },
        );
      }
    }
  }

  el.addEventListener(
    "click",
    (e) => {
      if (child) return;
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      if (b && el.contains(b)) press(b.dataset);
    },
    { signal: ac.signal },
  );
  el.addEventListener(
    "submit",
    (e) => {
      if (child) return;
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      const value = (form.elements.namedItem("v") as HTMLInputElement).value.trim();
      const kind = form.dataset["k"];
      const id = at;
      if (!value) {
        editing = "";
        return draw();
      }
      if (kind === "role") void act(() => ctx.data.act("team.role", { id, role: value }));
      else if (kind === "team") void act(() => ctx.data.act("team.join", { id, team: value }));
      else void act(() => ctx.data.act("team.teach", { id, line: value }));
    },
    { signal: ac.signal },
  );
  el.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || (!at && !editing)) return;
      e.preventDefault();
      e.stopPropagation();
      if (editing || asking) {
        editing = "";
        asking = false;
        return draw();
      }
      go("");
    },
    { signal: ac.signal },
  );

  draw();
  void load();

  // The open list follows changes: who needs you is the first thing read. A watch begins with what load() reads anyway.
  const follows = ["team.list", "team.asks", "team.busy"].map((q) => {
    let first = true;
    return ctx.data.watch(q, {}, () => {
      if (!first && !at) void load(true);
      first = false;
    });
  });

  return {
    update(next) {
      const moved = "id" in next && (next.id ?? "") !== at;
      ctx = { ...ctx, ...next };
      if (moved) go(next.id ?? "");
      else draw();
    },
    say(text, files) {
      if (child) return child.say(text) ?? false;
      if (files?.length || !agent()) return false;
      void send(text);
      return true;
    },
    hint: () => child?.hint() ?? (agent() ? `Message ${agent()}` : "Who do you need?"),
    unmount() {
      gone = true;
      gen += 1;
      drop();
      ac.abort();
      for (const stop of follows) stop();
      el.innerHTML = "";
    },
  };
}
