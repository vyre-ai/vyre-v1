// The Dashboard: big numbers, how they connect, and who keeps each one. Ported from the approved drawing (design parts 9 and 20).
// The figures come from the numbers engine. A change to the page is the person's own until they show it to everyone.
import { appNameFrom, noApp, wanted } from "./addapp.ts";
import type { Drafted } from "./addapp.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { todayIn } from "../../../../lib/period.ts";
import type { Against, PeriodKey } from "../../../../lib/period.ts";
import { MOST, add, autoPage, has, isNew, join, keep, keyOf, move, part, remove, resize, title, waiting, withWaiting } from "./model.ts";
import { read } from "./say.ts";
import { readFigures, readTrend, readValue } from "./load.ts";
import { drawn, lines, render } from "./render.ts";
import type { View } from "./render.ts";
import type { NumberInfo, Page, PageAnswer, Thing, Who } from "./queries.ts";
import { mapLines, places, renderMap, shown, connected, fieldKey } from "./business.ts";
import type { MapView } from "./business.ts";
import { drag } from "./drag.ts";
import { sender } from "./send.ts";
import { esc } from "../esc.ts";

export type { Queries } from "./queries.ts";

/** A page as it was, and whether it was the person's own draft then. */
interface Step {
  page: Page;
  mine: boolean;
}

const FULL = `The page holds ${MOST} numbers. Take one off first.`;

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let alive = true;
  let asked = 0;
  let unwatch: () => void = () => {};
  const undo: Step[] = [];
  /** The numbers, or the business as a picture. */
  let tab: "numbers" | "map" = "numbers";
  const biz: { state: MapView["state"]; things: Thing[]; counts: MapView["counts"]; selected: string | null; step: MapView["step"]; app: MapView["app"]; add: MapView["add"] } = { state: "loading", things: [], counts: new Map(), selected: null, step: null, app: null, add: null };
  let mapped = 0;
  const mapView = (): MapView => ({ ...biz, numbers: v.numbers, page: v.page, note: v.note, mine: v.mine, canPublish: v.canPublish, canUndo: undo.length > 0, canAsk: ctx.askAgent !== undefined, canShape: ctx.may?.("schema.manage") ?? true });
  /** Under the map, the one way back to the numbers. */
  const toNumbers = `<p class="db-other"><button class="db-w2" data-a="tab" data-v="numbers">Back to your numbers</button></p>`;
  /** What there is and how many of each, read as the person looking. */
  const readMap = async (): Promise<void> => {
    const mine = ++mapped;
    try {
      const things = ((await ctx.data.get("dashboard.things", {})) as Thing[] | null) ?? [];
      if (mine !== mapped || !alive) return;
      biz.things = things;
      biz.state = "ready";
      draw();
      const counts: MapView["counts"] = new Map();
      await Promise.all(
        shown({ things, counts }).map(async (t) => {
          // a count that can not be had leaves that one without a figure, and the rest of the map stands
          const got = await ctx.data.get("dashboard.count", { type: t.list }).catch(() => null);
          const c = got as { count?: number; partial?: boolean } | null;
          if (typeof c?.count === "number") counts.set(t.list, { n: c.count, part: c.partial === true });
        }),
      );
      if (mine !== mapped || !alive) return;
      biz.counts = counts;
      draw();
    } catch {
      if (mine !== mapped || !alive) return;
      if (biz.state !== "ready") biz.state = "failed";
      draw();
    }
  };
  /** The first connected app not answered about. Without it the map stands as it is. */
  /** A connected app whose key numbers can be asked for. Answering about it on the map does not take it away. */
  let keyApp: NonNullable<MapView["app"]> | null = null;
  let keyAsked = false;
  const readKeyApp = async (): Promise<void> => {
    try {
      const apps = (await ctx.data.get("dashboard.apps", {})) as MapView["app"][] | null;
      keyApp = (apps ?? []).find((a) => a?.state === "active") ?? null;
      draw();
    } catch {
      keyApp = null;
    }
  };
  const keyOffer = (): string => {
    if (!keyApp || !ctx.askAgent || v.state !== "ready") return "";
    return `<div class="db-add-open">${keyAsked ? `<p class="db-mu" role="status">Asked. Your agent answers in your chat.</p>` : `<button class="db-w2" data-a="key-numbers">Key numbers from ${esc(keyApp.title)}</button>`}</div>`;
  };
  const askKeyNumbers = (): void => {
    if (!keyApp || !ctx.askAgent || keyAsked) return;
    keyAsked = true;
    // as above: the connector's own id, never the title somebody typed
    ctx.askAgent(`I want the key numbers from a connected app (${keyApp.connector}, connection ${keyApp.connectionId}) on my Dashboard. Bring in the lists they are counted from, then suggest what each number means (numbers.suggest) so I can approve it. Change nothing until I say yes.`);
    draw();
  };
  const readApp = async (): Promise<void> => {
    try {
      const [apps, page] = await Promise.all([ctx.data.get("dashboard.apps", {}), ctx.data.get("dashboard.page", {})]);
      const answered = new Set((page as { answered?: string[] } | null)?.answered ?? []);
      biz.app = ((apps as MapView["app"][] | null) ?? []).find((a) => a?.state === "active" && !answered.has(a.connectionId)) ?? null;
      draw();
    } catch {
      biz.app = null;
    }
  };
  const answerApp = async (id: string, look: boolean): Promise<void> => {
    const app = biz.app;
    if (!app || app.connectionId !== id) return;
    // only the connector's own id goes into the words: the title is whatever somebody typed
    if (look) ctx.askAgent?.(`A connected app (${app.connector}, connection ${app.connectionId}) may belong on our business map. Look at what it holds, then suggest what to keep: lists, how they connect, and what our words mean. Change nothing until I say yes.`);
    biz.app = null;
    draw();
    try {
      await ctx.data.act("dashboard.answer", { connectionId: id });
      v.note = look ? "Asked. Your agent answers in your chat." : "";
      await readApp();
    } catch (e) {
      say(e);
    }
  };
  /** Reads an app's description and shows what it holds. Nothing is stored or connected. */
  const lookAt = async (input: Record<string, unknown>, name: string, link: string): Promise<void> => {
    const add = biz.add;
    if (!add || add.busy) return;
    add.busy = true;
    add.problem = "";
    draw();
    try {
      const got = (await ctx.data.get("dashboard.draft", input)) as Drafted | null;
      if (biz.add !== add) return;
      if (got?.actions?.length) add.found = { name, link, actions: got.actions, left: got.refused?.length ?? 0 };
      else add.problem = "That page does not describe the app in a way that can be read. Try the link to its OpenAPI file.";
    } catch (e) {
      add.problem = (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.";
    }
    add.busy = false;
    if (biz.add === add) draw();
  };
  const useApp = (read: boolean): void => {
    const add = biz.add;
    if (!add || !ctx.askAgent) return;
    const from = wanted(add.found?.link ?? add.typed);
    const where = !from ? "I have its API description file and can attach it." : "docsUrl" in from ? `Its API docs: ${from.docsUrl}` : `The app is called ${from.app}.`;
    ctx.askAgent(read ? `Read an app's API docs and tell me what it holds and what each action would read, change or delete. ${where} Connect nothing until I say yes.` : `I want to use an app in our business. ${where} Set up the connection, ask me for its key so it goes in the Vault, then suggest what belongs on our map. Change nothing until I say yes.`);
    biz.add = null;
    v.note = "Asked. Your agent answers in your chat.";
    draw();
  };
  const addFile = async (e: Event): Promise<void> => {
    const file = (e.target as HTMLElement).closest<HTMLInputElement>(".db-add input[type=file]")?.files?.[0];
    if (!file || !biz.add) return;
    let document: unknown;
    try {
      document = file.size <= 4_000_000 ? JSON.parse(await file.text()) : undefined;
    } catch {
      document = undefined;
    }
    if (!document || typeof document !== "object") {
      biz.add.problem = "That file could not be read. It needs to be an OpenAPI file in JSON. For a very large one, paste its link instead.";
      return draw();
    }
    biz.add.typed = "";
    await lookAt({ document }, "This app", "");
  };
  const typing = (e: Event): void => {
    const box = (e.target as HTMLElement).closest<HTMLInputElement>(".db-add input[name=docs]");
    if (box && biz.add) biz.add.typed = box.value;
  };
  const pickTab = (next: "numbers" | "map"): void => {
    tab = next;
    biz.step = null;
    v.note = "";
    v.menu = null;
    draw();
    // the link is at the foot of the page, so the other view starts at its top
    el.scrollTop = 0;
    if (tab === "map") {
      void readMap();
      void readApp();
    } else void readKeyApp();
  };
  const thingOf = (list: string): Thing | undefined => biz.things.find((t) => t.list === list);
  /** A change to the lists themselves, after the person's yes. The map is read again, so it shows what is true. */
  const reshape = async (ops: unknown[], sentence: string): Promise<void> => {
    biz.step = null;
    try {
      await ctx.data.act("dashboard.reshape", { ops });
      v.note = sentence;
      await readMap();
    } catch (e) {
      say(e);
    }
  };
  const linkThings = async (from: Thing, to: Thing): Promise<void> => {
    let fields: Array<{ key: string; fields: string[] }>;
    try {
      fields = ((await ctx.data.get("dashboard.fields", {})) as Array<{ key: string; fields: string[] }> | null) ?? [];
    } catch (e) {
      return say(e);
    }
    const taken = (list: string): string[] => fields.find((f) => f.key === list)?.fields ?? [];
    const near = fieldKey(to.one, taken(from.list));
    const far = fieldKey(from.many, [...taken(to.list), ...(from.list === to.list ? [near] : [])]);
    await reshape([{ op: "relation.add", type: from.list, field: near, def: { to: to.list, inverse: far, title: to.one, inverseTitle: from.many } }], `${title(from.many)} and ${title(to.many)} are connected.`);
  };
  const ask = (step: MapView["step"]): void => {
    biz.step = step;
    v.note = "";
    draw();
    el.querySelector(".db-cap")?.scrollIntoView({ block: "nearest" });
    el.querySelector<HTMLElement>(".db-cap input, .db-cap [data-a=yes]")?.focus({ preventScroll: true });
  };
  const placeThing = (list: string, x: number, y: number): void => {
    const thing = thingOf(list);
    if (!thing) return draw();
    const at = places(shown(biz), v.page.places);
    // let go on top of another: that asks to connect them, and neither moves
    const onto = [...at.values()].find((p) => p.list !== list && Math.abs(p.x - x) < 6 && Math.abs(p.y - y) < 6);
    if (onto && mapView().canShape && !connected(biz.things, list, onto.list)) return ask({ do: "connect", from: list, to: onto.list });
    at.set(list, { list, x: Math.round(Math.min(94, Math.max(6, x)) * 10) / 10, y: Math.round(Math.min(92, Math.max(8, y)) * 10) / 10 });
    // places of lists not drawn now are kept for when they are
    const rest = (v.page.places ?? []).filter((p) => !at.has(p.list));
    save({ ...v.page, places: [...rest, ...at.values()] }, `Moved ${thing.many}.`);
  };
  let zone = "UTC";
  let draftAt: number | undefined;
  const v: View = {
    state: "loading", today: "", period: "month", against: "before", page: { items: [], links: [] }, numbers: [], now: new Map(), was: new Map(), who: new Map(),
    selected: null, menu: null, mine: false, canPublish: false, canUndo: false, note: "", trend: null,
  };

  const draw = (): void => {
    if (!alive || dragging.active()) return;
    const today = todayIn(zone, ctx.now());
    if (v.state === "ready" && today !== v.today) {
      v.today = today;
      void figures();
    }
    el.classList.add("v2-dashboard");
    el.classList.toggle("dark", ctx.theme === "dark");
    const focused = (document.activeElement as HTMLElement | null)?.closest?.("[data-a]") as HTMLElement | null;
    const back = focused && el.contains(focused) ? `[data-a="${focused.dataset["a"]}"][data-v="${CSS.escape(focused.dataset["v"] ?? "")}"]` : "";
    // a number that left the page is no longer the picked one, or every other would stay faint
    if (v.selected && !has(drawn(v), v.selected)) v.selected = null;
    v.canUndo = undo.length > 0;
    if (biz.selected && !biz.things.some((t) => t.list === biz.selected)) biz.selected = null;
    // words half typed in the box stay through a redraw
    const box = el.querySelector<HTMLInputElement>(".db-teach input");
    const typedWords = box ? { list: (box.form as HTMLFormElement).dataset["v"], text: box.value, on: document.activeElement === box } : null;
    const names = Array.from(el.querySelectorAll<HTMLInputElement>(".db-rename input"), (n) => n.value);
    el.classList.toggle("db-biz", tab === "map");
    el.innerHTML = tab === "map" ? renderMap(mapView()) + toNumbers : render(v, keyOffer()); // standard-ok: all put every value through esc()
    const again = el.querySelector<HTMLInputElement>(".db-teach input");
    if (again && typedWords && (again.form as HTMLFormElement).dataset["v"] === typedWords.list) {
      again.value = typedWords.text;
      if (typedWords.on) again.focus({ preventScroll: true });
    }
    if (names.length) el.querySelectorAll<HTMLInputElement>(".db-rename input").forEach((n, k) => (n.value = names[k] ?? n.value));
    // places and sizes are set as numbers here, never written into the markup
    const things = tab === "map" ? places(shown(biz), v.page.places) : null;
    for (const n of Array.from(el.querySelectorAll<HTMLElement>(".db-nd"))) {
      const item = things ? things.get(n.dataset["v"] ?? "") : has(drawn(v), n.dataset["v"] ?? "");
      if (!item) continue;
      n.style.setProperty("--x", String(item.x));
      n.style.setProperty("--y", String(item.y));
      if ("size" in item) n.style.setProperty("--size", String(item.size));
    }
    for (const w of Array.from(el.querySelectorAll<HTMLElement>(".db-vb"))) {
      w.style.setProperty("--x", w.dataset["x"] ?? "50");
      w.style.setProperty("--y", w.dataset["y"] ?? "50");
    }
    const map = el.querySelector<HTMLElement>(".db-map");
    map?.style.setProperty("--rows", map.dataset["rows"] ?? "1");
    if (back) el.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
  };

  /** Ask for every figure again. A later ask wins over an earlier one still on its way. */
  const figures = async (): Promise<void> => {
    const mine = ++asked;
    const got = await readFigures(ctx.data, { ...v, page: drawn(v) });
    if (mine !== asked || !alive) return;
    v.now = got.now;
    v.was = got.was;
    draw();
    if (v.selected) void trend(v.selected);
  };
  const trend = async (key: string): Promise<void> => {
    const item = has(drawn(v), key);
    v.trend = null;
    if (!item || !v.now.get(key)?.known) return;
    const got = await readTrend(ctx.data, item.name, v);
    if (!alive || v.selected !== key) return;
    v.trend = got;
    draw();
  };

  const load = async (): Promise<void> => {
    try {
      let p: unknown, n: unknown, who: unknown, seen: number;
      // read after the changes on their way, and again if another was made while reading
      do {
        seen = await changes.settled();
        [p, n, who] = await Promise.all([ctx.data.get("dashboard.page", {}), ctx.data.get("dashboard.numbers", {}), ctx.data.get("session.principals", {})]);
      } while (alive && changes.since(seen));
      const answer = (p as PageAnswer | null) ?? { mine: false, canPublish: false, zone: "UTC" };
      v.numbers = (n as NumberInfo[] | null) ?? [];
      v.who = new Map(((who as Who[] | null) ?? []).map((w) => [w.id, w]));
      v.mine = answer.mine;
      draftAt = answer.draftAt;
      v.canPublish = answer.canPublish;
      zone = answer.zone;
      v.today = todayIn(zone, ctx.now());
      v.page = answer.page ?? autoPage(v.numbers);
      changes.keep();
      v.state = "ready";
      draw();
      await figures();
    } catch {
      // a page already on screen stays there
      if (v.state !== "ready") v.state = "failed";
      draw();
    }
  };

  const say = (e: unknown): void => {
    v.note = (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.";
    draw();
  };
  const note = (sentence: string): void => say({ sentence });
  const changes = sender<Step & { undo: Step[] }>(
    async (name, input) => {
      // publishing names the draft this screen shows: one that changed elsewhere is refused and read again
      const sent = name === "dashboard.publish" && draftAt !== undefined ? { draftAt } : input;
      try {
        const got = await ctx.data.act(name, sent);
        if (name === "dashboard.save") draftAt = (got as { draftAt?: number } | null)?.draftAt;
        return got;
      } catch (e) {
        if (name === "dashboard.publish") void load();
        throw e;
      }
    },
    () => ({ page: v.page, mine: v.mine, undo: [...undo] }),
    (kept) => {
      v.page = kept.page;
      v.mine = kept.mine;
      undo.splice(0, undo.length, ...kept.undo);
      // ask only for what is missing: with the connection gone, asking again would blank every figure
      if (drawn(v).items.some((i) => !v.now.has(keyOf(i.name)))) void figures();
    },
    say,
  );
  const remember = (step: Step): void => {
    undo.push(step);
    if (undo.length > 30) undo.shift();
  };

  const apply = (next: Page, mine: boolean, sentence: string): void => {
    v.page = next;
    v.mine = mine;
    v.note = sentence;
    v.menu = null;
    draw();
    if (mine) changes.send("dashboard.save", { page: next }, figures);
    else changes.send("dashboard.discard", {}, load);
  };
  const save = (next: Page, sentence: string): void => {
    // moving or joining a waiting number puts it on the page, which can be one too many
    if (next.items.length > MOST) return note(FULL);
    remember({ page: v.page, mine: v.mine });
    apply(next, true, sentence);
  };
  const undoOne = (): void => {
    const last = undo.pop();
    if (!last) return;
    // undoing the first change gives up the copy, so the person sees what everyone sees again
    apply(last.page, last.mine, "Undone.");
  };
  const publish = (): void => {
    const before = [...undo];
    v.mine = false;
    undo.length = 0;
    changes.send("dashboard.publish", {}, async () => {
      v.note = "Everyone sees the page like this now.";
      await load();
    }, () => {
      // nobody was shown the page, so the changes made since still follow the earlier ones
      if (undo[0]) undo[0].mine = true;
      undo.unshift(...before);
    });
  };
  const back = (): void => {
    remember({ page: v.page, mine: true });
    v.mine = false;
    changes.send("dashboard.discard", {}, async () => {
      v.note = "This is everyone's page.";
      await load();
    });
  };
  const act = (name: string, input: unknown, sentence: string, then: () => void = () => {}): void => {
    ctx.data.act(name, input).then(async () => {
      v.note = sentence;
      await load();
      then();
    }, say);
  };
  const show = (period: PeriodKey, against: Against): void => {
    v.period = period;
    v.against = against;
    v.menu = null;
    v.note = "";
    v.now = new Map();
    v.was = new Map();
    v.trend = null;
    draw();
    void figures();
  };
  const decide = (yes: boolean, key: string): void => {
    const n = v.numbers.find((x) => keyOf(x.name) === key);
    if (!waiting(n)) return;
    const input = { name: n!.name, suggestionId: n!.suggested!.suggestionId };
    if (!yes) return act("numbers.dismiss", input, `Denied what was suggested for ${n!.name}.`);
    const fresh = isNew(n);
    const at = has(drawn(v), key);
    act("numbers.approve", input, `Everyone now counts ${n!.name} this way.`, () => {
      // an accepted new number stays where the admin saw it
      if (!fresh || !at || has(v.page, key)) return;
      if (v.page.items.length >= MOST) note(`Everyone now counts ${at.name} this way. ${FULL}`);
      else save({ ...v.page, items: [...v.page.items, at] }, `Everyone now counts ${at.name} this way. Show everyone to put it on their page.`);
    });
  };
  /** A suggested meaning answered on the map: the one that was read, by its own id. */
  const decideWord = (yes: boolean, name: string): void => {
    const n = v.numbers.find((x) => x.name === name);
    if (!n?.suggested) return;
    const input = { name, suggestionId: n.suggested.suggestionId };
    act(yes ? "numbers.approve" : "numbers.dismiss", input, yes ? `Everyone now means this by ${name}.` : `Turned down what was suggested for ${name}.`, () => void readMap());
  };
  const toTrigger = (menu: string): void => el.querySelector<HTMLElement>(`.db-wh[data-v="${menu}"]`)?.focus({ preventScroll: true });

  const press = (a: string, value: string): void => {
    if (a === "key-numbers") return askKeyNumbers();
    if (a === "use-word" || a === "drop-word") return decideWord(a === "use-word", value);
    if (a === "look" || a === "skip") return void answerApp(value, a === "look");
    if (a === "add-app" || a === "add-no") {
      biz.add = a === "add-app" ? noApp() : null;
      v.note = "";
      draw();
      const box = el.querySelector<HTMLInputElement>(".db-add input[name=docs]");
      box?.focus({ preventScroll: true });
      box?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (a === "use-app" || a === "read-docs") return useApp(a === "read-docs");
    if (a === "tab") {
      pickTab(value === "map" ? "map" : "numbers");
      // the link that was pressed is gone, so the keyboard goes on from the one that leads back
      el.querySelector<HTMLElement>('[data-a="tab"]')?.focus({ preventScroll: true });
    } else if (a === "thing") {
      biz.selected = biz.selected === value ? null : value;
      v.note = "";
      draw();
      // on a phone what was pressed is described below the list
      if (biz.selected) el.querySelector(".db-about")?.scrollIntoView({ block: "nearest" });
      el.querySelector<HTMLElement>(`.db-th[data-v="${CSS.escape(value)}"]`)?.focus({ preventScroll: true });
    } else if (a === "rename") ask({ do: "rename", list: value });
    else if (a === "connectto" && biz.selected) ask({ do: "connect", from: biz.selected, to: value });
    else if (a === "no") ask(null);
    else if (a === "swap" && biz.step?.do === "connect") ask({ do: "connect", from: biz.step.to, to: biz.step.from });
    else if (a === "yes" && biz.step?.do === "connect") {
      const from = thingOf(biz.step.from);
      const to = thingOf(biz.step.to);
      if (from && to) void linkThings(from, to);
    } else if (a === "menu") {
      v.menu = v.menu === value ? null : (value as View["menu"]);
      draw();
      el.querySelector<HTMLElement>(".db-menu [aria-checked=true]")?.focus({ preventScroll: true });
    } else if (a === "set-period") {
      show(value as PeriodKey, v.against);
      toTrigger("period");
    } else if (a === "set-against") {
      show(v.period, value as Against);
      toTrigger("against");
    }
    else if (a === "node") {
      v.selected = v.selected === value ? null : value;
      v.menu = null;
      v.note = "";
      v.trend = null;
      draw();
      if (v.selected) void trend(v.selected);
    } else if (a === "undo") undoOne();
    else if (a === "publish") publish();
    else if (a === "back") back();
    else if (a === "list") ctx.onOpen(value ? { kind: "data", id: value } : { kind: "data" });
    else if (a === "tv") ctx.onOpen({ kind: "tv" });
    else if (a === "accept" || a === "reject") decide(a === "accept", value);
    else if (a === "retry" && tab === "map") {
      biz.state = "loading";
      draw();
      void readMap();
    } else if (a === "retry") {
      v.state = "loading";
      draw();
      void load();
    }
  };

  /** True when the page itself did what the sentence asked. */
  const typed = (text: string): boolean => {
    // on the map a sentence is for the agent, not for the numbers page behind it
    if (v.state !== "ready" || tab === "map") return false;
    const ask = read(text, v.numbers.map((n) => n.name), v.page.items.map((i) => i.name));
    if (!ask) return false;
    if (ask.do === "period") show(ask.period ?? v.period, ask.against ?? v.against);
    else if (ask.do === "undo") undoOne();
    else if (ask.do === "everyone") {
      if (v.canPublish && v.mine) publish();
      else note(v.canPublish ? "Everyone already sees this page." : "Only an admin can change the page for everyone.");
    } else if (ask.do === "mine-off") {
      if (v.mine) back();
      else note("This is everyone's page.");
    } else if (ask.do === "type") act("numbers.type", { name: ask.name, value: ask.value }, `Typed in: ${ask.name} is ${ask.value}.`);
    else if (ask.do === "remove" || ask.do === "bigger" || ask.do === "smaller") onPage(ask.do, ask.name);
    else if (ask.do === "join") connect(ask.from, ask.to, ask.verb);
    else if (ask.do === "part") {
      const next = part(v.page, ask.a, ask.b);
      if (next.links.length === v.page.links.length) note(`${title(ask.a)} and ${ask.b} are not joined.`);
      else save(next, `Took apart ${ask.a} and ${ask.b}.`);
    } else put(ask.name);
    return true;
  };

  /** Take a number off, or change its size, and say so only if something changed. */
  const onPage = (what: "remove" | "bigger" | "smaller", name: string): void => {
    const all = drawn(v);
    const item = has(all, name);
    if (!item) return note(`${title(name)} is not on the page.`);
    if (what === "remove") {
      if (isNew(v.numbers.find((n) => keyOf(n.name) === keyOf(name)))) return note(`${title(name)} is waiting for an admin, so it stays until it is decided.`);
      return save(remove(v.page, name), `Took ${name} off the page.`);
    }
    const next = resize(keep(v.page, all, name), name, what === "bigger" ? 16 : -16);
    if (has(next, name)!.size === item.size) return note(`${title(name)} is as ${what === "bigger" ? "big" : "small"} as it gets.`);
    save(next, `Made ${name} ${what}.`);
  };
  const connect = (from: string, to: string, verb: string): void => {
    const all = drawn(v);
    const missing = [from, to].find((x) => !has(all, x));
    if (missing) return note(`${title(missing)} is not on the page.`);
    if (keyOf(from) === keyOf(to)) return note("A number cannot be joined to itself.");
    if (v.page.links.some((l) => keyOf(l.from) === keyOf(from) && keyOf(l.to) === keyOf(to) && l.verb === verb)) return note(`${title(from)} and ${to} are already joined.`);
    save(join(keep(v.page, all, from, to), from, to, verb), `Joined ${from} to ${to}.`);
  };
  const put = (name: string): void => {
    const known = v.numbers.find((n) => keyOf(n.name) === keyOf(name));
    if (has(drawn(v), name)) {
      v.selected = keyOf(name);
      v.note = "";
      v.trend = null;
      draw();
      void trend(v.selected);
    } else if (!known) {
      // never made up: the engine says where it would have to come from
      void readValue(ctx.data, name, { from: v.today, to: v.today }, true).then((x) => note(x.ask ?? x.why ?? `${title(name)} is not on the list of numbers.`));
    } else if (v.page.items.length >= MOST) note(FULL);
    else save(add(v.page, known.name), `Added ${known.name}.`);
  };

  const click = (e: MouseEvent): void => {
    // a press anywhere else closes the small "Connect to" menu
    if (!(e.target as HTMLElement).closest(".db-connect")) el.querySelector(".db-connect[open]")?.removeAttribute("open");
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
    if (!b) {
      if (v.menu) {
        v.menu = null;
        draw();
      }
      return;
    }
    press(b.dataset["a"] ?? "", b.dataset["v"] ?? "");
  };
  el.addEventListener("change", addFile);
  el.addEventListener("input", typing);
  const teach = (e: Event): void => {
    const add = (e.target as HTMLElement).closest<HTMLFormElement>(".db-add");
    if (add) {
      e.preventDefault();
      const what = wanted(biz.add?.typed ?? "");
      if (what) return void lookAt(what, appNameFrom(biz.add!.typed), "docsUrl" in what ? what.docsUrl : what.app);
      if (biz.add) biz.add.problem = "Paste a link that starts with https, or type the app's name.";
      return draw();
    }
    const renamed = (e.target as HTMLElement).closest<HTMLFormElement>(".db-rename");
    if (renamed) {
      e.preventDefault();
      const word = (name: string): string => renamed.querySelector<HTMLInputElement>(`[name=${name}]`)!.value.trim();
      const one = word("one");
      const many = word("many");
      if (one && many) void reshape([{ op: "type.update", type: renamed.dataset["v"], def: { title: one, plural: many } }], `Renamed to ${many}.`);
      return;
    }
    const form = (e.target as HTMLElement).closest<HTMLFormElement>(".db-teach");
    if (!form) return;
    e.preventDefault();
    const thing = biz.things.find((t) => t.list === form.dataset["v"]);
    const input = form.querySelector<HTMLInputElement>("input");
    const words = input?.value.trim() ?? "";
    if (!thing || !words || !ctx.askAgent) return;
    input!.value = "";
    // the list's own id, never its name: whoever may rename a list would be writing into your words
    ctx.askAgent(`A word for our business, about the list ${thing.list}: ${words}\nSuggest it as what that word means (numbers.suggest), so I can approve it.`);
  };
  el.addEventListener("submit", teach);
  const keys = (e: KeyboardEvent): void => {
    // typing in the box is not a move on the map
    if ((e.target as HTMLElement).tagName === "INPUT" && !(e.key === "Escape" && biz.step)) return;
    if (e.key === "Escape" && tab === "map" && biz.step) return ask(null);
    if (e.key === "Escape" && tab === "map" && biz.selected) {
      biz.selected = null;
      return draw();
    }
    if (e.key === "Escape" && (v.menu || v.selected)) {
      const menu = v.menu;
      const was = v.selected;
      if (menu) v.menu = null;
      else v.selected = null;
      draw();
      if (menu) toTrigger(menu);
      else if (was) el.querySelector<HTMLElement>(`.db-nd[data-v="${CSS.escape(was)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const n = (e.target as HTMLElement).closest<HTMLElement>(".db-nd");
    const by: Record<string, [number, number]> = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] };
    const step = by[e.key];
    if (tab === "map") {
      const at = n && e.shiftKey && step ? places(shown(biz), v.page.places).get(n.dataset["v"] ?? "") : undefined;
      if (!at || !step) return;
      e.preventDefault();
      return placeThing(at.list, at.x + step[0], at.y + step[1]);
    }
    const item = n && e.shiftKey && step ? has(drawn(v), n.dataset["v"] ?? "") : undefined;
    if (!item || !step) return;
    e.preventDefault();
    place(item.name, item.x + step[0], item.y + step[1]);
  };
  const moved = (name: string, x: number, y: number): Page => move(keep(v.page, drawn(v), name), name, x, y);
  const place = (name: string, x: number, y: number): void => save(moved(name, x, y), `Moved ${name}.`);
  el.addEventListener("click", click);
  el.addEventListener("keydown", keys);
  const dragging = drag(
    el,
    // the lines follow the number as it moves
    (key, x, y) => {
      const svg = el.querySelector(".db-ln");
      if (svg && tab === "map") {
        const at = places(shown(biz), v.page.places).set(key, { list: key, x, y });
        svg.outerHTML = mapLines(mapView(), shown(biz), at); // standard-ok: mapLines() puts every value through esc()
        return;
      }
      if (svg) svg.outerHTML = lines(v, withWaiting(moved(key, x, y), v.numbers)).paths; // standard-ok: lines() puts every value through esc()
    },
    (key, x, y) => {
      if (tab === "map") return placeThing(key, x, y);
      const item = has(drawn(v), key);
      if (item) place(item.name, x, y);
      else draw();
    },
    draw,
  );
  // the day can turn while the page is open
  let waitDay = (): void => {};
  const watchDay = (): void => {
    waitDay = ctx.later(60_000, () => {
      if (todayIn(zone, ctx.now()) !== v.today) draw();
      watchDay();
    });
  };
  watchDay();

  draw();
  void load().then(() => {
    if (!alive) return;
    void readKeyApp();
    // someone else changed something: read again, without losing where the person is
    const stops = ["dashboard.numbers", "dashboard.page"].map((q) => ctx.data.watch(q, {}, () => void load()));
    stops.push(ctx.data.watch("dashboard.things", {}, () => void (tab === "map" && readMap())));
    unwatch = () => stops.forEach((stop) => stop());
  });

  return {
    update(next) {
      ctx = { ...ctx, ...next };
      draw();
    },
    say: typed,
    hint: () => "Ask about a number, or change this page",
    unmount() {
      alive = false;
      unwatch();
      waitDay();
      dragging.stop();
      el.removeEventListener("click", click);
      el.removeEventListener("keydown", keys);
      el.removeEventListener("submit", teach);
      
      el.removeEventListener("change", addFile);
      el.removeEventListener("input", typing);
      el.innerHTML = "";
    },
  };
}
