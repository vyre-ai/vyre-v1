// What must be true at the end of a played month (month-play.ts): every message answered once, every check-in made once, every agent carried on where it was.
import type { Month, Turn } from "./month.ts";
import { listFires } from "./month-leaver.ts";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const DAYS = 30;
/** Of all plans being full: the first day, and the day and hour they open again. */
export const NONE_LEFT = { from: 18, until: 20, hour: 15 };

export interface Wake {
  id: string;
  goal_id: string;
  reason: string;
  state: string;
  due_at: number;
  created_at: number;
  reported_at: number | null;
}

export interface Goal {
  id: string;
  title: string;
  threadId: string;
  status: string;
  statusReason?: string;
  checkins: number;
}

/** What the month leaves behind for the checks. */
export interface MonthEnd {
  m: Month;
  turns: ReturnType<Month["turns"]>;
  daily: Goal;
  weekly: Goal;
  leads: { daily: string; weekly: string };
  tomo: string;
  /** the chat with Mira */
  chat: string;
  /** the plan that is full from day 10 to 12 */
  first: string;
  messages: Array<{ body: string; agent: string; day: number }>;
  /** days the server was away, and days it died before it could make the check-in */
  down: Set<number>;
  unseen: Set<number>;
  /** days the owner was locked out after a restart, `until` is the day they signed in: work with an open question waits for them */
  locked: Array<{ from: number; until: number }>;
  morning: (day: number) => number;
  goal: (id: string) => Promise<Goal>;
  say: (line: string) => void;
  faults: string[];
}

export async function checkMonth(end: MonthEnd): Promise<void> {
  const { m, turns, daily, weekly, chat, first, messages, down, unseen, locked, morning, say, faults } = end;
  const lockedOn = (day: number): boolean => locked.some((l) => day >= l.from && day < l.until);
  /** the last morning by which work of this day must be done: the one after the owner signed in, if they were locked out then */
  const latest = (day: number): number =>
    morning(1 + Math.max(day, ...locked.filter((l) => day >= l.from && day < l.until).map((l) => l.until)));
  const done = turns.filter((t) => t.what === "end");
  const count = (sql: string, ...a: string[]): number => m.rows<{ n: number }>(sql, ...a)[0]!.n;
  for (const x of messages) {
    const arrived = count("SELECT COUNT(*) AS n FROM chat_message WHERE body = ?", x.body);
    const answers = count(
      "SELECT COUNT(*) AS n FROM chat_message WHERE kind = 'agent' AND author = ? AND body LIKE ?",
      x.agent,
      `%[${x.body}]%`,
    );
    const full = x.day >= NONE_LEFT.from && x.day <= NONE_LEFT.until ? " (all plans were full then)" : "";
    if (arrived !== 1) faults.push(`${x.body} is there ${arrived} times`);
    if (answers !== 1) {
      faults.push(`${x.body} was answered ${answers} times${full}`);
      for (const t of turns.filter((t) => t.asked.includes(x.body)))
        say(
          `  tried ${x.body}: ${t.what} on ${t.ref} at ${new Date(t.at).toISOString()}, asked [${t.asked.slice(0, 200)}]`,
        );
    } else if (full && !done.some((t) => t.asked.includes(x.body) && t.at < latest(NONE_LEFT.until)))
      faults.push(`${x.body} was answered only when somebody wrote again, not when a plan opened`);
  }
  for (const [g, lead] of [
    [daily, end.leads.daily],
    [weekly, end.leads.weekly],
  ] as const) {
    const now = await end.goal(g.id);
    const wakes = m.rows<Wake>("SELECT * FROM goals_wake WHERE goal_id = ? ORDER BY created_at", g.id);
    const states = wakes.reduce<Record<string, number>>((s, w) => ({ ...s, [w.state]: (s[w.state] ?? 0) + 1 }), {});
    say(`${g.title}: ${now.status}, ${now.checkins} check-ins, wakes ${JSON.stringify(states)}`);
    // nobody registers in this month, so "stuck" is the honest word for the daily goal by then
    if (!["planning", "on_track", "at_risk", "active", "stuck"].includes(now.status)) {
      faults.push(`${g.title} ends the month as "${now.status}": ${now.statusReason ?? ""}`);
      // what still waits, and since when: a red run has to say where it hangs
      for (const q of m.rows(
        "SELECT qseq, state, turn_id, enqueued_at, held_until, told_until FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq DESC LIMIT 4",
        g.threadId,
      ))
        say(`  in its chat: ${JSON.stringify(q)}`);
      for (const w of wakes.slice(-4)) say(`  wake: ${JSON.stringify(w)}`);
      for (const t of turns.filter((t) => t.goalId === g.id && t.at >= morning(NONE_LEFT.from)))
        say(`  turn: ${t.what} on ${t.ref} at ${new Date(t.at).toISOString()} wake ${t.wakeId}`);
    }
    const mine = done.filter((t) => t.goalId === g.id);
    if (mine.some((t) => t.thread !== g.threadId || t.agent !== lead))
      faults.push(`${g.title}: a check-in ran in another chat or by another agent`);
    for (let day = 1; day <= DAYS; day++) {
      const at = morning(day);
      const due = g === daily || new Date(at).getUTCDay() === 1;
      const excused = down.has(day) || unseen.has(day) || (day >= NONE_LEFT.from && day <= NONE_LEFT.until);
      // what the goal itself kept, not the stand-in's book: a kill can cut the book off after the check-in was kept
      // by the day it was made, not the day it was first asked for: one that waited for a plan is made later and covers that day.
      // The day the server died and stayed away is the one exception: what was asked for then is made on the day it is back
      const gone = down.has(day + 1) && !down.has(day);
      const until = gone ? Math.max(morning(day + 4), latest(day + 3)) : at + DAY;
      const inTime = wakes.filter((w) => w.state === "reported" && w.reported_at! >= at && w.reported_at! < until);
      // a check-in the stop cut off is folded into the one made when the server is back: exactly one report then covers the whole stop
      const own = wakes.filter((w) => w.created_at >= at && w.created_at < at + DAY);
      const folded = gone && own.length > 0 && own.every((w) => w.state === "dropped");
      const ran = folded ? inTime : inTime.filter((w) => !gone || w.created_at < at + DAY);
      // one check-in can cover several wake-ups: they are then reported in the same moment
      const made = new Set(ran.map((w) => w.reported_at)).size;
      if (due && !excused && (lockedOn(day) ? made > 1 : made !== 1)) {
        faults.push(`${g.title}: ${made} check-ins on day ${day}`);
        for (const w of wakes.filter((w) => w.due_at >= at - DAY && w.due_at < at + DAY))
          say(
            `  day ${day}: wake ${w.reason} ${w.state} due ${new Date(w.due_at).toISOString()} made ${new Date(w.created_at).toISOString()}`,
          );
        for (const t of turns.filter((t) => t.goalId === g.id && t.at >= at - DAY && t.at < at + DAY))
          say(
            `  day ${day}: ${t.what} count ${t.count} at ${new Date(t.at).toISOString()} took ${JSON.stringify(t.took ?? null).slice(0, 160)}`,
          );
      }
    }
    // counted in the chat itself, where a person reads it. A check-in that is asked for again after a kill is still told once
    const told = new Map<string, number>();
    for (const { body } of m.rows<{ body: string }>("SELECT body FROM chat_message WHERE thread = ?", g.threadId))
      for (const [, id] of body.matchAll(/ check-in (\S+)/g)) told.set(id!, (told.get(id!) ?? 0) + 1);
    for (const [id, times] of told)
      if (times > 1) faults.push(`${g.title}: the check-in ${id} was told in the chat ${times} times`);
    const silent = mine.filter((t) => (t.took as { ok?: boolean } | undefined)?.ok && !told.has(t.wakeId!));
    for (const t of silent) faults.push(`${g.title}: the check-in ${t.wakeId} was never told in the chat`);
    say(`${g.title}: ${told.size} check-ins told in the chat`);
    // it carried on: each turn counts one further than the last one that finished in this chat
    const after = mine.filter((t) => t.at >= morning(NONE_LEFT.from) && t.at < latest(NONE_LEFT.until) + HOUR);
    if (![...down].includes(NONE_LEFT.until) && !after.some((t) => (t.took as { ok?: boolean } | undefined)?.ok)) {
      faults.push(`${g.title}: no check-in once a plan was open again`);
      for (const w of wakes) say(`  wake: ${JSON.stringify(w)}`);
      for (const t of mine) say(`  turn: ended ${new Date(t.at).toISOString()} wake ${t.wakeId}`);
      for (const e of m.rows("SELECT * FROM goals_activity WHERE goal_id = ? ORDER BY seq DESC LIMIT 25", g.id))
        say(`  activity: ${JSON.stringify(e).slice(0, 300)}`);
    }
    let was: Turn | undefined;
    for (const t of mine) {
      const last = was?.count ?? 0;
      const cut = turns.filter(
        (x) => x.goalId === g.id && x.what === "start" && x.at < t.at && !done.some((e) => e.turn === x.turn),
      ).length;
      if (t.count! < last || (t.count === last && !m.redone(was, t)) || t.count! > last + 1 + cut)
        faults.push(`${g.title}: came back at ${t.count} after ${last} on ${new Date(t.at).toISOString()}`);
      was = t;
    }
  }
  let was: Turn | undefined;
  for (const t of done.filter((x) => x.thread === chat)) {
    const last = was?.count ?? 0;
    // the same number twice is a turn that was killed before its answer was kept, and done again
    if (t.count !== last + 1 && !(t.count === last && m.redone(was, t)))
      faults.push(`Mira's chat: came back at ${t.count} after ${last}`);
    was = t;
  }
  // every Monday has its list, also one the server was away for: one start, and the turn of that start really ended. A right total is not enough
  const lists = turns.filter((t) => t.agent === end.tomo && !/piece-/.test(t.asked));
  const ended = lists.filter((t) => t.what === "end");
  const fires = listFires(m, "Monday list");
  const before = faults.length;
  let mondays = 0;
  for (let day = 1; day <= DAYS; day++) {
    const at = morning(day);
    if (new Date(at).getUTCDay() !== 1) continue;
    mondays++;
    const by = fires.filter((f) => f.due <= at && at <= f.due + f.missed * 7 * DAY);
    if (by.length !== 1) faults.push(`Tomo's list was started ${by.length} times for the Monday on day ${day}`);
    else if (!by[0]!.done || !ended.some((t) => t.turn === by[0]!.turn))
      faults.push(`Tomo's list was started for the Monday on day ${day} and its turn never ended: ${by[0]!.state}`);
  }
  ended.forEach((t, i) => {
    if (!fires.some((f) => f.turn === t.turn) && !m.redone(t, ended[i + 1] ?? t))
      faults.push(`Tomo's list was written once more on ${new Date(t.at).toISOString()}, for no Monday`);
    if (ended.slice(0, i).some((e) => e.turn === t.turn) && !m.redone(ended[i - 1], t))
      faults.push(`Tomo's list was written twice by one turn on ${new Date(t.at).toISOString()}`);
  });
  say(`Tomo's list was written ${ended.length} times for ${mondays} Mondays`);
  if (faults.length > before) {
    for (const f of fires) say(`  start: ${JSON.stringify(f)}`);
    for (const t of lists) say(`  list: ${t.what} ${t.turn} at ${new Date(t.at).toISOString()} in ${t.thread}`);
  }
  const other = done.filter((t) => t.at > morning(10) && t.at < morning(12) + 6 * HOUR && t.ref === first).length;
  if (other > 0) faults.push(`${other} turns ran on the plan that was full`);
  say(
    `${turns.filter((t) => t.what === "full").length} tries on a full plan, ${done.filter((t) => t.ref !== first).length} turns on the second plan`,
  );
}
