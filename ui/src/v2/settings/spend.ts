// Spend in Settings: this month against the limit, the limits, pause and resume for everyone, and a raise.
// The limits here are the whole company's. A person who may not manage spending gets one plain line and no control.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

interface Caps { run?: number; dayMicros?: number; monthMicros?: number; turnsPerDay?: number; timeMinutesPerRun?: number }
interface Spend { caps: Caps; todayMicros: number; monthMicros: number; paused: boolean }

type Kind = "month" | "day" | "run" | "turns" | "time";
interface Limit { kind: Kind; field: keyof Caps; money: boolean; line: string; pick: string; called: string }
const LIMITS: readonly Limit[] = [
  { kind: "month", field: "monthMicros", money: true, line: "Each month", pick: "A month", called: "monthly" },
  { kind: "day", field: "dayMicros", money: true, line: "Each day", pick: "A day", called: "daily" },
  { kind: "run", field: "run", money: true, line: "Each run", pick: "A run", called: "run" },
  { kind: "turns", field: "turnsPerDay", money: false, line: "Replies each day", pick: "Replies a day", called: "daily reply" },
  { kind: "time", field: "timeMinutesPerRun", money: false, line: "Minutes each run", pick: "Minutes a run", called: "run time" },
];

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();

/** Millionths of a dollar as written money, every digit the server holds: 1234567890 is "$1,234.56789". */
function dollars(micros: number): string {
  const whole = Math.floor(micros / 1_000_000).toLocaleString("en-US");
  const part = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return part ? `$${whole}.${part.padEnd(2, "0")}` : `$${whole}`;
}
const shown = (l: Limit, v: number): string => (l.money ? dollars(v) : String(v));

/** What was typed, as the server counts it (millionths for money), or null when it is not a number. */
function counted(l: Limit, raw: string): number | null {
  const s = l.money ? raw.trim().replace(/^\$/, "").replace(/,/g, "") : raw.trim();
  const m = (l.money ? /^(\d+)(?:\.(\d{1,6}))?$/ : /^(\d+)$/).exec(s);
  if (!m) return null;
  const n = l.money ? Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0")) : Number(m[1]);
  return Number.isSafeInteger(n) ? n : null;
}
const typed = (l: Limit, v: number | undefined): string => (v === undefined ? "" : shown(l, v).replace(/[$,]/g, ""));

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeSpend(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let got: Spend | null = null, read = false, barred = false;
  const f = {
    open: "" as "" | "edit" | "pause" | "resume" | "raise" | "sure",
    busy: false, note: "", why: "", amount: "", which: "month" as Kind, good: false,
    was: {} as Record<string, string>, now: {} as Record<string, string>,
  };

  const fetchSpend = async (): Promise<Spend | null> => {
    const s = await ask("settings.spend");
    return s && s.caps && typeof s.monthMicros === "number" ? (s as Spend) : null;
  };

  async function load(): Promise<void> {
    const [who, s] = await Promise.all([ask("settings.whoami"), fetchSpend()]);
    got = s;
    barred = !s && Array.isArray(who?.permissions) && !who.permissions.includes("ai.spend");
    read = true;
    redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why. */
  async function run(failed: string, done: string, go: () => Promise<void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; redraw();
    try { await go(); f.open = ""; f.note = done; } catch (e) { f.note = `${failed} ${why(e)}`.trim(); }
    f.busy = false;
    await load();
  }

  const set = (s: Spend): Limit[] => LIMITS.filter((l) => s.caps[l.field] !== undefined);
  const chosen = (): Limit => LIMITS.find((l) => l.kind === f.which)!;
  const choice = (words: string, name: string, id: string, on: boolean): string => pw(words, name, `data-id="${id}" aria-pressed="${on}"`, on ? "on" : "q");
  const yes = (words: string, name: string): string => L(`${btn(f.busy ? "Working" : words, name, "", "pri")} ${pw("Cancel", "sp-cancel", "", "q")}`);

  /** What a raise will do, said before it is done. */
  function promise(l: Limit, cap: number, n: number): string {
    if (f.good) return `The ${l.called} limit becomes ${shown(l, n)} and stays until someone changes it.`;
    const stays = `The limit stays ${shown(l, cap)}.`;
    if (l.kind === "month" || l.kind === "day") return `${dollars(n)} more can be spent ${l.kind === "month" ? "this month" : "today"}. ${stays}`;
    if (l.kind === "turns") return `${n} more replies can be given today. ${stays}`;
    return `For the rest of today each run can ${l.kind === "run" ? `spend ${dollars(n)}` : `take ${n} minutes`} more. ${stays}`;
  }

  function panel(s: Spend): string {
    if (f.open === "edit") {
      return LIMITS.map((l) => L(`${l.line}${l.money ? ", in dollars" : ""}: ${inp(`sp${l.kind}`, "No limit", f.now[l.kind] ?? "")}`)).join("") + yes("Save", "sp-save");
    }
    if (f.open === "pause") {
      return L("No person or agent can start new AI work until someone resumes it.") + L(`Why, if you want to say: ${inp("spwhy", "", f.why)}`) + yes("Yes, pause all AI", "sp-pause-yes");
    }
    if (f.open === "resume") return L("Every person and agent can start AI work again, within the limits.") + yes("Yes, resume AI", "sp-resume-yes");
    const l = chosen(), cap = s.caps[l.field];
    if (cap === undefined) return "";
    if (f.open === "sure") return L(promise(l, cap, counted(l, f.amount) ?? 0)) + yes("Yes, raise it", "sp-raise-yes");
    const which = set(s).map((x) => choice(x.pick, "sp-which", x.kind, x.kind === f.which)).join(", ");
    return L(`Raise: ${which}.`) +
      L(`${choice(l.kind === "month" ? "Only this month" : "Only today", "sp-mode", "once", !f.good)}, ${choice("For good", "sp-mode", "good", f.good)}.`) +
      L(`${f.good ? "The new limit" : "How much more"}${l.money ? ", in dollars" : ""}: ${inp("spamount", "", f.amount)}`) +
      yes("Next", "sp-raise-next");
  }

  /** The whole part. */
  function html(): string {
    if (!read) return L("Reading the spending.", "g");
    if (barred) return L("An owner or admin looks after spending.");
    const s = got;
    if (!s) return L("Spend could not be loaded.") + L(pw("Try again", "sp-retry"));
    const month = s.caps.monthMicros, day = s.caps.dayMicros;
    let h = L(month === undefined ? `Spent this month: ${dollars(s.monthMicros)}. No monthly limit.` : `Spent this month: ${dollars(s.monthMicros)} of ${dollars(month)}.`);
    h += L(`Spent today: ${dollars(s.todayMicros)}${day === undefined ? "" : ` of ${dollars(day)}`}.`);
    h += L(s.paused ? "All AI is paused." : "AI is on.");
    h += LIMITS.map((l) => { const v = s.caps[l.field]; return L(`${l.line}: ${v === undefined ? "no limit" : shown(l, v)}.`, "g"); }).join("");
    if (f.open) h += `<div class="vs-d">${panel(s)}</div>`;
    else {
      const raise = set(s).length ? ` ${pw("Raise a limit", "sp-raise", "", "q")}` : "";
      h += L(`${s.paused ? btn("Resume AI", "sp-resume", "", "pri") : btn("Pause all AI", "sp-pause")} ${pw("Change limits", "sp-edit", "", "q")}${raise}`);
    }
    if (f.note) h += L(E(f.note));
    return h;
  }

  /** The limits are sent whole, so what was not changed here is taken from the server as it is now. */
  function save(): void {
    const changed = LIMITS.filter((l) => f.now[l.kind] !== f.was[l.kind]).map((l) => ({ l, raw: (f.now[l.kind] ?? "").trim() }));
    const values = changed.map(({ l, raw }) => ({ field: l.field, empty: !raw, n: counted(l, raw) }));
    if (values.some((v) => !v.empty && v.n === null)) { f.note = "Write each limit as a number, or leave it empty."; return; }
    if (!values.length) { f.open = ""; return; }
    void run("Not saved.", "Limits saved.", async () => {
      const latest = await fetchSpend();
      if (!latest) throw new Error("The limits could not be read.");
      const caps: Caps = { ...latest.caps };
      for (const v of values) {
        if (v.empty) delete caps[v.field];
        else caps[v.field] = v.n!;
      }
      await act("settings.spend-caps", { scope: "space", caps });
    });
  }

  function next(): void {
    const l = chosen(), cap = got?.caps[l.field], n = counted(l, f.amount);
    if (cap === undefined) return;
    if (n === null || n <= 0) f.note = "Give a number above zero.";
    else if (f.good && n <= cap) f.note = `Give more than ${shown(l, cap)}, the limit now.`;
    else Object.assign(f, { open: "sure", note: "" });
  }

  function raise(): void {
    const amountMicros = counted(chosen(), f.amount);
    if (amountMicros === null) return;
    void run("Not raised.", "Raised.", async () => {
      if ((await act("settings.spend-raise", { scope: "space", limit: f.which, mode: f.good ? "permanent" : "once", amountMicros }))?.raised === false) throw new Error();
    });
  }

  /** A press on a thing of this part (data-a starts "sp-", given without it). */
  function press(name: string, id: string): void {
    if (f.busy) return;
    if (name === "retry") { read = false; void load(); }
    else if (name === "cancel") Object.assign(f, { open: "", note: "" });
    else if (name === "edit" && got) {
      const caps = got.caps;
      f.was = Object.fromEntries(LIMITS.map((l) => [l.kind, typed(l, caps[l.field])]));
      Object.assign(f, { open: "edit", note: "", now: { ...f.was } });
    }
    else if (name === "pause") Object.assign(f, { open: "pause", note: "", why: "" });
    else if (name === "resume") Object.assign(f, { open: "resume", note: "" });
    else if (name === "raise" && got) Object.assign(f, { open: "raise", note: "", amount: "", good: false, which: set(got)[0]?.kind ?? "month" });
    else if (name === "which") Object.assign(f, { which: LIMITS.find((l) => l.kind === id)?.kind ?? f.which, amount: "", note: "" });
    else if (name === "mode") Object.assign(f, { good: id === "good", note: "" });
    else if (name === "save") save();
    else if (name === "raise-next") next();
    else if (name === "raise-yes") raise();
    else if (name === "pause-yes") void run("Not paused.", "", async () => { const reason = f.why.trim(); await act("settings.spend-pause", reason ? { reason } : {}); });
    else if (name === "resume-yes") void run("Not resumed.", "", async () => { await act("settings.spend-resume", {}); });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => {
    if (key === "spwhy") f.why = value;
    else if (key === "spamount") f.amount = value;
    else f.now[key.slice(2)] = value;
  };

  return { load, html, press, input };
}
