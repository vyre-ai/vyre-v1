// Team: everyone, one agent, one person, making a new agent and letting an outside one join. All state is inside mount().
import { esc } from "../esc.ts";
import { fromSaved } from "../saved.ts";
import { shape } from "../shape.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountJoin } from "./join.ts";
import { listHtml } from "./list.ts";
import { loadEveryone, loadSheet } from "./model.ts";
import { agentShape, fromDevice } from "./device-first.ts";
import type { Everyone, Sheet } from "./model.ts";
import { mountNew } from "./new.ts";
import type { Child } from "./new.ts";
import { agentHtml, personHtml, tabOf } from "./profile.ts";
import type { Look, Tab } from "./profile.ts";
import type { Model } from "./queries.ts";
import { noWork, readJobs, readPosts } from "./work.ts";

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface & { say(t: string, files?: File[]): boolean; hint(): string } {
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
  // a face pressed in the Forum asks for what this agent did
  let tab: Tab | undefined = at && ctx.view === "work" ? "work" : undefined;
  let work = noWork();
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

  /** Who is open here, and whether on Work: the window keeps it in its address. */
  const place = (): void => ctx.onAction({ type: "at", id: at, ...(tab === "work" ? { view: "work" } : {}) });

  function body(): string {
    if (failed) return `<p class="undo">Team could not be read. <button class="lk" data-a="retry">Try again</button></p>`;
    if (!everyone) return at ? agentShape("") : `<div class="tl"><h1>Team</h1>${shape("tiles")}</div>`;
    const p = person();
    if (p) return personHtml(p, everyone, asking);
    if (at && isAgent()) {
      if (!sheet) return agentShape(agent(), everyone.members.find((m) => m.id === at)?.face);
      const teams = [...new Set(everyone.members.flatMap((m) => (m.team ? [m.team] : [])))];
      const manage = everyone.admin || sheet.who.ownerId === everyone.me;
      return agentHtml(sheet, everyone, { tab: tabOf(sheet, tab), now: ctx.now(), me: everyone.me, manage, asking, editing, models, teams, work });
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
    else if (had) Array.from(el.querySelectorAll<HTMLElement>("[data-a]")).find((x) => spot(x) === had)?.focus({ preventScroll: true });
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

  /** What this device saved, on the page before the Space answers; what it answers then replaces it. */
  async function early(g: number): Promise<void> {
    const saved = await fromDevice(ctx.data, isAgent() || !everyone ? at : "", everyone);
    // the Space was quicker, or another page was opened
    if (!saved || gone || g !== gen || failed || (everyone && (sheet || !saved.sheet))) return;
    everyone ??= saved.everyone;
    if (at === "new" || at === "join") return;
    if (at && isAgent()) sheet ??= saved.sheet;
    tell();
    draw();
  }

  /** `quiet`: read again behind a page that already shows the team, so a read that fails leaves it as it is */
  async function load(quiet = false): Promise<void> {
    const g = ++gen;
    failed = false;
    if (!quiet) void early(g);
    if (!everyone) {
      const was = await fromSaved(ctx.data, loadEveryone);
      if (g !== gen) return;
      // the list only: the pages under it (a new agent, joining) start from what the Space says now
      if (was && at !== "new" && at !== "join") {
        everyone = was;
        tell();
        draw();
      }
    }
    try {
      const all = await loadEveryone(ctx.data);
      if (g !== gen) return;
      everyone = all;
      tell();
      if (at === "new" || at === "join") return childScreen();
      // an agent taken away leaves the list, so its page is never read and its refusal never heard: ask once, and the refused reads leave the device
      if (at && !isAgent() && !person()) void ctx.data.peek?.("team.profile", { id: at }).then((kept) => (kept ? loadSheet(ctx.data, at) : null)).catch(() => null); // standard-ok: the answer is for the saved copy, not the screen
      if (at && isAgent()) {
        draw();
        const s = await loadSheet(ctx.data, at);
        if (g !== gen) return;
        sheet = s;
        if (tab === "work") openWork();
      }
      draw();
    } catch {
      if (g !== gen || quiet) return;
      failed = true;
      draw();
    }
  }

  /** Work is read afresh each time it is opened, both halves side by side. */
  function openWork(): void {
    work = noWork();
    void half("jobs");
    void half("posts");
  }
  async function half(which: string | undefined, more = false): Promise<void> {
    const w = work;
    await (which === "jobs" ? readJobs : readPosts)(ctx.data, at, w, more);
    if (!gone && w === work && tab === "work") draw();
  }

  function go(to: string, on?: Tab): void {
    drop();
    at = to;
    sheet = null;
    tab = on;
    work = noWork();
    asking = false;
    editing = "";
    note = "";
    if (to) left = "";
    el.scrollTop = 0;
    draw();
    tell();
    place();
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
        if (tab === "work") openWork();
        place();
        return draw();
      case "work-again":
      case "work-more":
        return void half(d["k"], d["a"] === "work-more");
      case "post":
        return ctx.onOpen({ kind: "forum", at: d["id"] ?? "" });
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
      case "rename":
        return void act(() => ctx.data.act("team.rename", { id, name: d["name"] ?? "" }));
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
      const asked = next.view === "work" && !!at;
      if (moved) go(next.id ?? "", next.view === "work" ? "work" : undefined);
      else if (asked && !child && tab !== "work") {
        tab = "work";
        openWork();
        draw();
        place();
      } else {
        // the address went back to the page without its work
        if (next.view !== undefined && !asked && tab === "work") tab = undefined;
        draw();
      }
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
