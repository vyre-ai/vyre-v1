// The Dashboard: big numbers, how they connect, and who keeps each one. Ported from the approved drawing (design parts 9 and 20).
// The figures come from the numbers engine. A change to the page is the person's own until they show it to everyone.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { todayIn } from "../../../../lib/period.ts";
import type { Against, PeriodKey } from "../../../../lib/period.ts";
import { MOST, add, autoPage, has, isNew, join, keep, keyOf, move, part, remove, resize, title, waiting, withWaiting } from "./model.ts";
import { read } from "./say.ts";
import { readFigures, readTrend, readValue } from "./load.ts";
import { drawn, lines, render } from "./render.ts";
import type { View } from "./render.ts";
import type { NumberInfo, Page, PageAnswer, Who } from "./queries.ts";
import { drag } from "./drag.ts";
import { sender } from "./send.ts";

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
    el.innerHTML = render(v); // standard-ok: render() puts every value through esc()
    // places and sizes are set as numbers here, never written into the markup
    for (const n of Array.from(el.querySelectorAll<HTMLElement>(".db-nd"))) {
      const item = has(drawn(v), n.dataset["v"] ?? "");
      if (!item) continue;
      n.style.setProperty("--x", String(item.x));
      n.style.setProperty("--y", String(item.y));
      n.style.setProperty("--size", String(item.size));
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
  const toTrigger = (menu: string): void => el.querySelector<HTMLElement>(`.db-wh[data-v="${menu}"]`)?.focus({ preventScroll: true });

  const press = (a: string, value: string): void => {
    if (a === "menu") {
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
    else if (a === "list") ctx.onOpen({ kind: "data", id: value });
    else if (a === "tv") ctx.onOpen({ kind: "tv" });
    else if (a === "accept" || a === "reject") decide(a === "accept", value);
    else if (a === "retry") {
      v.state = "loading";
      draw();
      void load();
    }
  };

  /** True when the page itself did what the sentence asked. */
  const typed = (text: string): boolean => {
    if (v.state !== "ready") return false;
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
  const keys = (e: KeyboardEvent): void => {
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
      if (svg) svg.outerHTML = lines(v, withWaiting(moved(key, x, y), v.numbers)).paths; // standard-ok: lines() puts every value through esc()
    },
    (key, x, y) => {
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
    // someone else changed something: read again, without losing where the person is
    const stops = ["dashboard.numbers", "dashboard.page"].map((q) => ctx.data.watch(q, {}, () => void load()));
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
      el.innerHTML = "";
    },
  };
}
