// Calendar: a week with its hours on a wide page, one day as a list on a narrow one. Pressing an event opens it where it stands; pressing an empty hour begins a new one there.
import { shape } from "../shape.ts";
import { shutButton } from "../layers.ts";
import { esc } from "../esc.ts";
import { keptThing } from "../kept-words.ts";
import { patch } from "../morph.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { addDays, dayStart, fieldsAt, isLong, monthOf, weekDays } from "./days.ts";
import { dayHtml, eventHtml, formHtml, gridHtml, headHtml, HOUR_PX, stripHtml } from "./parts.ts";
import type { Form, Found } from "./parts.ts";
import type { Cal, Opened, Week } from "./queries.ts";

/** Below this many pixels seven days do not fit beside each other. */
const NARROW = 640;
const HOUR = 3_600_000;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

const sentenceOf = (e: unknown): string => {
  const s = (e as { sentence?: unknown } | null)?.sentence;
  return typeof s === "string" ? s : "That did not work. Try again.";
};

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let gone = false;
  let offWeek: (() => void)[] = [];
  let tick: (() => void) | null = null;
  const S = {
    day: dayStart(first.now()),
    narrow: el.clientWidth > 0 && el.clientWidth < NARROW,
    /** one day of a wide page, opened as a list */
    list: false,
    week: null as Week | null,
    failed: false,
    cals: [] as Cal[],
    /** the event that is open; `opened` is null while it is being read */
    open: "",
    opened: null as Opened | null,
    form: null as Form | null,
    found: null as Found,
    sure: false,
    all: false,
    busy: false,
    said: "",
    /** the hours were brought into view for this week */
    placed: false,
  };
  /** where the open piece stands: right of `x`, or left of `left` when that does not fit */
  let spot = { x: 0, left: 0, y: 0 };
  let from: HTMLElement | null = null;
  /** Each opening and each read of a week has a number, so a late answer for another one is dropped. */
  let turn = 0;
  let reading = 0;
  let typed = false; // the person typed in the form that stands open

  // a typed form outlives a reload or leaving the page; Cancel, Escape and a save that holds forget it
  const unsent = keptThing<Form>("calendar");
  typed = (S.form = unsent.get()) !== null;
  const days = (): number[] => weekDays(S.day);
  const seen = (): boolean => S.form !== null || S.open !== "";

  const draw = (): void => {
    if (gone) return;
    if (typed && S.form) unsent.set(S.form);
    const now = ctx.now(), week = days(), events = S.week?.events ?? [];
    el.classList.add("v2", "v2-calendar");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.classList.toggle("narrow", S.narrow);
    el.setAttribute("data-theme", ctx.theme);
    const day = S.narrow || S.list;
    const page = S.failed && !S.week ? '<p class="cl-q" data-key="failed">The calendar could not be read. <button class="cl-link" data-act="again">Try again</button></p>'
      : !S.week ? `<div data-key="wait">${shape("rows", 5)}</div>`
      : day ? dayHtml(S.day, events, S.cals, now, S.open) : gridHtml(week, events, S.cals, now, S.open);
    const more = S.week?.more ? '<p class="cl-q" data-key="more">This week has more events than fit here.</p>' : "";
    const pop = S.form ? formHtml(S.form, S.cals, S.busy, S.said, S.found, now)
      : S.opened ? eventHtml(S.opened, S.cals, now, S)
      : S.open ? `<h2 id="cl-pt">Event</h2>${S.said ? `<p class="cl-err" role="alert">${esc(S.said)}</p>` : '<p role="status">Loading.</p>'}` : "";
    patch(el, `<div class="cl${day ? " list" : ""}" data-key="page">${headHtml(monthOf(week, S.narrow), S.list && !S.narrow)}${day ? stripHtml(week, events, S.day, now) : ""}<div class="cl-body" data-key="body">${page}${more}</div></div>${pop ? `<div class="cl-back" data-act="shut" data-key="back"></div><div class="cl-pop${S.form ? "" : " cl-x"}" data-key="pop" data-closes='.cl-back[data-act="shut"]' role="dialog" aria-labelledby="cl-pt" tabindex="-1">${S.form ? "" : shutButton('data-act="shut"')}${pop}</div>` : ""}`); // standard-ok: parts.ts puts every value through esc(), tested with hostile words
    place();
    if (!day && S.week && !S.placed) hours();
  };

  /** The day begins at eight, or an hour before the first thing in the week. */
  const hours = (): void => {
    const body = el.querySelector(".cl-body");
    if (!body) return;
    S.placed = true;
    const starts = (S.week?.events ?? []).filter((e) => !isLong(e)).map((e) => new Date(e.startsAt).getHours() - 1);
    body.scrollTop = Math.max(0, Math.max(0, Math.min(8, ...starts)) * HOUR_PX - 12);
  };

  /** The open piece stands beside what was pressed, inside the page. A narrow page has it at the bottom (calendar.css). */
  const place = (): void => {
    const p = el.querySelector<HTMLElement>(".cl-pop");
    if (!p) return;
    if (S.narrow) return void p.removeAttribute("style");
    const x = spot.x + 20 + p.offsetWidth > el.clientWidth ? spot.left - 8 - p.offsetWidth : spot.x + 8;
    p.style.left = `${Math.max(12, x)}px`;
    p.style.top = `${Math.max(12, Math.min(spot.y - 24, el.clientHeight - p.offsetHeight - 12))}px`;
  };
  const focusIn = (): void => el.querySelector<HTMLElement>(".cl-pop [data-focus], .cl-pop")?.focus({ preventScroll: true });
  const at = (b: HTMLElement, e?: MouseEvent): void => {
    const box = el.getBoundingClientRect(), r = b.getBoundingClientRect();
    from = b;
    spot = e && e.detail > 0 ? { x: e.clientX - box.left, left: e.clientX - box.left, y: e.clientY - box.top } : { x: r.right - box.left, left: r.left - box.left, y: r.top - box.top + 24 };
  };

  const load = async (): Promise<void> => {
    const n = ++reading;
    for (const f of offWeek) f();
    const week = days();
    const input = { from: week[0]!, to: addDays(week[6]!, 1) };
    S.week = null;
    S.failed = false;
    S.placed = false;
    draw();
    const take = (v: unknown): void => {
      if (gone || n !== reading || !Array.isArray((v as Week | null)?.events)) return;
      S.week = v as Week;
      S.failed = false;
      draw();
    };
    offWeek = [ctx.data.watch("calendar.events", input, take), ctx.data.watch("calendar.list", {}, (v) => { if (!gone && Array.isArray(v)) { S.cals = v as Cal[]; draw(); } })];
    const [events, cals] = await Promise.all([ctx.data.get("calendar.events", input).catch(() => null), ctx.data.get("calendar.list", {}).catch(() => null)]);
    if (gone || n !== reading) return;
    if (Array.isArray(cals)) S.cals = cals as Cal[];
    take(events);
    S.failed = !S.week;
    draw();
  };
  /** The same week again, without taking away what is drawn. */
  const again = async (): Promise<void> => {
    const n = reading, week = days();
    const v = await ctx.data.get("calendar.events", { from: week[0]!, to: addDays(week[6]!, 1) }).catch(() => null);
    if (!gone && n === reading && v) S.week = v as Week;
  };
  /** Another day; the week is read only when it is another week. */
  const show = (day: number): void => {
    const same = days()[0] === weekDays(day)[0];
    S.day = day;
    if (same) draw();
    else void load();
  };

  /** Free times of the next two weeks, for me and the guests, as long as the event is now. */
  const find = async (): Promise<void> => {
    const whole = readForm(), f = S.form;
    if (!f) return;
    const emails = f.people.split(/[\s,;]+/).filter(Boolean);
    const wrong = emails.find((x) => !EMAIL.test(x));
    const long = Math.round((f.endsAt - f.startsAt) / 60_000);
    S.said = !whole ? "Fill in the dates and times." : wrong ? `${wrong} is not an email address.` : long < 5 || long > 600 ? "That length is too short or too long to look for." : "";
    if (S.said) return draw();
    const n = turn;
    S.found = "wait";
    draw();
    try {
      const me = ((await ctx.data.get("session.me", {})) as { id?: string } | null)?.id;
      const people = [...new Set([...(me ? [me] : []), ...emails])];
      if (!people.length) throw new Error("nobody");
      const range = { people, from: ctx.now(), to: addDays(dayStart(ctx.now()), 14) };
      const [free, busy] = await Promise.all([
        ctx.data.get("calendar.find_time", { ...range, durationMinutes: long, workingHoursOnly: true, limit: 4 }),
        ctx.data.get("calendar.availability", range),
      ]) as [{ slots: { startsAt: number; endsAt: number }[] }, { unknown?: string[] }];
      // an answer for guests or a length that have changed since is dropped
      if (gone || n !== turn || S.found !== "wait") return;
      S.found = { slots: free.slots, unseen: busy.unknown ?? [] };
    } catch (e) {
      if (gone || n !== turn || S.found !== "wait") return;
      S.found = null;
      S.said = sentenceOf(e);
    }
    draw();
  };

  const shut = (): void => {
    turn++;
    S.found = null;
    if (S.form) unsent.set(null);
    const back = from;
    Object.assign(S, { open: "", opened: null, form: null, sure: false, all: false, busy: false, said: "" });
    from = null;
    draw();
    if (back?.isConnected) back.focus({ preventScroll: true });
  };

  const open = async (id: string, go = false): Promise<void> => {
    const n = ++turn;
    const known = S.week?.events.find((e) => e.id === id);
    Object.assign(S, { form: null, open: id, opened: known ? { event: known, mine: "" } : null, sure: false, all: false, said: "" });
    draw();
    focusIn();
    try {
      const o = (await ctx.data.get("calendar.event", { id })) as Opened | null;
      if (gone || n !== turn || !o) return;
      // while it was read the person may have begun to change it: the form keeps what was typed
      if (S.form) return;
      S.opened = o;
      if (go) show(dayStart(o.event.startsAt));
    } catch (e) {
      if (gone || n !== turn) return;
      S.said = sentenceOf(e);
    }
    draw();
  };

  const blank = (startsAt: number): void => {
    turn++;
    typed = false;
    Object.assign(S, { open: "", opened: null, sure: false, said: "", found: null });
    S.form = { id: "", calendarId: S.cals[0]?.id ?? "", title: "", startsAt, endsAt: startsAt + HOUR, allDay: false, where: "", emails: [], people: "", guests: [], version: 0, series: false, key: `calendar-${crypto.randomUUID()}` };
    draw();
    focusIn();
  };
  const edit = (): void => {
    const e = S.opened?.event;
    if (!e) return;
    typed = false;
    S.said = "";
    S.found = null;
    S.form = { ...e, emails: [], people: e.guests.map((g) => g.email).join(", "), key: "" };
    draw();
    focusIn();
  };

  /** What the fields hold now. A field left empty keeps the time it had, and Save says so. */
  const readForm = (f = S.form): boolean => {
    const box = el.querySelector<HTMLFormElement>(".cl-pop form");
    if (!f || !box) return false;
    const v = (n: string): string => box.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${n}"]`)?.value ?? "";
    f.title = v("title");
    f.where = v("where");
    f.whole = box.querySelector<HTMLInputElement>("[name=which]:checked")?.value === "all";
    f.people = v("people");
    f.calendarId = v("calendarId") || f.calendarId;
    const a = fieldsAt(v("d0"), f.allDay ? "00:00" : v("t0"));
    const last = fieldsAt(v("d1"), f.allDay ? "00:00" : v("t1"));
    const b = f.allDay && !Number.isNaN(last) ? addDays(last, 1) : last;
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    f.startsAt = a;
    f.endsAt = b;
    return true;
  };

  /** Run one change; when it holds, the open piece goes and the week is read again. */
  const change = async (act: string, input: unknown, stay = false): Promise<void> => {
    if (S.busy) return;
    const n = turn;
    S.busy = true;
    S.said = "";
    draw();
    try {
      await ctx.data.act(act, input);
      if (act === "calendar.add" || act === "calendar.change") unsent.set(null);
      await again();
      if (gone || n !== turn) return draw();
      S.busy = false;
      if (stay) return void open(S.open);
      shut();
    } catch (e) {
      if (gone || n !== turn) return;
      S.busy = false;
      S.said = sentenceOf(e);
      draw();
    }
  };
  const save = (): void => {
    const whole = readForm(), f = S.form;  if (!f || S.busy) return;
    const emails = f.people.split(/[\s,;]+/).filter(Boolean);
    const wrong = emails.find((x) => !EMAIL.test(x));
    S.said = !f.title.trim() ? "Give it a name." : !whole ? "Fill in the dates and times." : f.endsAt <= f.startsAt ? "It ends before it starts." : wrong ? `${wrong} is not an email address.` : "";
    if (S.said) return draw();
    const w = { title: f.title.trim(), startsAt: f.startsAt, endsAt: f.endsAt, allDay: f.allDay, where: f.where.trim(), emails: [...new Set(emails)] };
    S.day = S.narrow || S.list ? dayStart(f.startsAt) : S.day;
    void (f.id ? change("calendar.change", { ...w, id: f.id, version: f.version, guests: f.guests, whole: !!f.whole }) : change("calendar.add", { ...w, calendarId: f.calendarId, key: f.key }));
  };

  /** The next full hour of the day that is shown. */
  const soon = (): number => {
    const now = ctx.now(), d = days().includes(dayStart(now)) && !S.narrow && !S.list ? dayStart(now) : S.day;
    const h = d === dayStart(now) ? Math.min(23, new Date(now).getHours() + 1) : 9;
    return new Date(d).setHours(h, 0, 0, 0);
  };

  const click = (e: MouseEvent): void => {
    const b = (e.target as Element | null)?.closest<HTMLElement>("[data-act]");
    if (!b || !el.contains(b) || b.getAttribute("aria-disabled") === "true") return;
    const day = Number(b.dataset["day"]), id = b.dataset["id"] ?? "";
    switch (b.dataset["act"]) {
      case "open": at(b); return void open(id);
      case "slot": {
        at(b, e);
        const min = Math.floor((e.clientY - b.getBoundingClientRect().top) / (HOUR_PX / 2)) * 30;
        return blank(new Date(day).setHours(0, Math.max(0, Math.min(min, 1410)), 0, 0));
      }
      case "new": at(b); spot.y += b.offsetHeight + 8; return blank(soon());
      case "day": S.list = !S.narrow; return show(day);
      case "week": S.list = false; S.placed = false; return draw();
      case "prev": return show(addDays(S.day, -7));
      case "next": return show(addDays(S.day, 7));
      case "today": S.placed = false; return show(dayStart(ctx.now()));
      case "again": return void load();
      // a finger beside the sheet must not lose what was typed; Cancel and Escape still close it
      case "shut": return typed && S.form && b.classList.contains("cl-back") ? focusIn() : shut();
      case "guests": S.all = true; return draw();
      case "find": return void find();
      case "pick": {
        readForm();
        if (!S.form) return;
        Object.assign(S.form, { startsAt: Number(b.dataset["at"]), endsAt: Number(b.dataset["to"]) });
        Object.assign(S, { found: null, said: "" });
        typed = true;
        draw();
        return el.querySelector<HTMLElement>(".cl-pop [name=t0]")?.focus({ preventScroll: true });
      }
      case "edit": return edit();
      case "ask-remove": S.sure = true; draw(); return focusIn();
      case "keep": S.sure = false; draw(); return focusIn();
      case "remove": return void change("calendar.remove", { id: S.open });
      case "answer": return void change("calendar.answer", { id: S.open, response: b.dataset["k"] }, true);
    }
  };
  const changed = (e: Event): void => {
    const t = e.target as HTMLInputElement, f = S.form;
    if (!f) return;
    // what was found was for other guests or another length
    if (S.found && ["people", "d0", "d1", "t0", "t1", "allDay"].includes(t.name)) S.found = null;
    if (t.name === "allDay") {
      readForm();
      f.allDay = t.checked;
      const a = dayStart(f.startsAt);
      Object.assign(f, t.checked ? { startsAt: a, endsAt: addDays(dayStart(Math.max(a, f.endsAt - 1)), 1) } : { startsAt: new Date(a).setHours(9), endsAt: new Date(addDays(dayStart(f.endsAt), -1)).setHours(10) });
      return draw();
    }
    const [was, end] = [f.startsAt, f.endsAt];
    // a later start takes the end with it, so the length stays
    if ((t.name === "d0" || t.name === "t0") && readForm() && f.startsAt !== was) {
      f.endsAt = f.allDay ? addDays(f.startsAt, Math.round((end - was) / 86_400_000)) : f.startsAt + (end - was);
      draw();
      for (const n of ["d1", "t1"]) {
        const i = el.querySelector<HTMLInputElement>(`.cl-pop [name="${n}"]`);
        if (i) i.value = i.getAttribute("value") ?? "";
      }
    }
  };
  // a copy is read: the fields' own change handler still needs the times as they were
  const input = (): void => {
    typed = true;
    const copy = S.form && { ...S.form };
    if (copy && (readForm(copy), true)) unsent.set(copy);
  };
  const submit = (e: Event): void => { e.preventDefault(); save(); };
  const key = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !seen()) return;
    e.stopPropagation();
    shut();
  };

  const size = new ResizeObserver(() => {
    const narrow = el.clientWidth > 0 && el.clientWidth < NARROW;
    if (narrow === S.narrow) return place();
    S.narrow = narrow;
    S.placed = false;
    draw();
  });
  /** The line of the hour moves on. */
  const follow = (): void => { tick = ctx.later(60_000, () => { draw(); follow(); }); };

  el.addEventListener("click", click);
  el.addEventListener("change", changed);
  el.addEventListener("submit", submit);
  el.addEventListener("input", input);
  el.addEventListener("keydown", key);
  size.observe(el);
  void load();
  follow();
  if (first.id) void open(first.id, true);
  return {
    update(c) {
      const id = c.id !== ctx.id ? c.id : undefined;
      ctx = { ...ctx, ...c };
      draw();
      if (id) void open(id, true);
    },
    unmount() {
      gone = true;
      tick?.();
      size.disconnect();
      for (const f of offWeek) f();
      el.removeEventListener("click", click);
      el.removeEventListener("change", changed);
      el.removeEventListener("input", input);
      el.removeEventListener("submit", submit);
      el.removeEventListener("keydown", key);
      el.innerHTML = "";
      el.classList.remove("v2", "v2-calendar", "dark", "narrow");
    },
  };
}
