// What a press does: the table of `data-act` handlers, opening a window, Away, search, switching Space, and reading the data in.
import { openCustomize } from "../customize/customize.ts";
import { oneSide } from "./activity.ts";
import { needsOf } from "./live.ts";
import { keep } from "./box.ts";
import { startInBox } from "../begin.ts";
import { startProject } from "./first-project.ts";
import { readStarts } from "./drafts.ts";
import { openOld } from "../older.ts";
import type { OlderId } from "../older.ts";
import { editedHere, newPlace } from "../more.ts";
import { openPath, pathChat, pathHome, pathPick } from "./path-open.ts";
import { drawAsked, speaksTo, staying } from "./box.ts";
import { recentFolders, usedFolder } from "../files/folder-memory.ts";
import type { App } from "./app.ts";
import { allPanes, clearForPage, closePane, closeTab, fill, focusPane, openPane, pageOn, paneFor, shelvePane, toggleWall, unshelve } from "./stage.ts";
import { clearAskNotice, notice } from "./ask.ts";
import { sayHello } from "./hello.ts";
import { openMore } from "./tabs.ts";
import { placeOf, targetOf } from "./place.ts";
import { newStage } from "./stage.ts";
import type { Target } from "./stage.ts";
import type { Ask, CatchUp, Counts, Hit, Project, Screen, Space, SpaceRef } from "./types.ts";
import type { HitList } from "./queries.ts";
import { findProject, known, NOT_HERE, unlisted, remember } from "./find-project.ts";
import { CHECK_STEPS } from "./home.ts";
import { noOldWork } from "./old-work.ts";
import { missedPresses } from "./missed.ts";
import { reminderPresses } from "./reminders.ts";
import { trayPresses } from "./tray-acts.ts";
import { oldWorkPresses, continueOld } from "./old-work-do.ts";
import { personOf } from "./util.ts";
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";
import { dayOf } from "./old-work.ts";
import { chatArchive } from "./chat-archive.ts";
import { markArchived, projectArchive } from "./project-archive.ts";
import { chatLines, namedChats, type OldChat } from "./chat-list.ts";
import { openReportProblem } from "../../States/report-event.ts";

const PLACES: Array<[string, string, string]> = [["mail", "Mail", "envelope"], ["files", "Files", "folder"], ["library", "Library", "lib"], ["settings", "Settings", "gear"]];
/** Screens a person looks for by name. The product's search reads what people made, never its own screens, so these are offered beside its answer. */
const screensNamed = (typed: string, shared: boolean): Hit[] =>
  typed.length < 2
    ? []
    : ([["dashboard", "Dashboard", "panes"], ["tv", shared ? "TV" : "Personal TV", "monitor"]] as const)
        .filter(([, title]) => title.toLowerCase().startsWith(typed) || title.toLowerCase().split(" ").some((w) => w.startsWith(typed)))
        .map(([id, title, icon]): Hit => ({ kind: "place", id, title, sub: "Place", icon }));
/** The width of .sg-menu (shell.css). */
const MORE_W = 270;
const two = (n: number): string => String(n).padStart(2, "0");
/** The clock time Away began, in the person's own time, from the app's clock. */
/** How many chats search shows before anything is typed. */
const LATEST = 5;

export const hhmm = (ms: number): string => `${two(new Date(ms).getHours())}:${two(new Date(ms).getMinutes())}`;

export interface Actions {
  /** The `data-act` table: one handler per name. */
  table: Record<string, (b: HTMLElement) => void>;
  palQuery(q: string): Promise<void>;
  palPick(h: Hit): void;
  openPalette(only?: boolean): Promise<void>;
  send(): void;
  /** Words written on a request card in the need-you panel. */
  typedAnswer(field: HTMLInputElement): void;
}

/** The panel's button can be pressed once something is picked or written. */
function readyToAnswer(card: HTMLElement, picks: readonly string[], text: string): void {
  const yes = card.querySelector<HTMLButtonElement>('[data-act="approve"]');
  if (!yes) return;
  yes.dataset["pick"] = picks.join(" ");
  yes.disabled = !picks.length && !text.trim();
}

/** Somebody is in the middle of writing: the field under their cursor has words in it. An empty message box is not writing. */
function writing(): boolean {
  const el = (globalThis as { document?: { activeElement?: unknown } }).document?.activeElement as { tagName?: string; value?: unknown; isContentEditable?: boolean; textContent?: string | null } | null | undefined;
  if (!el) return false;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return String(el.value ?? "").trim() !== "";
  return !!el.isContentEditable && !!el.textContent?.trim();
}

export function installActions(app: App): Actions {
  const { S, ctx, flIn } = app;
  const idOf = (b: HTMLElement): number => Number(b.dataset["id"]);

  app.go = (t: Target, how: { agent?: boolean } = {}) => {
    /* an agent or a person opens as the chat with them */
    if ((t.kind === "agent" || t.kind === "person") && t.id) return openChat({ kind: t.kind, id: t.id, title: t.title ?? "Chat" }, staying(app), how);
    if (t.kind === "home") return void app.goPlace("");
    /* Customize is a bar over the screen you are on, not a window; an agent does not put it up */
    if (t.kind === "customize") return how.agent ? false : openCustomize(app);
    /* a task has no window of its own: it opens where it is worked on */
    if (t.kind === "task" && t.id) {
      const still = staying(app);
      /* an agent shows the task itself beside the chat: where it is worked on is another chat, or this one */
      return app.get("shell.task", { taskId: t.id }).then(async (o) => (still() ? (await app.go((how.agent ? null : o) ?? { kind: "tasks", id: t.id as string }, how)) === true : false), () => missing(how, still));
    }
    /* a project's main chat opens in its project; who may read only the chat gets the chat */
    if (t.kind === "chat" && t.mainOf) {
      const { mainOf, ...alone } = t;
      const whole: Target = { kind: "project", id: mainOf, view: t.id };
      if (!unlisted(whole, known(app))) return app.go(whole, how);
      const still = staying(app);
      return findProject(app, mainOf).then(async (found) => (still() ? (await app.go(found ? whole : alone, how)) === true : false));
    }
    if (unlisted(t, known(app))) {
      const still = staying(app);
      return findProject(app, t.id!).then(async (found) => (found && still() ? (await app.go(t, how)) === true : missing(how, still)));
    }
    let p = paneFor(t, known(app));
    if (!p) return false;
    /* an agent never changes which chat is in front: the one it opens stands beside it */
    if (how.agent && p.conv && S.stage.panes[0]?.conv && !S.stage.panes.some((x) => x.key === p!.key)) p = paneFor({ ...t, beside: true }, known(app)) ?? p;
    if (how.agent && p.conv && !S.stage.panes.some((x) => x.key === p.key)) return false;
    S.lost = "";
    /* a menu or the palette the person has open is not closed for an agent */
    if (!how.agent) app.closeLayers();
    const was = app.live.has(p.key);
    const pane = allPanes(S.stage).find((x) => x.key === p.key);
    if (pane && t.kind === "forum" && t.at) Object.assign(pane, { at: p.at, target: p.target });
    if (pane && t.kind === "team" && t.id && t.view) Object.assign(pane, { at: p.at, view: p.view, target: p.target });
    /* Settings, AI accounts: a window already open is told which account to open, or the plain list */
    const settingsAi = t.kind === "settings" && t.id === "ai";
    const accountAt = settingsAi && t.at ? t.at : undefined;
    if (pane && settingsAi) Object.assign(pane, { at: p.at, target: p.target });
    const thread = p.surface === "room" && p.project && t.view ? { view: t.view } : undefined;
    if (pane && thread) Object.assign(pane, { view: p.view, target: p.target });
    const spot = openPane(S.stage, p, how.agent ? { ...how, typing: writing() } : how);
    /* a small window shows one side: what an agent opens waits behind the chat */
    const behind = how.agent && spot === 1 && oneSide();
    if (behind) {
      S.stage.focus = 0;
      const waits = S.stage.panes[1];
      if (waits) waits.fresh = true;
    }
    app.renderStage();
    /* a window that was open already is shown the thing inside it that was pressed */
    const inside = thread ?? (p.spot ? { spot: p.spot } : t.kind === "forum" ? t.at && { id: t.at } : t.kind === "team" && t.id && t.view && { id: t.id, view: t.view });
    if (was && inside) app.live.get(p.key)?.surface?.update(inside);
    if (was && settingsAi) app.live.get(p.key)?.surface?.update({ id: accountAt ?? "ai" });
    /* the same for one part of Settings, as "Invite" on the Team page asks for */
    if (was && t.kind === "settings" && !t.id && t.view) app.live.get(p.key)?.surface?.update({ view: t.view });
    if (t.begin) app.live.get(p.key)?.surface?.begin?.(t.begin);
    /* Team chosen again while it shows a profile goes back to everyone */
    if (t.kind === "team" && !t.id) app.live.get(p.key)?.surface?.update({ id: "" });
    /* the agent says it is open only when it is in front of the person */
    return !(how.agent && (spot < 0 || behind));
  };
  /** A place that is not there: the person who pressed is told; an agent's request just fails, and the screen stays as it is. */
  const missing = (how: { agent?: boolean }, still: () => boolean): false => {
    if (!how.agent && still()) app.lose();
    return false;
  };
  app.lose = () => {
    S.lost = NOT_HERE;
    app.closeLayers();
    toggleWall(S.stage, true);
    app.render();
  };
  /** A press with no line of its own: what the server refused is said above the bar. */
  const said = (name: Parameters<App["tell"]>[0], input?: unknown): Promise<boolean> =>
    app.tell(name, input).then((why) => (why === null ? true : (notice(app, why), false)));
  app.setAway = (on) => {
    S.menu = null;
    if (on) {
      void said("shell.away", { on }).then((ok) => {
        if (!ok) ((S.awayOn = null), app.renderTop());
      });
      S.awayOn = hhmm(ctx.now());
      S.catchup = null;
      app.renderTop();
      app.renderLayers();
      return;
    }
    const since = S.awayOn;
    S.awayOn = null;
    /* back: the server lets what waited through and writes the catch-up (shell.away.clear). It waits under the count at the top: nothing opens over what the person is doing */
    void said("shell.away.clear").then(async (ok) => {
      if (!ok) return void ((S.awayOn = since), app.renderTop());
      const c = await app.get("shell.catchup");
      S.catchup = c ?? null;
      app.renderTop();
      app.renderLayers();
    });
  };
  app.spend = async () => {
    /* one answer for every card. When the spend log cannot answer, the goals' own figures stay; a project it does not name has spent nothing, which is shown as nothing (L59) */
    const got = await app.get("shell.spend").then((v) => v, () => null);
    if (!got) return;
    /* onto the list as it is now: a newer one may have arrived while the figures were asked, and it must not be put back */
    S.raw = S.raw.map((p) => (p.projectId ? { ...p, spent: (got.byProject[p.projectId] ?? 0) / 1_000_000 } : p));
    app.join();
    app.renderWall();
  };
  app.merge = () => {
    S.asks = [...S.waiting, ...S.taskAsks, ...S.starts];
    S.counts = { ...S.counts, needs: needsOf(S.taskAsks.length, S.taskNeeds) + S.waiting.length + S.starts.length };
  };

  app.load = async () => {
    const soft = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await p;
      } catch (e) {
        ctx.onAction({ type: "failed", what: "load", sentence: (e as { sentence?: string }).sentence ?? "Couldn't load this. Try again." });
        return fallback;
      }
    };
    const projects = app.get("shell.projects").then((v) => ((S.read.failed = false), v), (e) => ((S.read.failed = true), soft(Promise.reject(e), [] as Project[])));
    const frame = Promise.all([
      soft(app.get("session.me"), { id: "", name: "" }),
      soft(app.get("session.space"), { id: "", kind: "", name: "" }),
      projects,
      soft(app.get("shell.faces"), null), // before the first drawing, so no chat shows a face that changes a moment later
      // asked only for an empty Home, the one place it shows; a greeting that cannot be read is simply not there
      projects.then((v) => (v?.length ? null : app.get("shell.hello").catch(() => null))),
    ]).then(([me, sp, goals, faces, hello]) => {
      S.space = { name: sp?.name ?? "", me: personOf(me?.id ?? "", me?.name ?? "") } satisfies Space; // a read nothing answers (no map yet) is null: it counts as empty
      S.made = faces?.made ?? [];
      S.hello = hello ?? undefined;
      S.shared = !!sp?.kind && sp.kind !== "personal";
      S.raw = S.projects = goals ?? [];
      return sp;
    });
    /* a link to one place: it opens as soon as the frame knows the person and the projects, and the rest of the shell is asked after it */
    const pending = app.placeState.pending;
    if (pending) {
      await frame;
      app.placeState.pending = null;
      const t = targetOf(pending);
      if (t && unlisted(t, S.projects) && !(await findProject(app, t.id!))) S.lost = NOT_HERE;
      const pane = t ? paneFor(t, known(app)) : null;
      if (pane) {
        openPane(S.stage, pane);
        app.placeState.last = placeOf(pane);
      }
      app.render();
    }
    /* what stands beside the wall or in a menu: asked now, put in place as it comes, and Home does not wait for it */
    const count = (key: "running" | "messages") => (v: { count: number } | null): void => {
      S.counts = { ...S.counts, [key]: v?.count ?? 0 };
      app.renderTop();
      app.notch.fit();
    };
    // the people are asked for only when a talk has no agent to name it: a reload does not ask for them twice
    void soft(app.get("shell.chats"), null).then(async (chats) => {
      const unnamed = (chats ?? []).some((c) => !c.agents.length && c.people.length);
      S.recent = { chats: chats ?? [], people: (unnamed ? await soft(app.get("shell.people"), null) : null) ?? {} };
      app.renderRecent();
    });
    void soft(app.get("shell.count.running"), { count: 0 }).then(count("running"));
    void soft(app.get("shell.count.messages"), { count: 0 }).then(count("messages"));
    void soft(app.get("shell.dashboard"), null).then((dashboard) => {
      S.dashboard = dashboard?.has === true;
      app.renderWall();
    });
    void Promise.all([frame, soft(app.get("shell.spaces"), null), soft(app.get("session.spaces"), null), soft(app.get("shell.account"), null), soft(app.get("shell.email"), null)]).then(([sp, spaces, saved, account, email]) => {
      S.account = account;
      S.email = email?.email ?? null;
      S.spaces = (spaces ?? ([{ id: sp?.id ?? "", name: sp?.name ?? "", active: true }] as SpaceRef[])) satisfies SpaceRef[];
      // the Spaces saved on this device join the list: the Space answers only for itself
      const listed = new Set(S.spaces.map((s) => s.id));
      S.spaces = [...S.spaces, ...(saved ?? []).filter((s) => !s.active && !listed.has(s.id)).map((s) => ({ ...s, here: true }))];
      S.chatsIn = S.spaces.find((s) => s.chats)?.id ?? S.chatsIn;
      app.renderTop();
      if (S.chatsIn) app.renderWall(); // the line on Home that says where the old chats are
    });
    const away = soft(app.get("shell.away.state"), null);
    /* what the wall itself shows */
    const [starts, screens, asks, need, checklist, old] = await Promise.all([
      frame.then(() => {
        /* the money comes from the spend log, a read of its own: the card shows the goal's figure until it lands */
        void app.spend();
        return readStarts(app);
      }),
      soft(app.get("shell.screens"), null),
      soft(app.get("shell.asks"), [] as Ask[]),
      soft(app.get("shell.count.needs"), { count: 0 }),
      soft(app.get("shell.checklist"), null),
      soft(app.get("shell.old_work"), null),
    ]);
    S.old.work = old?.work ?? [];
    S.checklist = checklist && checklist.visible && checklist.items.some((i) => !i.done) ? checklist : null;
    S.taskAsks = asks ?? [];
    S.screensKept = screens !== null;
    S.screens = screens ?? [{ name: "Work", items: S.raw.map((p) => p.id) }];
    S.taskNeeds = need?.count ?? 0;
    S.starts = starts;
    app.merge();
    app.join();
    /* a place the host asked for before the data was read (a pasted link): open it now, so the first thing drawn is the right one */
    const ps = app.placeState;
    const want = ps.pending;
    ps.pending = null;
    const t = want ? targetOf(want) : null;
    if (t && unlisted(t, S.projects) && !(await findProject(app, t.id!))) S.lost = NOT_HERE;
    const first = t ? paneFor(t, known(app)) : null;
    if (first) {
      openPane(S.stage, first);
      ps.last = placeOf(first);
    }
    app.render();
    void away.then((state) => {
      if (state?.catchUp) app.setAway(false); // Away already ended on the server because the person acted: the catch-up is made now
      else if (state?.away && S.awayOn === null) {
        S.awayOn = state.since !== undefined ? hhmm(state.since) : "earlier"; // Away was set elsewhere (the phone)
        app.renderTop();
      }
    });
  };

  /** The menu shows at once with what is known; who is working arrives a moment later. */
  const readWindows = async (): Promise<void> => {
    const [chats, working] = await Promise.all([app.get("shell.chats").catch(() => null), app.get("shell.working").catch(() => null)]);
    S.winLive = { chats: chats ?? [], working: working ?? [] };
    if (S.menu === "windows") app.renderLayers();
  };

  /** Home in place of the page on screen. False when there is no page. */
  const leavePage = (): boolean => {
    if (S.stage.wallOver || !pageOn(S.stage)) return false;
    closePane(S.stage, 0);
    app.renderStage();
    return true;
  };
  const goScreen = (i: number, smooth: boolean): void => {
    S.screen = Math.max(0, Math.min(S.screens.length - 1, i));
    const sc = flIn.querySelector<HTMLElement>(".x7-screens");
    if (sc) sc.scrollTo({ left: S.screen * sc.clientWidth, behavior: smooth ? "smooth" : "auto" });
    flIn.querySelectorAll<HTMLElement>(".x7-scrn button[data-s]").forEach((b) => {
      const on = Number(b.dataset["s"]) === S.screen;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    app.renderRecent();
  };
  const resetSpace = async (): Promise<void> => {
    for (const l of app.live.values()) l.surface?.unmount();
    app.live.clear();
    app.notices.clear();
    S.stage = newStage();
    app.nav.list = [];
    app.nav.i = -1;
    app.navState.lastVis = null;
    app.closeLayers();
    S.openAsk = null;
    S.old = noOldWork();
    S.chatsIn = "";
    S.chatsTold = false;
    S.screen = 0;
    await app.load();
  };
  /** Under the title: who the chat is with, when the title does not say it, and when it last moved. */
  const chatSub = (c: { title: string; at: number; with?: { name: string } }): string => [c.with && c.with.name !== c.title ? c.with.name : "", dayOf(c.at, app.ctx.now())].filter(Boolean).join(" \u00b7 ");
  /** A chat as a row of search. */
  const chatHits = (q: string): Hit[] =>
    namedChats(S.pal?.chats ?? [], S.pal?.people ?? {}, q).map((c): Hit => ({ kind: "place", id: c.id, title: c.title, sub: chatSub(c), ...(c.with ? { agent: c.with } : {}), icon: "room", open: { kind: "chat", id: c.id, mainOf: c.mainOf } }));
  /** Every line of "Chats": the chats, and under an agent's chat the talk before the one of now. */
  const lineHits = (q: string): Hit[] =>
    chatLines(S.pal?.chats ?? [], S.pal?.people ?? {}, q).map((c): Hit => ({ kind: "place", id: c.id, title: c.title, sub: chatSub(c), ...(c.with ? { agent: c.with } : {}), icon: "room", ...(c.from ? { before: true } : c.channel ? {} : { arch: true }), open: { kind: "chat", id: c.id, mainOf: c.mainOf, at: c.from } }));
  /** The foot of "Chats": the "Archived" line, and the archived chats once it is open. Typing looks among them only then. */
  const putHits = (q: string): Hit[] => {
    const n = S.pal?.chats.filter((c) => c.archived).length ?? 0;
    if (!n) return [];
    const open = S.pal?.archivedOpen === true;
    const line: Hit = { kind: "place", id: "archived", title: "Archived", sub: "", fold: { n, open } };
    const rows = open ? namedChats(S.pal?.chats ?? [], S.pal?.people ?? {}, q, true) : [];
    return [line, ...rows.map((c): Hit => ({ kind: "place", id: c.id, title: c.title, sub: chatSub(c), ...(c.with ? { agent: c.with } : {}), icon: "room", put: true, open: { kind: "chat", id: c.id, mainOf: c.mainOf } }))];
  };
  const movedRows = (list: readonly OldChat[]): Hit[] =>
    list.map((c): Hit => ({
      kind: "place",
      id: c.id,
      title: c.title,
      sub: c.snippet ? `Imported \u00b7 ${c.snippet}` : "Imported",
      icon: "room",
      group: "Imported",
      moved: true,
      open: { kind: "imported", id: c.id, ...(c.messageId ? { at: "old:" + c.messageId, find: S.pal?.q ?? "" } : {}) },
    }));
  /** The moved chats of "Chats", narrowed to the words typed. */
  const oldHits = (q: string): Hit[] => movedRows((S.pal?.old ?? []).filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase())));
  /** Search. From "Chats" it lists every chat; else the latest few come first, before anything is typed. */
  const openPalette = async (only = false): Promise<void> => {
    app.closeLayers();
    const [chats, people, old] = await Promise.all([app.get("shell.chats"), app.get("shell.people"), only ? app.get("shell.old_chats").catch(() => "failed" as const) : null]);
    S.pal = { q: "", sel: 0, hits: [], only, failed: !chats, chats: chats ?? [], old: old === "failed" ? [] : old ?? [], oldFailed: old === "failed", people: people ?? {} };
    S.pal.hits = await searchHits("");
    S.pal.reading = palReading;
    app.renderTop();
    app.renderLayers();
    recheckReading();
  };
  /** While the index is behind, ask again on the surface clock so the warning goes away by itself when reading catches up. */
  let palReadTimer: () => void = () => undefined;
  const recheckReading = (): void => {
    palReadTimer();
    palReadTimer = () => undefined;
    const pal = S.pal;
    if (!pal || !pal.reading) return;
    const q = pal.q;
    const at = palSeq;
    palReadTimer = app.ctx.later(1000, () => {
      if (!S.pal || S.pal.q !== q || palSeq !== at || !S.pal.reading) return;
      void palQuery(q, true);
    });
  };
  let palReading = 0;
  /** Search through the product when it can, else over the projects and the places the shell knows. */
  const searchHits = async (q: string): Promise<Hit[]> => {
    palReading = 0;
    if (S.pal?.only) return [...lineHits(q), ...oldHits(q), ...putHits(q)];
    const latest = q.trim() ? [] : chatHits("").slice(0, LATEST);
    /* a search of the moved chats that fails hides those rows only; only a Personal space has any */
    const [gotRaw, moved] = await Promise.all([app.get("shell.search", { q }), q.trim() ? app.get("shell.search_old", { q }).catch(() => null) : null]);
    const got = gotRaw as HitList | null;
    const wait = got && typeof got === "object" ? (got as { reading?: unknown }).reading : 0;
    palReading = typeof wait === "number" && Number.isInteger(wait) && wait > 0 ? wait : 0;
    const movedIds = new Set((got ?? []).filter((h) => h.moved).map((h) => h.id));
    const old = movedRows(moved ?? []).filter((h) => !movedIds.has(h.id)).map((h): Hit => ({ ...h, group: undefined }));
    /* what is called what was typed comes first; the rest keep the server's order */
    const n = q.trim().toLowerCase();
    const named = (h: Hit): boolean => h.title.toLowerCase().startsWith(n);
    const ranked = (rows: Hit[]): Hit[] => (n ? [...rows.filter(named), ...rows.filter((h) => !named(h))] : rows);
    if (got && (got.length > 0 || q.trim())) {
      const found = markArchived(ranked([...got, ...old]), S.archived);
      /* nothing typed: who can be asked comes first, agents then people, then where you were */
      const who = n ? [] : ["agent", "person"].flatMap((k) => found.filter((h) => h.kind === k));
      return [...who, ...latest, ...screensNamed(n, S.shared), ...found.filter((h) => !who.includes(h))];
    } // the product answered (an empty page for a blank query is not an answer)
    const all: Hit[] = [
      ...S.projects.map((p): Hit => ({ kind: "project", id: p.id, title: p.title, sub: p.short, icon: "proj" })),
      ...PLACES.map(([id, title, icon]): Hit => ({ kind: "place", id, title, sub: "Place", icon })),
    ];
    return [...latest, ...screensNamed(n, S.shared), ...all.filter((h) => !n || (h.title + " " + h.sub).toLowerCase().includes(n)).slice(0, 8), ...old];
  };
  let palSeq = 0;
  /** `again`: the same words asked once more by the shell itself, so the row the person chose stays lit wherever it stands now. */
  const palQuery = async (q: string, again = false): Promise<void> => {
    if (!S.pal) return;
    S.pal.q = q;
    if (!again) S.pal.sel = 0;
    const seq = ++palSeq;
    const hits = await searchHits(q);
    if (seq !== palSeq || !S.pal) return; // a newer keystroke has already asked
    const lit = again ? S.pal.hits[S.pal.sel] : undefined;
    if (lit) S.pal.sel = Math.max(0, hits.findIndex((h) => h.kind === lit.kind && h.id === lit.id));
    S.pal.hits = hits;
    S.pal.reading = palReading;
    app.drawPalette(true);
    recheckReading();
  };
  /* with an agent: your one main chat, which the product finds or makes. With a person: your one direct chat */
  let opens = 0;
  const openChat = async (h: Pick<Hit, "kind" | "id" | "title">, still = staying(app), how: { agent?: boolean } = {}, here = ""): Promise<boolean> => {
    let threadId: string | undefined;
    try {
      const got = h.kind === "person" ? await app.ctx.data.act("shell.chat.start", { personId: h.id, key: `open:${h.id}:${app.ctx.now()}:${++opens}` }) : await app.ctx.data.act("shell.chat.main", { agentId: h.id });
      threadId = (got as { threadId?: string } | null)?.threadId;
      if (!threadId) throw new Error("no thread");
    } catch (e) {
      if (!how.agent) notice(app, (e as { sentence?: string }).sentence ?? "Couldn't open the chat. Try again.");
      return false;
    }
    /* asked for from inside that very chat: the name there opens who they are */
    return still() && (await app.go(threadId === here ? { kind: "team", id: h.id } : { kind: "chat", id: threadId, title: h.title }, how)) === true;
  };
  /* the key stays with the name, so a second press after a lost answer makes no second project */
  let projectKey = { name: "", key: "" };
  const startNamed = async (): Promise<void> => {
    const n = S.naming;
    if (!n || n.busy) return;
    if (projectKey.name !== n.name.trim()) projectKey = { name: n.name.trim(), key: `first-project:${app.ctx.now()}` };
    S.naming = { ...n, busy: true, error: "" };
    const still = staying(app);
    app.renderWall();
    try {
      const { projectId } = await startProject(app.ctx.data, n.name, projectKey.key);
      S.naming = null;
      await app.load();
      if (projectId) {
        if (unlisted({ kind: "project", id: projectId }, known(app))) remember(app, projectId, n.name.trim());
        if (still()) app.go({ kind: "project", id: projectId });
      }
    } catch (e) {
      S.naming = { ...n, busy: false, error: (e as { sentence?: string }).sentence ?? "Couldn't start the project. Try again." };
      app.renderWall();
    }
  };
  const openImported = async (h: Hit, still = staying(app)): Promise<void> => {
    let id: string;
    try {
      id = await continueOld(app, h.id);
    } catch (e) {
      return notice(app, (e as { sentence?: string }).sentence ?? "Couldn't open the chat. Try again.");
    }
    if (still()) app.go({ kind: "chat", id, title: h.title, ...(h.open?.at ? { at: h.open.at, ...(h.open.find ? { find: h.open.find } : {}) } : {}) });
  };
  const archive = chatArchive(app, () => palQuery(S.pal?.q ?? "", true));
  const palPick = (h: Hit): void => {
    if (h.fold) return archive.fold();
    S.pal = null;
    if (h.moved) void openImported(h);
    else if (h.open) app.go(h.open);
    else if (h.kind === "project") app.go({ kind: "project", id: h.id });
    else if (h.kind === "place") app.go({ kind: h.id });
    else void openChat(h);
    app.renderLayers();
  };
  const send = (): void => {
    const text = app.field.value.trim();
    const files = app.attach.files();
    if (!text && !files.length) return;
    const f = speaksTo(app);
    const l = f ? app.live.get(f.key) : undefined;
    if (files.length && !f) {
      app.field.value = "";
      keep(app);
      return void app.ask(text, files);
    }
    if (files.length) {
      /* files only ever go to the surface they were chosen for; if it cannot take them now, they and the words stay */
      if (!l?.surface?.say?.(text, files)) return;
      app.field.value = "";
      keep(app);
      return app.attach.clear();
    }
    /* what is typed to the Vault may be a key: it goes to the Vault or stays in the box, never to an agent */
    if (f?.surface === "vault" && !l?.surface?.say?.(text)) return;
    app.field.value = "";
    keep(app);
    app.renderRecent();
    if (f?.surface === "vault" || l?.surface?.say?.(text)) return;
    void app.ask(text);
  };
  const toggleMenu = (b: HTMLElement): void => {
    void b;
    const open = S.menu === "me";
    app.closeLayers();
    S.menu = open ? null : "me";
    app.renderTop();
    app.renderLayers();
    if (S.menu) app.top.querySelector<HTMLElement>(".x7-acct [role^=menuitem]")?.focus();
  };

  const addScreen = (): void => {
    S.screens.push({ name: "Screen " + (S.screens.length + 1), items: [] } satisfies Screen);
    void said("shell.screens.save", S.screens);
    app.renderWall();
    goScreen(S.screens.length - 1, true);
  };

  const table: Record<string, (b: HTMLElement) => void> = {
    ...archive.table,
    ...projectArchive(app),
    ...missedPresses(app),
    ...trayPresses(app),
    ...reminderPresses(app),
    ...oldWorkPresses(app),
    /* the first-run checklist: a step opens where it is done; "Hide this" dismisses it for good */
    "ck-step": (b) => {
      const t = CHECK_STEPS[b.dataset["key"] ?? ""];
      if (!t) return;
      if (b.dataset["key"] === "open_first_project") {
        S.naming ??= { name: "", busy: false, error: "" };
        app.renderWall();
        return app.root.querySelector<HTMLInputElement>(".x7-newname")?.focus();
      }
      if (b.dataset["key"] !== "meet_assistant") return app.go(t.open);
      /* which chat is theirs is the product's to say: there is none with the id "assistant" */
      const still = staying(app);
      void app.get("shell.assistant").then((who) => {
        if (who) void openChat({ kind: "agent", id: who.agentId, title: who.name }, still);
        else notice(app, NO_AGENT_LINE);
      });
    },
    /* the presses of an empty Home */
    begin: (b) => {
      if (b.dataset["b"] === "start") return void sayHello(app, b);
      if (b.dataset["b"] === "files") return app.go({ kind: "files" });
      if (b.dataset["b"] === "team") return app.go({ kind: "team" });
      /* an agent named on Home opens your chat with them */
      const met = b.dataset["b"] === "meet" ? S.made.find((a) => a.id === b.dataset["id"]) : undefined;
      if (met) return void openChat({ kind: "agent", id: met.id, title: met.name });
      app.field.value = startInBox(b.dataset["b"] ?? "", app.field.value);
      app.field.dispatchEvent(new Event("input", { bubbles: true }));
      app.field.focus();
    },
    "ck-start": () => void startNamed(),
    "ck-cancel": () => {
      S.naming = null;
      app.renderWall();
    },
    "ck-all": () => {
      S.checklistOpen = !S.checklistOpen;
      app.renderWall();
    },
    "ask-owner": (b) => {
      const person = b.dataset["id"] ?? "";
      const still = staying(app);
      b.setAttribute("disabled", "");
      void (async () => {
        const made = (await app.ctx.data.act("shell.chat.start", { personId: person, key: `ask:${person}:${app.ctx.now()}` })) as { threadId: string };
        await app.ctx.data.act("shell.chat.ask_license", { thread: made.threadId });
        if (still()) app.go({ kind: "chat", id: made.threadId });
      })().catch(() => b.removeAttribute("disabled"));
    },
    "ck-hide": () => {
      const had = S.checklist;
      S.checklist = null;
      app.renderWall();
      void said("shell.checklist.dismiss").then((ok) => {
        if (!ok) ((S.checklist = had), app.renderWall());
      });
    },
    plus: () => void app.attach.pick(),
    "drop-file": (b) => app.attach.drop(Number(b.dataset["k"])),
    "card-ask": (b) => {
      S.openAsk = S.openAsk === b.dataset["id"] ? null : (b.dataset["id"] ?? null);
      app.renderWall();
    },
    approve: (b) => {
      const id = b.dataset["ask"];
      if (!id) return;
      S.openAsk = null;
      /* a work hand-in is decided (tasks.decide); your own work, a held act or a request is answered (tasks.act). Either may refuse: the server's sentence is shown. */
      const ask = S.asks.find((x) => x.id === id) ?? S.projects.find((p) => p.ask?.id === id)?.ask;
      if (ask?.link) {
        window.open(ask.link, "_blank", "noopener");
        return;
      }
      if (ask?.opens) {
        app.go(ask.opens);
        return;
      }
      /* only the panel's button answers a question: the tile on Home opens the chat */
      const answering = "pick" in b.dataset && !!(ask?.choices || ask?.words);
      const picks = answering ? (S.picked[id] ?? (ask?.suggested ? [ask.suggested] : [])) : [];
      const text = answering && ask?.words ? (S.typed[id] ?? "").trim() : "";
      const answered = picks.length > 0 || text !== "";
      if (answering && !answered) return;
      if (ask?.readIn && !answered) {
        app.go(ask.readIn.threadId ? { kind: "chat", id: ask.readIn.threadId } : { kind: "project", id: ask.project });
        return;
      }
      if (ask?.start) {
        void app.tell("shell.start", { id: ask.start }).then((sentence) => {
          if (sentence) notice(app, sentence);
        });
        return;
      }
      void app.tell(ask?.kind === "work" && !ask.yes ? "shell.decide" : "shell.approve", { ask: id, ...(answered ? { key: "answer", picks, ...(text ? { text } : {}) } : ask?.yes ? { key: ask.yes.key } : {}) }).then((sentence) => {
        if (sentence) notice(app, sentence);
      });
    },
    /* the line that opens what would go out is the browser's own: this only keeps the press from opening the project */
    peek: () => undefined,
    pick: (b) => {
      const { ask, pick } = b.dataset;
      const card = b.closest<HTMLElement>(".dcard");
      if (!ask || !pick || !card) return;
      const many = b.getAttribute("role") === "checkbox";
      const had = S.picked[ask] ?? [];
      S.picked[ask] = !many ? [pick] : had.includes(pick) ? had.filter((k) => k !== pick) : [...had, pick];
      /* one choice or one's own words, not both */
      const own = card.querySelector<HTMLInputElement>(".x7-own");
      if (!many && own) own.value = S.typed[ask] = "";
      /* only the card changes: drawing the panel again would slide it in again */
      card.querySelectorAll<HTMLElement>('[data-act="pick"]').forEach((x) => x.setAttribute("aria-checked", String(S.picked[ask]!.includes(x.dataset["pick"] ?? ""))));
      readyToAnswer(card, S.picked[ask]!, own?.value ?? "");
    },
    "recent-open": (b) => app.go({ kind: "chat", id: b.dataset["id"], title: b.dataset["t"], mainOf: b.dataset["p"] }),
    "see-chat": (b) => app.go({ kind: "chat", id: b.dataset["id"] }),
    "open-project": (b) => app.go({ kind: "project", id: b.dataset["id"] }),
    "open-card": (b) => app.go({ kind: "project", id: b.dataset["open"] }),
    reject: (b) => {
      const id = b.dataset["ask"];
      if (!id) return;
      /* "No" says no to a held act with tasks.act (reject); only a work hand-in is rejected with tasks.decide. The server may refuse: its sentence shows. */
      const ask = S.asks.find((x) => x.id === id) ?? S.projects.find((p) => p.ask?.id === id)?.ask;
      // a no to a held act goes without a note: the agent would learn the word on the button as the person's reason
      const bare = ask?.kind !== "work" && (ask?.no?.key ?? "reject") === "reject";
      void app.tell(ask?.kind === "work" ? "shell.decide.reject" : "shell.reject", { ask: id, ...(bare ? {} : { note: ask?.no?.label ?? "No" }), ...(ask?.no ? { key: ask.no.key } : {}) }).then((sentence) => {
        if (sentence) notice(app, sentence);
      });
    },
    "ask-aside": (b) => {
      const id = b.dataset["ask"];
      if (!id) return;
      void said("shell.aside.put", { ask: id }).then((ok) => {
        if (!ok || !S.catchup) return;
        /* the catch-up holds a list of its own */
        S.catchup = { ...S.catchup, asks: S.catchup.asks.filter((a) => a.id !== id) };
        app.renderLayers();
      });
    },
    "ask-back": (b) => {
      const id = b.dataset["ask"];
      if (id) void said("shell.aside.back", { ask: id });
    },
    "aside-fold": () => {
      S.asideOpen = !S.asideOpen;
      app.renderLayers();
      app.root.querySelector<HTMLElement>('.sg-tray [data-act="aside-fold"]')?.focus();
    },
    "open-tool": (b) => {
      if (b.closest(".x7-scrn")) clearForPage(S.stage);
      if (b.dataset["k"] === "chats") return void openPalette(true);
      if (b.dataset["k"] === "ai") return app.go({ kind: "settings", id: "ai" });
      app.go({ kind: b.dataset["k"] ?? "", ...(b.dataset["p"] ? { id: b.dataset["p"] } : {}) });
    },
    screen: (b) => {
      const from = leavePage();
      goScreen(Number(b.dataset["s"]), !from);
    },
    "wall-again": () => void app.load(),
    "screen-new": (b) => {
      const open = typeof S.menu === "object" && S.menu !== null && "add" in S.menu;
      app.closeLayers();
      const at = b.getBoundingClientRect();
      const base = app.root.getBoundingClientRect();
      if (!open) S.menu = { add: { x: at.left - base.left, y: at.bottom - base.top + 6 } };
      app.renderTop();
      app.renderLayers();
      app.root.querySelector<HTMLElement>(".x7-addm [role^=menuitem]")?.focus();
    },
    "open-folder": (b) => {
      const open = typeof S.menu === "object" && S.menu !== null && "folders" in S.menu;
      const at = b.getBoundingClientRect();
      const base = app.root.getBoundingClientRect();
      app.closeLayers();
      const box = b.dataset["box"] === "1";
      /* with no folder used yet the menu would hold one line, so the press goes straight there */
      if (!box && !open && !recentFolders().length && !app.ctx.folders?.computer) {
        app.renderTop();
        app.renderLayers();
        return void app.go({ kind: "files" });
      }
      // over the box it was pressed on, or under the menu row
      const up = at.top - base.top > base.height / 2;
      const y = up ? base.bottom - at.top + 8 : at.bottom - base.top + 6;
      if (!open) S.menu = { folders: { x: Math.max(8, Math.min(at.left - base.left, base.width - 278)), y, up, ...(box ? { box } : {}) } };
      app.renderTop();
      app.renderLayers();
      app.root.querySelector<HTMLElement>(".x7-folders [role^=menuitem]")?.focus();
    },
    /* the @ list is the one way to name who answers: the menu row types the sign for the person */
    "box-who": () => {
      app.closeLayers();
      app.renderTop();
      app.renderLayers();
      const field = app.root.querySelector<HTMLTextAreaElement>(".x7-field");
      if (!field) return;
      field.value += !field.value || /\s$/.test(field.value) ? "@" : " @";
      field.focus();
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
    /* the host's own connect sheet, with the system folder dialog; the folder opens once it is added */
    "computer-folder": () => {
      app.closeLayers();
      app.renderTop();
      app.renderLayers();
      void app.ctx.folders?.connect("local").then((got) => {
        if (!got) return;
        usedFolder({ id: got.folderId, name: got.name });
        app.go({ kind: "files", id: got.folderId });
      });
    },
    "add-project": () => {
      app.closeLayers();
      app.renderLayers();
      S.naming ??= { name: "", busy: false, error: "" };
      /* asked for from inside a window too: the box is on Home, so Home comes forward */
      if (!leavePage()) {
        toggleWall(S.stage, true);
        app.renderStage();
      }
      goScreen(0, false);
      app.renderWall();
      app.root.querySelector<HTMLInputElement>(".x7-newname")?.focus();
    },
    "add-screen": () => {
      app.closeLayers();
      app.renderLayers();
      addScreen();
    },
    "add-dashboard": () => {
      app.closeLayers();
      app.renderLayers();
      app.go({ kind: "dashboard" });
    },
    "see-tasks": () => {
      app.closeLayers();
      app.renderLayers();
      app.go({ kind: "tasks" });
    },
    nav: (b) => {
      const open = typeof S.menu === "object" && S.menu !== null && "nav" in S.menu;
      app.closeLayers();
      if (!open) {
        const at = b.getBoundingClientRect();
        const base = app.root.getBoundingClientRect();
        S.menu = { nav: { x: at.left - base.left, y: at.bottom - base.top + 6 } };
      }
      app.renderTop();
      app.renderLayers();
      if (S.menu) app.top.querySelector<HTMLElement>(".x7-navm [role^=menuitem]")?.focus();
    },
    wall: () => {
      app.closeLayers();
      S.openAsk = null;
      S.old.open = null;
      S.stage.wallOver = false;
      app.renderWall();
      app.renderStage();
    },
    "wall-toggle": () => {
      app.closeLayers();
      /* on a page the mark goes to Home */
      if (leavePage()) return;
      toggleWall(S.stage);
      app.renderStage();
    },
    send,
    "open-mail": (b) => {
      /* what you have not read is listed under the envelope; with nothing to list, Mail */
      if (typeof S.menu === "object" && S.menu !== null && "unread" in S.menu) return app.closeLayers();
      const at = b.getBoundingClientRect();
      const base = app.root.getBoundingClientRect();
      const still = staying(app);
      void app.get("shell.unread").then((rows) => {
        if (!still()) return; /* another window was opened while the list was on its way */
        app.closeLayers();
        if (!rows?.length) {
          /* Mail opens on what waits; one that is already open turns to it */
          void Promise.resolve(app.go({ kind: "mail", view: "wait" })).then(() => app.live.get("mail")?.surface?.update({ view: "wait" }));
          return;
        }
        S.menu = { unread: { rows, x: Math.max(8, Math.min(at.left - base.left, base.width - 278)), y: at.bottom - base.top + 6 } };
        app.renderLayers();
        app.root.querySelector<HTMLElement>(".x7-unread [role^=menuitem]")?.focus();
      });
    },
    "open-unread": (b) => {
      app.closeLayers();
      app.go({ kind: "chat", id: b.dataset["id"] ?? "", title: b.dataset["title"] ?? "Chat" });
    },
    "open-running": () => app.go({ kind: "autos" }),
    search: () => void openPalette(),
    me: toggleMenu,
    space: (b) => {
      const id = b.dataset["id"] ?? "";
      if (S.spaces.find((s) => s.id === id)?.active) return toggleMenu(b);
      const to = S.spaces.find((s) => s.id === id);
      app.closeLayers();
      if (to?.here) {
        ctx.onAction({ type: "open-space", id, here: true });
        return app.renderTop();
      }
      if (to?.address) {
        /* a Space is its own address: the host opens it, and the sign-in carries over or asks */
        ctx.onAction({ type: "open-space", id, address: to.address });
        return app.renderTop();
      }
      void said("shell.space.switch", { id }).then((ok) => (ok ? resetSpace() : undefined));
    },
    "space-add": () => {
      app.closeLayers();
      ctx.onAction({ type: "space-add" });
      app.renderTop();
    },
    "away-toggle": () => app.setAway(!S.awayOn),
    "add-phone": () => {
      app.closeLayers();
      ctx.onAction({ type: "add-phone" });
      app.renderTop();
    },
    look: (b) => {
      ctx.onAction({ type: "look-mode", mode: b.dataset["k"] });
      app.renderTop();
    },
    report: () => {
      app.closeLayers();
      app.renderTop();
      openReportProblem();
    },
    signout: () => {
      app.closeLayers();
      // the app does the signing out: it sends the deletes still waiting first, which needs the sign-in
      ctx.onAction({ type: "signout" });
      app.renderTop();
    },
    tray: () => {
      const open = S.tray;
      app.closeLayers();
      S.tray = !open;
      if (open && S.catchup) {
        /* a catch-up goes when it is read, and the server is told so */
        const id = S.catchup.id;
        S.catchup = null;
        if (id) void app.tell("shell.catchup.seen", { id });
      }
      app.renderTop();
      app.renderLayers();
    },
    undo: (b) => {
      const id = b.dataset["id"];
      if (!id) return;
      void said("shell.undo", { id }).then(async (ok) => {
        if (ok) S.undone.add(id);
        const c: CatchUp | null = await app.get("shell.catchup");
        if (c) S.catchup = c;
        app.renderLayers();
      });
    },
    back: () => void app.goNav(-1),
    fwd: () => void app.goNav(1),
    "nav-to": (b) => app.goTo(Number(b.dataset["i"])),
    "pal-close": () => {
      S.pal = null;
      app.renderLayers();
    },
    "pal-go": (b) => {
      const h = S.pal?.hits[Number(b.dataset["i"])];
      if (h) palPick(h);
    },
    "pal-ask": () => {
      const q = S.pal?.q.trim();
      S.pal = null;
      if (q) void app.ask(q);
      app.renderLayers();
    },
    focus: (b) => {
      focusPane(S.stage, idOf(b));
      app.renderStage();
    },
    more: (b) => {
      const p = S.stage.panes[idOf(b)];
      const open = typeof S.menu === "object" && S.menu !== null && "more" in S.menu && S.menu.more.key === p?.key;
      app.closeLayers();
      const at = b.getBoundingClientRect();
      const base = app.root.getBoundingClientRect();
      /* under the button, its right edges level; never off the left side */
      if (p && !open) S.menu = { more: { key: p.key, x: Math.max(8, at.right - base.left - MORE_W), y: at.bottom - base.top + 6 } };
      app.renderTop();
      app.renderLayers();
      app.root.querySelector<HTMLElement>(".x7-more [role^=menuitem]")?.focus();
    },
    "more-job": (b) => {
      const key = typeof S.menu === "object" && S.menu !== null && "more" in S.menu ? S.menu.more.key : undefined;
      app.closeLayers();
      const to = newPlace(b.dataset["k"] ?? "");
      /* "Start a project" is the name box on Home, not a window */
      if (to === "add-project") return table["add-project"]!(b);
      const [kind, view] = to?.split(":") ?? [];
      if (kind) app.go({ kind, view });
      else if (!editedHere(app.root, key, b.dataset["k"] ?? "")) openOld(app.ctx.older, b.dataset["k"] as OlderId);
      app.renderLayers();
    },
    shelve: (b) => {
      shelvePane(S.stage, idOf(b));
      app.renderStage();
    },
    close: (b) => {
      closePane(S.stage, idOf(b));
      app.renderStage();
    },
    tab: (b) => {
      const p = S.stage.tabs.find((x) => x.key === b.dataset["key"]);
      if (p) openPane(S.stage, p);
      app.renderStage();
    },
    "tab-x": (b) => {
      closeTab(S.stage, b.dataset["key"] ?? "");
      app.renderStage();
    },
    "tab-more": (b) => openMore(b.closest(".sg-ph") as HTMLElement, b.getAttribute("aria-expanded") !== "true"),
    fill: (b) => {
      fill(S.stage, idOf(b));
      app.renderStage();
    },
    work: (b) => {
      const p = S.stage.panes[idOf(b)];
      app.go({ kind: "work", id: p?.project ?? p?.withAgent?.id ?? p?.id });
    },
    "crumb-agent": (b) => {
      const inside = [...app.live.values()].find((l) => l.article.contains(b))?.pane.target;
      void openChat({ kind: "agent", id: b.dataset["id"] ?? "", title: b.textContent ?? "" }, staying(app), {}, inside?.kind === "chat" ? (inside.id ?? "") : "");
    },
    "path-at": (b) => {
      for (const l of app.live.values()) {
        if (!l.article.contains(b)) continue;
        const id = b.dataset["id"] ?? "";
        if (l.surface?.way) l.surface.way(id);
        else l.surface?.update({ id });
      }
    },
    "path-menu": (b) => void openPath(app, b),
    "path-options": (b) => {
      const l = app.live.get(b.dataset["id"] ?? "");
      app.closeLayers();
      app.renderLayers();
      l?.surface?.options?.();
    },
    "path-go": (b) => {
      const t = pathPick(app, idOf(b));
      if (!t) return;
      /* a place in the list opens the way it does from the space's menu */
      if (t.id) return app.go(t);
      const to = document.createElement("button");
      to.dataset["k"] = t.kind;
      table["open-tool"]!(to);
    },
    "path-home": (b) => void pathHome(app, b.dataset["id"] ?? ""),
    "path-chat": (b) => void pathChat(app, b.dataset["id"] ?? ""),
    overview: (b) => app.go({ kind: "goal", id: b.dataset["id"] }),
    retitle: (b) => {
      const p = S.stage.panes[idOf(b)];
      const l = p && app.live.get(p.key);
      l?.surface?.rename?.(() => l.article.querySelector(".x7-retitle")?.getBoundingClientRect() ?? null);
    },
    ov: () => {
      const open = S.menu === "windows";
      if (!open && !S.stage.panes.length && !S.stage.shelf.length) return;
      app.closeLayers();
      S.menu = open ? null : "windows";
      app.renderStage();
      if (!open) void readWindows();
    },
    "ov-go": (b) => {
      S.menu = null;
      focusPane(S.stage, idOf(b));
      toggleWall(S.stage, false);
      app.renderStage();
    },
    "ov-un": (b) => {
      S.menu = null;
      unshelve(S.stage, idOf(b));
      app.renderStage();
    },
    "ov-shut": (b) => {
      closePane(S.stage, idOf(b));
      if (!S.stage.panes.length && !S.stage.shelf.length) S.menu = null;
      app.renderStage();
    },
    "ov-x": (b) => {
      S.stage.shelf.splice(idOf(b), 1);
      if (!S.stage.shelf.length) S.menu = null;
      app.renderStage();
    },
    "notice-retry": (b) => {
      const key = b.dataset["key"] ?? "";
      const n = app.notices.get(key);
      app.notices.delete(key);
      app.live.get(key)?.article.querySelector(".x7-notice")?.remove();
      n?.retry?.();
    },
    "askn-x": () => clearAskNotice(app),
    "hq-new": () => (app.asked.away(), drawAsked(app), app.field.focus()),
    "next-press": (b) => {
      clearAskNotice(app);
      if (b.dataset["k"] === "report") return openReportProblem();
      return void app.go({ kind: "settings" });
    },
    "notice-x": (b) => {
      const key = b.dataset["key"] ?? "";
      app.notices.delete(key);
      app.live.get(key)?.article.querySelector(".x7-notice")?.remove();
    },
  };
  const typedAnswer = (field: HTMLInputElement): void => {
    const id = field.dataset["ask"] ?? "";
    const card = field.closest<HTMLElement>(".dcard");
    if (!id || !card) return;
    S.typed[id] = field.value;
    /* one choice or one's own words, not both */
    if (field.value.trim() && card.querySelector('[data-act="pick"][role="radio"]')) {
      S.picked[id] = [];
      card.querySelectorAll<HTMLElement>('[data-act="pick"]').forEach((x) => x.setAttribute("aria-checked", "false"));
    }
    readyToAnswer(card, S.picked[id] ?? [], field.value);
  };
  return { table, palQuery, palPick, openPalette, send, typedAnswer };
}
