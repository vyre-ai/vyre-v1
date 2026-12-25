// The prototype's story (Jordan's huddle on "Book 10 demo calls"), answering every query. The surface renders fully from this alone.
// `sampleData()` is a provider whose live call advances when `step()` is called, or every 4.6 s when `every` is given (the prototype's tick). It keeps each action in `log`.
import type { SurfaceData } from "../surface.ts";
import type { SampleSet } from "../provider/types.ts";

/** This surface opens no stream: the live call arrives through `watch`. */
const unavailable: SurfaceData["stream"] = (_name, _input, on) => { on.state("unavailable"); return { send: () => undefined, close: () => undefined }; };
import type { After, Call, FoundCall, Keep, Line, Member, PhoneState, Plan, Queries, Ring, Transcript, TrLine, Voices } from "./queries.ts";

const AG: Record<string, [string, string]> = { mira: ["Mira", "Builder"], sage: ["Sage", "Research"], otto: ["Otto", "Reviewer"], rook: ["Rook", "Operations"] };
const PPL: Record<string, [string, string]> = { jordan: ["Jordan", "You"], priya: ["Priya", "Priya Nair"], sam: ["Sam", "Sam Ortiz"], dana: ["Dana", "Dana Kim, guest"] };
export const member = (k: string): Member => (AG[k] ? { id: k, name: AG[k]![0], role: AG[k]![1], agent: true } : { id: k, name: (PPL[k] ?? [k, ""])[0], role: (PPL[k] ?? ["", ""])[1], agent: false });
const NAME = (k: string): string => member(k).name;

const PROJECT = "Book 10 demo calls";
const PRE: [string, string][] = [["jordan", "Where are we with version 3?"], ["otto", "I read it twice. It is shorter than version 2 and ready."]];
type L = [string, string, string | null, string?];
const LINES: L[] = [
  ["mira", "Version 2 is tired. I would send version 3 to the dental clinics only.", null],
  ["sage", "Dental clinics reply at 9%. Gyms reply at 2%.", null],
  ["jordan", "Drop the gyms. And keep the date, 31 January.", "Gyms are dropped."],
  ["mira", "Ten is still within reach. The goal stays at 10 calls and the date stays.", "Goal stays at 10 calls, 31 January."],
  ["jordan", "Otto, take the price questions so I do not have to.", null],
  ["otto", "Understood. I will answer them up to 20 seats.", "Otto answers price questions up to 20 seats."],
];
const ZLINES: L[] = [
  ["dana", "We lose about five visits a week to no-shows.", "Tidewater Clinic loses about 5 visits a week."],
  ["jordan", "How many seats would you need?", null],
  ["dana", "Forty, across two sites. What would that cost?", "40 seats, two sites. Price asked."],
];
const POINT: L[] = [
  ["mira", "Version 3 is ready. One reply needs a look first.", null, ""],
  ["otto", "Look here. Dana at Tidewater asked the price for 40 seats.", null, "price"],
  ["mira", "And here. Coastline Dental booked Tuesday.", null, "booked"],
  ["jordan", "Send Dana the answer.", "Dana gets the answer on 40 seats.", ""],
];
const PHL: L[] = [
  ["dana", "I saw the contract. I only want to change the notice period.", null],
  ["jordan", "Sixty days to thirty is fine. I will send the new version by Monday.", "Promise|Jordan sends the new contract by Monday."],
  ["dana", "Good. And what would forty seats cost us?", null],
  ["jordan", "That is $2,360 a month on the Business plan.", "Price|40 seats, $2,360 a month."],
  ["dana", "Can we talk again Tuesday morning?", null],
  ["jordan", "Tuesday at 10:00 works.", "Date|Call again, Tuesday 10:00."],
];
const PAGE = { title: "Outreach, Replies", rows: [{ id: "price", a: "Tidewater Clinic", b: "Dana Kim asked the price for 40 seats" }, { id: "booked", a: "Coastline Dental", b: "Booked for Tuesday" }, { id: "", a: "Harbor Family Dental", b: "Interested, waiting for the booking link" }] };
const BRING: Member[] = [member("rook"), member("priya"), member("sam")];
const keep = (s: string): Keep => { const [a, b] = s.split("|"); return b === undefined ? { text: a! } : { label: a!, text: b }; };

export interface CallKind { mode: "huddle" | "zoom" | "phone"; point?: boolean }

/** The call at line `i` (-1 is before anyone has spoken). */
export function callAt(kind: CallKind, i: number, extra: string[] = [], muted = false): Call {
  const lines = kind.mode === "phone" ? PHL : kind.mode === "zoom" ? ZLINES : kind.point ? POINT : LINES;
  const at = Math.max(i, 0);
  const seq: [string, string][] = kind.mode === "huddle" && !kind.point ? PRE.slice() : [];
  for (let j = 0; j <= at; j++) seq.push([lines[j]![0], lines[j]![1]]);
  const caps: Line[] = seq.slice(-3).map(([who, text]) => ({ who, text }));
  const keeps: Keep[] = [];
  for (let j = 0; j <= i; j++) { const k = lines[j]![2]; if (k && !keeps.some((x) => x.text === keep(k).text)) keeps.push(keep(k)); }
  const cast = kind.mode === "phone" ? ["dana", "jordan", "mira"] : kind.mode === "zoom" ? ["dana", "jordan", "mira", "otto"] : ["jordan", "mira", "sage", "otto"].concat(extra);
  const region = kind.point ? (lines[at]![3] || null) : null;
  return {
    id: "calls", mode: kind.mode,
    project: kind.mode === "phone" ? "Dana Kim, Tidewater Clinic" : PROJECT,
    sub: kind.mode === "phone" ? "Call, 3 min" : kind.mode === "zoom" ? "Huddle, 6 min" : "Huddle, 4 min",
    ...(kind.mode === "zoom" ? { zoomWith: "Tidewater Clinic" } : {}),
    cast: cast.map(member), speaking: lines[at]![0], captions: caps, keeps, muted,
    bringable: BRING.filter((b) => !extra.includes(b.id)),
    ...(kind.mode === "phone" ? { recorded: true } : {}),
    ...(kind.point ? { page: PAGE, pointing: region } : {}),
  };
}

const CHANGES: After["changes"] = [
  { id: "goal", text: "Goal stays at 10 calls, 31 January.", to: { label: "The goal", kind: "goal", id: "calls" }, owner: "mira", ownerName: "Mira", task: { label: "Hold the goal at 10 calls", id: "t-goal" }, undone: false },
  { id: "limits", text: "Gyms are dropped.", to: { label: "The limits", kind: "goal", id: "calls" }, owner: "sage", ownerName: "Sage", task: { label: "Take gyms off the list", id: "t-gyms" }, undone: false },
  { id: "agent", text: "Otto answers price questions up to 20 seats.", to: { label: "Otto’s instructions", kind: "agent", id: "otto" }, owner: "otto", ownerName: "Otto", task: { label: "Answer price questions up to 20 seats", id: "t-otto" }, undone: false },
];
const AFTER: After = { title: "Huddle, 9 min", sub: `${PROJECT}, with Mira, Sage and Otto. Each change is a task with an owner.`, changes: CHANGES, by: "Mira updated the plan. Next report at 17:00.", by_who: "mira", length: "9:04",
  transcript: PRE.concat(LINES.map((l) => [l[0], l[1]] as [string, string])).map(([who, text]) => ({ who, text })) };
const AFTER_PHONE: After = { title: "Call with Dana, 3 min.", sub: "Dana Kim, Tidewater Clinic. It is in your Calls.", phone: true, length: "3:02", by: "Mira kept these. The call and its transcript are in Calls.", by_who: "mira", transcript: [],
  changes: PHL.filter((l) => l[2]).map((l, n) => { const k = keep(l[2]!); return { id: "ph" + n, text: k.text, to: { label: k.label ?? "", kind: "task", id: "ph-" + (k.label ?? "").toLowerCase() }, owner: "mira", ownerName: "Mira", task: { label: "Mira made it a task", id: "ph-" + (k.label ?? "").toLowerCase() }, undone: false }; }) };

const VOICES: Voices = { agents: [["mira", "Warm, low"], ["otto", "Dry, even"], ["sage", "Bright, quick"], ["rook", "Soft, slow"]].map(([k, v]) => ({ id: k!, name: NAME(k!), role: AG[k!]![1], voice: v! })), options: ["Warm, low", "Dry, even", "Bright, quick", "Soft, slow", "Calm, clear"] };
const RING: Ring = { title: "Weekly review starts now.", line: "Mira, Otto and Priya are in.", who: ["mira", "otto", "priya"].map(member), agenda: ["Send version 3 to 120 dental clinics", "Dana Kim asked the price for 40 seats", "Dental clinics reply at 9%, gyms at 2%"] };
const PLAN: Plan = { day: "Thursdays", time: "10:00", len: "20 minutes", cal: "on your calendar",
  options: { day: ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays"], time: ["09:00", "10:00", "11:00", "14:00", "16:00"], len: ["10 minutes", "20 minutes", "30 minutes"], cal: ["on your calendar", "not on your calendar"] },
  chair: member("mira"), members: ["otto", "sage", "priya"].map(member), empty: false, skipped: false, kept: false,
  agenda: [
    { who: "mira", whoName: "Mira", agent: true, text: "Send version 3 to 120 dental clinics", opens: "Version 3 of the email", target: { kind: "decision", id: "g-v3" } },
    { who: "otto", whoName: "Otto", agent: true, text: "Dana Kim asked the price for 40 seats", opens: "Dana’s message and the drafted reply", target: { kind: "decision", id: "g-price" } },
    { who: "sage", whoName: "Sage", agent: true, text: "Dental clinics reply at 9%, gyms at 2%", opens: "The reply numbers", target: { kind: "app", id: "outreach", start: ["replies"] } },
  ] };

const TR0: [number, string, string, string][] = [
  [1, "jordan", "0:04", "Where are we with version 3?"], [2, "otto", "0:09", "I read it twice. It is shorter than version 2 and ready."],
  [3, "mira", "0:21", "Version 2 is tired. Replies fell to 2%. I would send version 3 to the dental clinics only."], [4, "sage", "0:38", "Dental clinics reply at 9%. Gyms reply at 2%."],
  [5, "jordan", "0:52", "Drop the gyms. And keep the date, 31 January."], [6, "mira", "1:10", "Ten is still within reach. The goal stays at 10 calls and the date stays."],
  [7, "sage", "1:31", "I will take the gyms off the list by Monday."], [8, "jordan", "2:05", "What about Dana at Tide Water?"],
  [9, "otto", "2:14", "Dana Kim at Tide Water asked the price for 40 seats. I drafted an answer."], [10, "jordan", "2:40", "Otto, take the price questions so I do not have to."],
  [11, "otto", "2:52", "Understood. I will answer them up to 20 seats."], [12, "mira", "7:30", "I will send you the report at 17:00 today."], [13, "jordan", "8:50", "Good. Thanks, all."],
];
const trans = (lines: TrLine[], unsure: string[], kept: Transcript["kept"]): Transcript => ({
  head: "Huddle, Friday 12 December, 13:21", sub: "9 min, with Mira, Sage and Otto.", lines, unsure, kept,
  decided: ([["Gyms are dropped.", "sage", 5], ["The goal stays at 10 calls, 31 January.", "mira", 6], ["Otto answers price questions up to 20 seats.", "otto", 11]] as const).map(([text, who, line]) => ({ text, who, whoName: NAME(who), line })),
  checked: { name: "Dana Kim", person: { label: "Dana Kim, Tidewater Clinic", id: "dana" }, number: { said: "9%", table: "9.1%", id: "replies-by-segment" }, promises: [{ label: "Take gyms off the list, by Monday", who: "Sage", id: "task-gym-list" }, { label: "Send the report, 17:00 today", who: "Mira", id: "task-report" }] },
});

const CALLS: [string, string, string, string[], [string, string][], string][] = [
  ["vm", "Today 09:12", "Voicemail, 19 s", ["Dana Kim asked to move Tuesday to Wednesday."], [["Can we move Tuesday to Wednesday?", "0:11"]], "Missed call from Dana Kim, Tidewater Clinic"],
  ["thu11", "Thu 11 Dec 15:05", "4 min", ["Dana Kim sent the contract back with one change."], [["The contract is fine except the notice period.", "1:20"]], "Phone call with Dana Kim, Tidewater Clinic"],
  ["today", "Today 13:21", "9 min", ["Gyms are dropped.", "The goal stays at 10 calls.", "Otto takes price questions."], [["Drop the gyms.", "0:52"], ["The goal stays at 10 calls and the date stays.", "1:10"], ["I will answer them up to 20 seats.", "2:52"]], ""],
  ["wed10", "Wed 10 Dec 10:00", "18 min", ["Version 2 went to 60 clinics.", "Sending is capped at 40 emails per inbox a day."], [["Send version 2 to sixty clinics.", "1:12"], ["No more than forty a day per inbox.", "3:40"]], ""],
  ["tue9", "Tue 9 Dec 16:00", "22 min", ["Dana Kim asked about 40 seats."], [["Forty seats across two sites.", "4:05"], ["What would that cost?", "4:20"]], "Zoom with Tidewater Clinic"],
  ["mon8", "Mon 8 Dec 09:30", "6 min", ["Dental clinics became the main list."], [["Dental replies at nine percent, gyms at two.", "2:10"], ["Move the list to dental clinics.", "3:02"]], ""],
  ["fri5", "Fri 5 Dec 15:00", "11 min", ["The follow-up reply became an automation."], [["When a reply is interested, send the booking link.", "2:30"]], ""],
  ["wed3", "Wed 3 Dec 10:00", "8 min", ["The subject line test started: A against B."], [["A is Fewer no-shows. B is Quick question about scheduling.", "1:45"]], ""],
  ["mon1", "Mon 1 Dec 09:00", "14 min", ["Goal set: 10 calls by 31 January.", "Budget set at $600."], [["Ten calls by the end of January.", "0:40"], ["Six hundred dollars is the cap.", "2:15"]], ""],
];
const STOP = new Set("the a an call calls where we our of about when that was in with and to it i is were did what which for on at my this".split(" "));
const stem = (w: string): string => { let x = w.toLowerCase().replace(/[^a-z0-9%$]/g, ""); x = x.replace(/(ing|ed|es|s)$/, ""); return x.replace(/([b-df-hj-np-tv-z])\1$/, "$1"); };
const toks = (t: string): string[] => t.split(/\s+/).filter((w) => !STOP.has(w.toLowerCase().replace(/[^a-z0-9%$]/g, ""))).map(stem).filter(Boolean);
export function findCalls(q: string): FoundCall[] {
  const qt = toks(q);
  const mk = (c: (typeof CALLS)[number], why: string): FoundCall => ({ id: c[0], when: c[1], len: c[2], decided: c[3], title: c[5], why });
  if (!qt.length) return CALLS.map((c) => mk(c, ""));
  const out: { f: FoundCall; score: number }[] = [];
  for (const c of CALLS) {
    let best: { t: string; at?: string; kind: "d" | "s"; n: number } | null = null, score = 0;
    const cands: { t: string; at?: string; kind: "d" | "s" }[] = [...c[3].map((t) => ({ t, kind: "d" as const })), ...c[4].map(([t, at]) => ({ t, at, kind: "s" as const }))];
    for (const x of cands) { const ws = new Set(toks(x.t)); const n = qt.filter((w) => ws.has(w)).length; score += n; if (n && (!best || n > best.n)) best = { ...x, n }; }
    if (!best) continue;
    out.push({ f: mk(c, best.kind === "d" ? `Matched what was decided: “${best.t}”` : `Matched “${best.t}”, said at ${best.at}`), score: score + (best.n > 1 ? 1 : 0) });
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.f);
}

const PHONES: Record<string, PhoneState> = {
  incoming: { agent: { id: "mira", name: "Mira" }, mode: "incoming", who: "Dana Kim", org: "Tidewater Clinic", line: "Her contract came back this morning with one change.", notes: [], hint: "Mira tells her she is an assistant before she takes a message." },
  outgoing: { mode: "outgoing", who: "Dana Kim", org: "Tidewater Clinic", line: "+1 415 555 0142, mobile", notes: ["Her contract came back this morning. The one change is the exit: 30 days instead of 90.", "She asked the price for 40 seats. Otto drafted the answer; it has not been sent."] },
  voicemail: { agent: { id: "mira", name: "Mira" }, mode: "voicemail", who: "Dana Kim", org: "Tidewater Clinic", line: "09:12, 19 seconds", notes: [], summary: "Dana says the contract is fine and asks to move Tuesday to Wednesday.", said: "Hi Jordan, it is Dana at Tidewater. The contract is fine. Can we move Tuesday to Wednesday? Call me when you can.", length: "0:19" },
};

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export interface SampleHuddle extends SurfaceData {
  log: { a: string; input: unknown }[];
  /** advance the live call by one line, as the prototype's 4.6 s tick did */
  step(): void;
  /** the call shown now */
  call(): Call;
  /** choose the kind of live call before it is read: a Zoom, a phone call, a huddle that points */
  kind(k: CallKind, still?: boolean): void;
}

export function sampleData(o: { every?: (fn: () => void, ms: number) => () => void } = {}): SampleHuddle {
  const log: { a: string; input: unknown }[] = [];
  let kind: CallKind = { mode: "huddle" }, i = -1, extra: string[] = [], muted = false, plan = clone(PLAN), voices = clone(VOICES), after = clone(AFTER), afterPhone = clone(AFTER_PHONE);
  let tr = trans(TR0.map(([n, who, at, text]) => ({ n, who, whoName: NAME(who), at, text })), ["Tide Water"], null);
  const watchers = new Set<(v: unknown) => void>();
  let recorded = true;
  const call = (): Call => { const c = callAt(kind, i, extra, muted); return kind.mode === "phone" ? { ...c, recorded } : c; };
  const push = (): void => { const c = call(); watchers.forEach((w) => w(c)); };
  const len = (): number => (kind.mode === "phone" ? PHL : kind.mode === "zoom" ? ZLINES : kind.point ? POINT : LINES).length;
  const step = (): void => { i = (i + 1) % len(); push(); };
  const get = async (q: string, input?: unknown): Promise<unknown> => {
    const x = (input ?? {}) as Record<string, string>;
    switch (q) {
      case "huddle.call": return call();
      case "huddle.lines": return [];
      case "huddle.after": return x["id"] === "phone" ? clone(afterPhone) : clone(after);
      case "voices.list": return clone(voices);
      case "ring.get": return clone(RING);
      case "plan.get": return clone(plan);
      case "transcript.get": return clone(tr);
      case "calls.find": return findCalls(x["q"] ?? "");
      case "phone.get": return clone(PHONES[x["id"] ?? "incoming"] ?? PHONES["incoming"]);
      default: throw new Error("no such query: " + q);
    }
  };
  const act = async (a: string, input?: unknown): Promise<unknown> => {
    log.push({ a, input });
    const x = (input ?? {}) as Record<string, string | boolean>;
    switch (a) {
      case "phone.answer": kind = { mode: "phone" }; i = -1; extra = []; push(); break;
      case "phone.record": recorded = x["value"] === true; push(); break;
      case "huddle.mute": muted = x["value"] === true; push(); break;
      case "huddle.bring": if (typeof x["who"] === "string" && x["who"] !== "zoom" && !extra.includes(x["who"]) && extra.length < 3) extra.push(x["who"]); if (x["who"] === "zoom") { kind = { mode: "zoom" }; i = 0; } push(); break;
      case "huddle.undo": { const c = after.changes.find((y) => y.id === x["change"]); if (c) c.undone = x["on"] === true; break; }
      case "voice.set": { const v = voices.agents.find((y) => y.id === x["agent"]); if (v) v.voice = String(x["voice"]); break; }
      case "plan.set": { for (const k of ["day", "time", "len", "cal"] as const) if (typeof x[k] === "string") plan[k] = x[k] as string; return clone(plan); }
      case "plan.answer": if (x["what"] === "skip") plan.skipped = true; else plan.kept = true; break;
      case "agenda.add": plan.agenda.push({ who: "jordan", whoName: "Jordan", agent: false, text: String(x["text"]), opens: "" }); plan.empty = false; return clone(plan);
      case "transcript.fix": {
        const from = String(x["from"]), to = String(x["to"]);
        tr = { ...tr, lines: tr.lines.map((l) => ({ ...l, text: l.text.split(from).join(to) })), unsure: tr.unsure.filter((u) => u !== from), kept: { from, to } };
        break;
      }
      default: break;
    }
    return { ok: true } as Queries["huddle.mute"]["out"];
  };
  const watch = (q: string, _input: unknown, on: (v: unknown) => void): (() => void) => {
    if (q !== "huddle.call") return () => undefined;
    watchers.add(on); on(call());
    const stop = o.every ? o.every(step, 4600) : () => undefined;
    return () => { watchers.delete(on); stop(); };
  };
  return {
    stream: unavailable, get: get as SurfaceData["get"], act: act as SurfaceData["act"], watch: watch as SurfaceData["watch"], log, step, call,
    kind: (k, still) => { kind = k; extra = []; muted = false; i = still ? (k.mode === "zoom" ? 0 : k.mode === "phone" ? 3 : k.point ? 1 : 3) : -1; },
  };
}

/** The registry's sample set: every query and action of queries.ts, answered from one sample provider. */
const shared = sampleData();
const GETS = ["huddle.call", "huddle.lines", "huddle.after", "voices.list", "ring.get", "plan.get", "transcript.get", "calls.find", "phone.get"];
const ACTS = ["huddle.voice", "huddle.join", "huddle.signal", "huddle.ice", "huddle.mute", "huddle.bring", "huddle.leave", "huddle.undo", "voice.set", "ring.answer", "plan.set", "plan.answer", "agenda.add", "transcript.fix", "phone.answer", "phone.later", "phone.mira", "phone.dial", "phone.cancel", "phone.callback", "phone.text", "phone.record"];
export const sample: SampleSet = {
  ...Object.fromEntries(GETS.map((n) => [n, (i: unknown) => shared.get(n, i)])),
  ...Object.fromEntries(ACTS.map((n) => [n, (i: unknown) => shared.act(n, i)])),
};
