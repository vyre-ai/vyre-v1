// The history of a goal as a person reads it: raw rows in, days with turning points, short lines and folded quiet check-ins out. Pure, so older rows join the same fold.
// It shows nothing the rows do not hold: a deadline that was not written down is left out, never guessed.
import { expandWords } from "../../../../lib/words/activity.ts";
import { codesInWords } from "../../../../lib/words/timeline.ts";
import { partsIn } from "../../../../lib/zones.ts";
import type { Activity, ActivityRow, Earlier, WhoId } from "./queries.ts";

/** Plain words, with the ones that stand out marked. */
export type Words = (string | { b: string })[];
export interface Check { at: number; no: boolean; label: string }
export interface Move { from: number; to: number; of: number; unit: string }
/** `by` is the agent whose hand it was, when a person had it done: the line names the person and shows the agent's face. */
export interface Turn { t: "turn"; at: number; mark: "started" | "done" | "missed" | "stopped" | "stuck" | "paused" | "deadline" | "decision"; title: string; sub: string; more: string[]; by?: { who: WhoId; name: string } }
/** `who` is "" for a line nobody in particular did. */
export interface Said { t: "said"; at: number; who: WhoId; name: string; words: Words; move?: Move; more: string[] }
export interface Quiet { t: "quiet"; at: number; checks: Check[]; sub: string }
export type Item = Turn | Said | Quiet;
export interface Day { title: string; items: Item[] }

export interface Reader { me: WhoId; now: number; nameOf(id: WhoId): string }

const DAY = 86_400_000;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number): string => String(n).padStart(2, "0");
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const bare = (s: string): string => s.trim().replace(/\.$/, "");

/** The number of the calendar day in the goal's zone, so two moments can be told a day apart. */
const dayNo = (at: number, zone: string): number => {
  const p = partsIn(at, zone);
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / DAY);
};
export const clockOf = (at: number, zone: string): string => {
  const p = partsIn(at, zone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
};
export const shortDay = (at: number, zone: string): string => {
  const p = partsIn(at, zone);
  return `${WEEKDAYS[p.dow]!.slice(0, 3)} ${p.day}`;
};
const date = (at: number, zone: string, now: number): string => {
  const p = partsIn(at, zone);
  return `${p.day} ${MONTHS[p.month - 1]}${p.year === partsIn(now, zone).year ? "" : ` ${p.year}`}`;
};
function heading(from: number, to: number, zone: string, now: number): string {
  const [a, b, today] = [dayNo(from, zone), dayNo(to, zone), dayNo(now, zone)];
  if (a === b) return b === today ? "Today" : b === today - 1 ? "Yesterday" : `${WEEKDAYS[partsIn(to, zone).dow]} ${date(to, zone, now)}`;
  const [x, y] = [partsIn(from, zone), partsIn(to, zone)];
  const first = x.month === y.month && x.year === y.year ? String(x.day) : x.year === y.year ? `${x.day} ${MONTHS[x.month - 1]}` : date(from, zone, now);
  return `${first} ${b - a === 1 ? "and" : "to"} ${date(to, zone, now)}`;
}

/** One check-in while its rows are read: what the number was, and what the agent said, if it did. */
interface CheckIn { t: "check"; at: number; line: string; n?: number; of?: number; by?: number; since: string; flat: boolean; no: boolean; why: string; report: string }
interface Plan { t: "plan"; at: number; who: WhoId; name: string; steps: string[] }
type Raw = Turn | Said | CheckIn | Plan;

const HIDDEN = new Set(["folder", "overlap"]);
const NOT_ANSWERED = /could not check in: |was asked to check in and did not/;
/** What a goal that runs is called in its history. */
const RUNS = new Set(["Planning", "Active", "Waiting on someone"]);
const LONG = 180;
/** A long text shows its first sentence and opens to the whole of it. */
function shorten(text: string): { short: string; more: string[] } {
  if (text.length <= LONG && !text.includes("\n")) return { short: text, more: [] };
  const first = /^[^\n]*?[.!?](?=\s)/.exec(text)?.[0] ?? text.split("\n")[0]!;
  return { short: first.length <= LONG ? first : `${first.slice(0, LONG - 1).trimEnd()}…`, more: text.split(/\n+/).filter((l) => l.trim() !== "") };
}

/** A newer first page in front of the rows already read. A page holds every row down to its oldest moment, so older rows stay only when the two touch; with a gap between them they are read again. */
export function joinPages(had: Activity | undefined, now: Activity): Activity {
  const end = now.rows.at(-1)?.at;
  if (!had || end === undefined || !now.more || (had.rows[0]?.at ?? 0) < end) return now;
  const older = had.rows.filter((r) => r.at < end);
  return older.length ? { ...now, rows: [...now.rows, ...older], more: had.more } : now;
}
/** The rows of "Show earlier" behind the ones on screen; asking twice adds nothing twice. */
export function addEarlier(had: Activity, page: Earlier): Activity {
  const end = had.rows.at(-1)?.at ?? Infinity;
  return { ...had, rows: [...had.rows, ...page.rows.filter((r) => r.at < end)], more: page.more };
}

export function timeline(a: Activity, r: Reader): Day[] {
  const { zone } = a;
  const view = { me: r.me, nameOf: r.nameOf, offsetMin: 0, zone };
  const named = (id: WhoId): string => (id === r.me ? "You" : r.nameOf(id));
  const inTeam = (id: WhoId): boolean => id === a.lead || a.helpers.includes(id);

  /** Whose face and whose name a line has: an agent outside the goal's team that acted for a person is that person's hand. */
  const doer = (row: ActivityRow, id: WhoId): { who: WhoId; name: string } => {
    const [actor, person] = (row.by ?? "").split(">");
    return { who: id, name: person && actor === id && !inTeam(id) ? named(person) : named(id) };
  };
  const credit = (row: ActivityRow): { face?: WhoId; by: string; hand?: Turn["by"] } => {
    const [actor = "", person] = (row.by ?? "").split(">");
    if (!/^(usr|agt)_/.test(actor)) return { by: "" };
    const inside = (id: WhoId): string => named(id).replace(/^(You|An agent)$/, (w) => w.toLowerCase());
    return { face: actor, by: `By ${inside(person ?? actor)}`, ...(person && person !== actor ? { hand: { who: actor, name: named(actor) } } : {}) };
  };
  /** The sentence without the name it starts with, and who that was. */
  const split = (row: ActivityRow): { who: WhoId; name: string; rest: string } => {
    const s = sentence(row);
    // a note stored by an older server can still hold a failure's code
    return { ...s, rest: codesInWords(s.rest) };
  };
  const sentence = (row: ActivityRow): { who: WhoId; name: string; rest: string } => {
    const m = /^\{who:([^}]+)\} /.exec(row.tpl ?? "");
    if (!m) return { who: "", name: "", rest: row.tpl ? expandWords(row.tpl, view) : row.text };
    return { ...doer(row, m[1]!), rest: expandWords(`{at:0}${row.tpl!.slice(m[0].length)}`, view).slice(expandWords("{at:0}", view).length) };
  };

  const rows = [...a.rows].reverse();
  // a goal's last turn writes a report and looks back, and both tell the same end: the report waits behind the other's press
  const closing = new Map<ActivityRow, string[]>();
  const told = new Set<ActivityRow>();
  for (const retro of rows.filter((x) => x.kind === "retro")) {
    const same = rows.filter((x) => x.kind === "report" && !told.has(x) && Math.abs(x.at - retro.at) < HOUR);
    for (const x of same) told.add(x);
    closing.set(retro, same.flatMap((x) => codesInWords(x.text).split(/\n+/).filter((l) => l.trim() !== "")));
  }
  const items: Raw[] = [];
  let last: CheckIn | undefined;
  let due: number | undefined;
  let waitingRead: Said | undefined;
  let missedRead = "";
  const say = (row: ActivityRow, who: WhoId, name: string, words: Words, more: string[] = []): Said => {
    const s: Said = { t: "said", at: row.at, who, name, words, more };
    items.push(s);
    return s;
  };
  const turn = (row: ActivityRow, mark: Turn["mark"], title: string, sub: string, more: string[] = [], by?: Turn["by"]): void => void items.push({ t: "turn", at: row.at, mark, title, sub, more, ...(by ? { by } : {}) });
  const plain = (row: ActivityRow): Said => {
    const s = split(row);
    const { short, more } = shorten(s.rest);
    return say(row, s.who, s.name, [s.who ? short : cap(short)], more);
  };

  const read: Record<string, (row: ActivityRow) => void> = {
    created: (row) => {
      if (!rows.some((x) => x.kind === "started" && Math.abs(x.at - row.at) < MINUTE)) plain(row);
    },
    started: (row) => {
      due = Number(/\{at:(\d+)\}/.exec(row.tpl ?? "")?.[1]) || undefined;
      const lead = named(a.lead);
      turn(row, "started", "Started", `${lead} ${lead === "You" ? "lead" : "leads"}${due ? `. Due ${date(due, zone, r.now)}` : ""}`);
    },
    extended: (row) => {
      const to = Number(/\{at:(\d+)\}/.exec(row.tpl ?? "")?.[1]) || undefined;
      const c = credit(row);
      const was = due !== undefined && to !== undefined && dayNo(due, zone) !== dayNo(to, zone) ? `It was ${date(due, zone, r.now)}` : "";
      turn(row, "deadline", to ? `Deadline moved to ${date(to, zone, r.now)}` : "Deadline changed", [c.by, was].filter(Boolean).join(". "), [], c.hand);
      due = to;
    },
    ended: (row) => {
      const all = split(row).rest;
      const how = /^(Done|Deadline missed|Missed|Stopped)\b/.exec(all)?.[1] ?? "Ended";
      const mark = how === "Done" ? "done" : how === "Stopped" ? "stopped" : "missed";
      const t = /(\d+) of (\d+) tasks done/.exec(all);
      const open = t ? Number(t[2]) - Number(t[1]) : 0;
      const c = credit(row);
      const left = open > 0 ? `${open} ${open === 1 ? "piece of work was" : "pieces of work were"} left open` : "";
      turn(row, mark, mark === "missed" ? "Deadline missed" : how, [mark === "stopped" ? c.by : "", left].filter(Boolean).join(". "), [all.slice(all.indexOf(". ") + 2)], mark === "stopped" ? c.hand : undefined);
    },
    status: (row) => {
      const m = /^Moved from (.+?) to ([^:]+?)(?:: ([\s\S]*?))?\.?$/.exec(split(row).rest);
      if (m?.[2] === "Stuck" || m?.[2] === "Paused") {
        const c: ReturnType<typeof credit> = m[2] === "Paused" ? credit(row) : { by: "" };
        turn(row, m[2] === "Stuck" ? "stuck" : "paused", m[2], [m[3] ? cap(m[3]) : "", c.by].filter(Boolean).join(". "), [], c.hand);
      } else if (m?.[1] === "Paused") {
        const { by, face } = credit(row);
        const [, person] = (row.by ?? "").split(">");
        if (face && by) say(row, face, named(person ?? face), ["carried on"]);
      } else if (m?.[1] === "Stuck" && RUNS.has(m[2]!)) say(row, "", "", ["Work goes on again"]);
    },
    checkin: (row) => {
      const all = split(row).rest.replace(/^Check-in: /, "");
      const line = bare(all.replace(/\. No progress for \d+ check-ins?/, ""));
      const n = /^-?\d+(\.\d+)?/.exec(line)?.[0];
      const of = /^\S+ of (\d+(\.\d+)?)/.exec(line)?.[1];
      const c: CheckIn = { t: "check", at: row.at, line, since: "", flat: /No progress for/.test(all), no: false, why: "", report: "" };
      if (n !== undefined) c.n = Number(n);
      if (of !== undefined) c.of = Number(of);
      const before = last?.n ?? (waitingRead?.move && c.n === waitingRead.move.to ? waitingRead.move.from : undefined);
      if (c.n !== undefined && before !== undefined) c.by = Number((c.n - before).toFixed(6));
      const apart = last ? dayNo(row.at, zone) - dayNo(last.at, zone) : 0;
      c.since = apart !== 1 ? "since the last check-in" : dayNo(row.at, zone) === dayNo(r.now, zone) ? "since yesterday" : "since the day before";
      // a number read on the way is told by the check-in that counts it
      if (waitingRead) items.splice(items.indexOf(waitingRead), 1);
      waitingRead = undefined;
      c.why = missedRead;
      missedRead = "";
      items.push(c);
      last = c;
    },
    reading: (row) => {
      const s = split(row);
      const m = /: (-?\d+(?:\.\d+)?)(?:, (up|down) (\d+(?:\.\d+)?) since [\w -]+)?$/.exec(s.rest);
      if (s.who || (!m && !/^Could not read/.test(s.rest))) return void plain(row);
      if (!m) return void (missedRead = "the number could not be read");
      const to = Number(m[1]);
      const from = waitingRead?.move?.from ?? (m[3] ? to - Number(m[3]) * (m[2] === "up" ? 1 : -1) : to);
      if (waitingRead) items.splice(items.indexOf(waitingRead), 1);
      waitingRead = say(row, "", "", [cap(s.rest.replace(/ since .*$/, ""))]);
      waitingRead.move = { from, to, of: a.target, unit: a.unit };
    },
    wake: (row) => {
      const s = split(row);
      if (/could not write the retrospective/.test(s.rest)) return void plain(row);
      if (!NOT_ANSWERED.test(s.rest)) return;
      const why = /could not check in: ([\s\S]*)/.exec(s.rest)?.[1]?.replace(/ Trying again in .*$/, "") ?? "";
      // the check-in it belongs to is the one just before it, never one of days ago
      if (!last || row.at - last.at >= DAY) return void plain(row);
      if (last.report) return;
      last.no = true;
      if (why) last.why = bare(why).replace(/^the computer it works on/, s.name === "You" ? "the computer" : `the computer ${s.name} works on`);
    },
    retro: (row) => {
      const s = split(row);
      const { short, more } = shorten(s.rest.replace(/^wrote the retrospective: /, "looked back: "));
      const rest = closing.get(row) ?? [];
      const own = more.length || !rest.length ? more : [cap(short.replace(/^looked back: /, ""))];
      say(row, s.who, s.name, [s.who ? short : cap(short)], [...own, ...rest]);
    },
    report: (row) => {
      if (told.has(row)) return;
      const text = codesInWords(row.text);
      if (last && !last.report && row.at - last.at < DAY) {
        last.report = text;
        last.no = false;
        return;
      }
      const who = (row.by ?? a.lead).split(">")[0]!;
      const { short, more } = shorten(text);
      say(row, who, named(who), [`reported: ${short}`], more);
    },
    task: (row) => {
      const t = row.ref ? a.tasks[row.ref] : undefined;
      const title = t?.title ?? bare(split(row).rest).replace(/ is done$/, "");
      if (t?.who) say(row, t.who, named(t.who), ["finished ", { b: title }]);
      else say(row, "", "", [{ b: title }, " is finished"]);
    },
    plan: (row) => {
      const s = split(row);
      const step = /^planned ([\s\S]*?)(?:\. Why: [\s\S]*)?\.?$/i.exec(s.rest);
      if (!step) return void plain(row);
      const title = (row.ref && a.tasks[row.ref]?.title) || step[1]!;
      const prev = items.at(-1);
      if (prev?.t === "plan" && prev.who === s.who && dayNo(prev.at, zone) === dayNo(row.at, zone)) {
        prev.steps.push(title);
        prev.at = row.at;
      } else items.push({ t: "plan", at: row.at, who: s.who, name: s.name, steps: [title] });
    },
    board: (row) => {
      const s = split(row);
      const m = /^wrote a decision: ([\s\S]+)$/i.exec(s.rest);
      if (!m) return void plain(row);
      const c = credit(row);
      turn(row, "decision", cap(bare(m[1]!)), c.by.replace("By", "Decided by"), [], c.hand);
    },
  };
  const counted = a.down ? countdownWords(a.down.target, a.unit) : undefined;
  for (const stored of rows) {
    const row = counted ? { ...stored, text: counted(stored.text), ...(stored.tpl ? { tpl: counted(stored.tpl) } : {}) } : stored;
    if (HIDDEN.has(row.kind)) continue;
    // after an edit of the deadline the one before it is not known any more
    if (row.kind === "edit" && /deadline/i.test(row.text)) due = undefined;
    (Object.hasOwn(read, row.kind) ? read[row.kind]! : plain)(row);
  }
  return byDay(fold(items, a, named), zone, r.now);
}

/** The server writes every number as "7 of 0"; a countdown is read as what is left. */
const countdownWords = (target: number, unit: string): ((text: string) => string) => {
  const own = unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const of = new RegExp(`(-?\\d+(?:\\.\\d+)?) of ${target}(?![\\d.]\\d)(?!\\d)${own ? `( ${own})?` : ""}`, "g");
  return (text) => text.replace(of, (_, n: string) => (target === 0 ? `${n}${unit ? ` ${unit}` : ""} left` : `${n}${unit ? ` ${unit}` : ""} (target ${target})`));
};

/** Still: the number did not move, and nothing says it did. */
const still = (c: CheckIn): boolean => (c.by !== undefined ? c.by === 0 : c.flat || !c.n);
function checkLine(c: CheckIn, a: Activity, named: (id: WhoId) => string): Said {
  const by = c.by ?? 0;
  const { short, more } = shorten(c.report);
  const told = c.no ? ` No answer${c.why ? `: ${c.why}` : ""}.` : c.report ? ` ${short}` : "";
  const what: Words = by !== 0 ? [{ b: `${Math.abs(by)} ${by > 0 ? "more" : "fewer"}` }, ` ${c.since}.${told}`] : [`${cap(c.line)}.${told}`];
  const of = c.of ?? a.target;
  return {
    t: "said", at: c.at, who: a.lead, name: named(a.lead), words: [c.no ? "was asked to check in. " : "checked in. ", ...what], more,
    ...(by !== 0 && of > 0 ? { move: { from: c.n! - by, to: c.n!, of, unit: a.unit } } : {}),
  };
}
const NUMBERS = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
function notAnswered(checks: Check[], name: string): string {
  const k = checks.filter((c) => c.no).length;
  if (k === 0) return "";
  if (k === checks.length) return `${name} did not answer`;
  const atEnd = checks.slice(-k).every((c) => c.no);
  return `${name} did not answer ${atEnd ? `the last ${NUMBERS[k] ?? k}`.replace(/ $/, "") : k === 1 ? "one of them" : `${NUMBERS[k] ?? k} of them`}`;
}

/** Check-ins where nothing moved, one after the other, become one line; so do the steps of one plan. */
function fold(raw: Raw[], a: Activity, named: (id: WhoId) => string): Item[] {
  const out: Item[] = [];
  for (const it of raw) {
    if (it.t === "check" && still(it)) {
      const label = it.no ? `No answer${it.why ? `: ${it.why}` : ""}` : it.report || cap(it.why || it.line);
      const prev = out.at(-1);
      const q: Quiet = prev?.t === "quiet" ? prev : { t: "quiet", at: it.at, checks: [], sub: "" };
      if (q !== prev) out.push(q);
      q.checks.push({ at: it.at, no: it.no, label });
      q.at = it.at;
      q.sub = notAnswered(q.checks, named(a.lead));
    } else if (it.t === "check") out.push(checkLine(it, a, named));
    else if (it.t === "plan") {
      const one = it.steps.length === 1;
      const what: Words = one ? [{ b: it.steps[0]! }] : [{ b: `${it.steps.length} pieces of work` }];
      out.push({ t: "said", at: it.at, who: it.who, name: it.name, words: it.who ? ["planned ", ...what] : ["Planned ", ...what], more: one ? [] : it.steps });
    } else out.push(it);
  }
  return out;
}

function byDay(items: Item[], zone: string, now: number): Day[] {
  const days: Day[] = [];
  for (const it of [...items].reverse()) {
    const title = heading(it.t === "quiet" ? it.checks[0]!.at : it.at, it.at, zone, now);
    if (days.at(-1)?.title === title) days.at(-1)!.items.push(it);
    else days.push({ title, items: [it] });
  }
  return days;
}
