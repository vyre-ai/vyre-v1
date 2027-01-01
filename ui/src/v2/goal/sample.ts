// The prototype's sample data (prototypes/next-goal/goal.js), answering every query and action of the surface. The surface renders fully from this alone.
// `makeSample()` makes a fresh, stateful set (an action changes it, as the product would); `sample` is one for the harness.
import type { SampleSet } from "../provider/types.ts";
import type { Activity, ActivityRow, Board, BoardLine, GoalSnap, Note, Piece, WhoId } from "./queries.ts";

const names: Record<WhoId, string> = { mira: "Mira", sage: "Sage", otto: "Otto", rook: "Rook", jordan: "Jordan" };

const piece = (p: Omit<Piece, "owner" | "back"> & { owner?: WhoId; back?: WhoId }): Piece => ({ ...p, owner: p.owner ?? p.agent, back: p.back ?? p.agent });
const c = (text: string, how: string, met = false) => ({ text, how, met });

const PIECES: Piece[] = [
  piece({ id: "list", title: "Find and check 400 more dental clinics", agent: "sage", by: "mira", state: "running", status: "Running: checking 94 new emails, step 6 of 10",
    stand: "306 of 400 clinics are done and 94 emails are being checked",
    criteria: [c("400 clinics with a named owner", "A count of the table"), c("Each email verified by Findymail", "A test on every row"), c("Nobody from the Do not contact list", "A test on every row")] }),
  piece({ id: "v3", title: "Write version 3 of the email", agent: "mira", by: "jordan", state: "needs", status: "Needs you: 2 criteria open", short: "version 3",
    stand: "the draft is written and 4 of 6 criteria are met; the test emails and the offer line are open",
    criteria: [c("Subject line under 50 characters", "A test", true), c("No price in the email", "A read-back", true), c("Reads clearly to a stranger", "A fresh reader", true), c("Keeps what version A learned", "A fresh reader", true),
      c("Looks right in 5 test inboxes", "Open: the 5 test emails are with you"), c("You agree the offer line", "Open: waiting for your OK")] }),
  piece({ id: "follow", title: "Send the follow-ups to the 120 who opened version 2", agent: "mira", by: "jordan", state: "rests", short: "follow-ups", rest: "are waiting for this Mac, 59 to go", status: "Waiting for this Mac, 59 to go",
    stand: "61 of 120 went out before the Mac closed; none will go twice",
    criteria: [c("Each address emailed once", "A test"), c("Only 09:00 to 17:00, clinic time", "A test, at the moment of sending"), c("Nobody from the Do not contact list", "A test")] }),
  piece({ id: "replies", title: "Answer every reply within a working day", agent: "otto", by: "jordan", state: "rests", short: "replies", rest: "are scheduled for Monday 09:00, or sooner if Dana answers", status: "Scheduled for Monday 09:00, or sooner if Dana answers",
    stand: "4 replies answered today; the price question waits for you",
    criteria: [c("Every reply read within 4 hours", "A test on the ledger"), c("A price question goes to Jordan", "A test"), c("Nothing sent that Otto has not read", "A test")] }),
  piece({ id: "inboxes", title: "Set up the 8 sending inboxes", agent: "rook", by: "mira", state: "done", done: "Tuesday", status: "Checked against 6 criteria: all met",
    stand: "finished on Tuesday",
    criteria: [c("8 inboxes live", "A test: Premium Inboxes shows 8", true), c("Warm-up finished", "A read-back", true), c("40 a day set on each", "A test", true), c("A test email lands in the inbox, not in spam", "A test on 3 mail providers", true),
      c("Stop line at 3% bounces set", "A test", true), c("The login is in the Vault, not in a note", "A fresh reader", true)] }),
  piece({ id: "call", title: "Take the call with Coastline Dental on Tuesday", agent: "mira", back: "mira", owner: "jordan", by: "mira", state: "running", status: "Yours: Tuesday 10:00 with Ravi Shah",
    stand: "Mira wrote the one page brief; the call is Tuesday at 10:00",
    criteria: [c("A one page brief is read", "A read-back"), c("The booking link is sent after the call", "A test")] }),
];

const NOTES: Record<WhoId, Note[]> = {
  mira: [
    { text: "Tried subject A against B on 300 sends each. Expect A to keep winning until version 3 goes out. When it arrives, try it on the first 40 sends, not all 120." },
    { text: "Tried Friday 16:00 sends. Expect them to do worse than Tuesday mornings. When Dana answers, move her to Booked and send the booking link." },
    { text: "Waiting for the inboxes to finish warming up. When that arrives, raise the cap from 20 to 40 a day.", piece: "inboxes" },
  ],
  sage: [{ text: "Tried Apollo with the dental filter in 6 states. Expect 400 clinics by Monday. When the 94 emails are checked, hand the rows to Mira as one digest." }, { text: "Tried gyms as a second list. Expect 2% replies, so it stays parked." }],
  otto: [{ text: "Read version 3. Expect two notes to land: a shorter first line, and no price. When Jordan answers on Dana, watch for her reply." }, { text: "Tried drafting the price answer without a number. Expect Dana to ask again, so the draft names the plan." }],
  rook: [{ text: "Tried the 02:00 inbox check on all 8 inboxes. Expect bounces under 2%. When one passes 3%, stop that inbox and tell Mira." }, { text: "Tried reading the invoice routine twice a week. Expect no change before the 20th." }],
};

const line = (id: string, by: WhoId, at: string, text: string, ev: BoardLine["ev"], evId: string, evidence: string, clash?: string): BoardLine => ({ id, by, at, text, ev, evId, evidence, ...(clash ? { clash } : {}) });
const BOARD: Board = {
  facts: [
    line("f1", "sage", "Thursday 10:12", "Dental clinics reply at 9%, gyms at 2%.", "ledger", "l-reply-kind", "19 replies from 240 emails, split by kind of clinic, read from Instantly."),
    line("f2", "mira", "Tuesday 16:30", "Subject line A got 7.1% replies and B 3.2%.", "file", "subject-test", "The test sheet: 300 sends each, 7 days."),
    line("f3", "rook", "Today 02:00", "Bounces are 1.4% across the 8 inboxes. The stop line is 3%.", "ledger", "l-bounces", "Last night’s inbox check, read from Premium Inboxes."),
    line("f4", "sage", "Wednesday 11:05", "Tuesday 10:00 beats Friday 16:00 by 2 to 1.", "ledger", "l-send-times", "Replies by hour of sending, read from Instantly.", "f5"),
    line("f5", "rook", "Thursday 17:40", "Friday 16:00 sends replied at the same rate as Tuesday since the reminder change.", "ledger", "l-friday", "The last 3 days of sends, read from Instantly.", "f4"),
  ],
  decisions: [
    line("d1", "jordan", "Tuesday 09:10", "Every send uses subject line A.", "ledger", "l-subject", "Jordan’s answer to Mira, day 6."),
    line("d2", "jordan", "Thursday 15:00", "The list moves to dental clinics.", "ledger", "l-list", "Jordan’s answer to Sage, day 8."),
    line("d3", "mira", "Monday 09:20", "Sends go out in the morning, clinic time.", "file", "send-window", "The sending window on the plan."),
  ],
  questions: [
    line("q1", "otto", "Today 12:40", "Should the answer to Dana Kim name a price?", "ledger", "g-price", "Dana asked about 40 seats. Otto’s draft is with you."),
    line("q2", "sage", "Thursday 14:20", "May Sage export the 412 clinics that fit from Apollo?", "ledger", "l-export", "Export is held. Search is allowed."),
  ],
};

const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour, minute);
const row = (when: number, kind: string, by: WhoId, text: string, ref?: string): ActivityRow => ({ at: when, kind, by, text, ...(/\{(at|who):/.test(text) ? { tpl: text } : {}), ...(ref ? { ref } : {}) });
/** The history as the product stores it, newest first: turning points, moves of the number, quiet check-ins, a plan and what people decided. */
const HISTORY: ActivityRow[] = [
  row(at(17, 8, 40), "task", "svc_tasks", "Set up the 8 sending inboxes is done.", "inboxes"),
  row(at(17, 8, 1), "report", "agt_mira", "Coastline Dental booked for Tuesday. Version 2 is tired: replies fell to 2%. Version 3 is ready for your look."),
  row(at(17, 8), "checkin", "svc_goals", "Check-in: 3 of 10 calls booked."),
  row(at(16, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked. No progress for 5 check-ins."),
  row(at(15, 8, 20), "wake", "svc_goals", "{who:agt_mira} was asked to check in and did not. Asking once more."),
  row(at(15, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked. No progress for 4 check-ins."),
  row(at(14, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked. No progress for 3 check-ins."),
  row(at(13, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked. No progress for 2 check-ins."),
  row(at(12, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked. No progress for 1 check-in."),
  row(at(11, 15), "board", "usr_jordan", "{who:usr_jordan} wrote a decision: The list moves to dental clinics."),
  row(at(11, 8), "checkin", "svc_goals", "Check-in: 2 of 10 calls booked."),
  row(at(10, 14, 5), "extended", "agt_helper>usr_jordan", `{who:usr_jordan} moved the deadline to {at:${at(31, 17) + 31 * 86_400_000}}.`),
  row(at(10, 8), "checkin", "svc_goals", "Check-in: 0 of 10 calls booked. No progress for 1 check-in."),
];
const FIRST_DAYS: ActivityRow[] = [
  row(at(9, 8), "checkin", "svc_goals", "Check-in: 0 of 10 calls booked."),
  row(at(1, 9, 20), "plan", "agt_mira", "{who:agt_mira} planned Find and check 400 more dental clinics.", "list"),
  row(at(1, 9, 19), "plan", "agt_mira", "{who:agt_mira} planned Set up the 8 sending inboxes.", "inboxes"),
  row(at(1, 9), "started", "usr_jordan", `{who:usr_jordan} started the goal. Due {at:${at(24, 17)}}.`),
];
const PEOPLE = [{ id: "usr_jordan", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }, { id: "agt_sage", name: "Sage", kind: "agent" }, { id: "agt_rook", name: "Rook", kind: "agent" }, { id: "agt_helper", name: "Jordan’s Assistant", kind: "agent" }];

const up = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** A fresh sample set: actions change it, as the product would, and the reads answer from the new state. */
export function makeSample(): SampleSet {
  const pieces: Piece[] = structuredClone(PIECES);
  const notes = structuredClone(NOTES);
  const board = structuredClone(BOARD);
  const st = { budget: 600, started: false, added: 0, limits: ["At most 40 emails per inbox a day (8 inboxes)", "Never email anyone on the Do not contact list", "Stop sending if bounces pass 3%", "A reply that asks about price goes to Jordan"] };
  const nm = (k: WhoId): string => names[k] ?? k;

  const snap = (): GoalSnap => {
    const mine = pieces.filter((p) => p.owner === "jordan" && p.state !== "done" && p.id !== "call");
    const waiting = pieces.filter((p) => p.state === "rests" && p.owner !== "jordan").map((p) => `${nm(p.owner)}’s ${p.short} ${p.rest}.`);
    waiting.push("Rook is scheduled for 02:00, then checks the inboxes.");
    const needs = ["You: 3 decisions. Version 3 holds Mira."];
    mine.forEach((p) => needs.push(`You hold the ${p.short}. ${up(p.stand)}.`));
    return {
      id: "calls", title: "Demo calls with clinics", sentence: "Book 10 demo calls with clinic owners by 31 January", n: 10, got: 3, unit: "calls booked", day: 12, days: 62, endsOn: "31 January",
      pace: "At this pace, 10 by about 22 January.", started: "Started by Jordan on 1 December", lead: "mira", owner: "jordan", budget: st.budget, spent: 212, reportAt: "17:00",
      asOf: "As of Friday 12 December, 13:45", names,
      objectives: [
        { bold: "3 of 10 calls booked", rest: ", read from the calendar. About 22 January at this pace.", after: "Read from the calendar." },
        { bold: "7.9% of emails replied", rest: " (19 of 240), read from Instantly. The line is 5%." },
      ],
      funnel: [["Found", 1240, "leads"], ["Fit", 412, "leads"], ["Verified", 318, "leads"], ["Emailed", 240, "pipeline"], ["Replied", 19, "replies"], ["Interested", 6, "pipeline"], ["Booked", 3, "pipeline"]]
        .map(([label, n, tab]) => ({ label: label as string, n: n as number, tab: tab as string })),
      now: [
        { who: "sage", thread: "Find clinics", line: "Checking 94 new emails", step: [6, 10], state: "working" },
        { who: "otto", thread: "Email version 3", line: "Reading version 3 of the email", step: [2, 5], state: "working" },
        { who: "mira", thread: "Send version 3", line: "Waiting for your OK to send version 3", state: "needs", need: 1 },
        { who: "rook", thread: "Inbox check", line: "Scheduled for 02:00, inbox check", state: "resting" },
      ],
      waiting, needs,
      learned: [
        "Subject line A, “Fewer no-shows at {clinic}”, got 7.1% replies and B, “Quick question about scheduling”, 3.2%. All sends moved to A on day 6.",
        "Dental clinics reply at 9% and gyms at 2%. The list moved to dental clinics on day 8.",
        "Tuesday 10:00 beats Friday 16:00 by 2 to 1. Sends moved to mornings.",
      ],
      exact: [["When a reply is interested, send the booking link and add the lead to Leads", "Done by hand 3 times. An automation since 5 December: 6 runs, 0 failures."], ["Every night, remove bounced addresses from the list", "11 runs."]],
      report: { by: "mira", when: "Thursday 17:00", text: "2 more interested, 1 call booked with Coastline Dental for Tuesday. Version 2 is tired: replies fell to 2%. Version 3 is ready for your look." },
      spend: {
        total: 212,
        byTool: [["Instantly", 96], ["Findymail", 41], ["Apollo", 38], ["OpenAI key", 22], ["Resend", 9], ["Twilio", 6]],
        byDay: [["Monday 8 December", 58], ["Tuesday 9 December", 47], ["Wednesday 10 December", 71], ["Thursday 11 December", 36]],
        byThread: [["Find clinics", 118], ["Send version 3", 64], ["Inbox check", 30]],
      },
      team: [
        { id: "mira", name: "Mira", what: "Leads. Writes the emails and runs the sending.", lane: "decides and sends. She never reads outside text raw.", model: "Claude Opus", account: "Claude Max (Work)" },
        { id: "sage", name: "Sage", what: "Finds clinics and checks the emails.", lane: "reads what comes in from outside. Cannot send.", model: "Claude Sonnet", account: "Claude Max (Personal)" },
        { id: "otto", name: "Otto", what: "Reads every new email version and every reply before it goes out.", lane: "owns replies.", model: "Codex", account: "ChatGPT Plus" },
        { id: "rook", name: "Rook", what: "Checks the inboxes every night at 02:00.", lane: "watches the inboxes each night, on a cheaper model.", model: "Claude Sonnet", account: "Claude Max (Work)" },
      ],
      access: [
        { name: "Instantly", how: "API", what: "Sending. 14 tools, learned by Mira.", id: "instantly" }, { name: "Findymail", how: "API", what: "Checking emails. 3 tools, learned by Sage.", id: "findymail" },
        { name: "Apollo", how: "API", what: "Finding companies. 5 tools, search only; export is held.", id: "apollo" }, { name: "Premium Inboxes", how: "Browser", what: "The sending inboxes. 3 routines, learned by Rook.", id: "premium" },
        { name: "Google Calendar", how: "MCP", what: "The booking link. 6 tools.", id: "gcal" },
      ],
      limits: [...st.limits], allowed: ["Answer a reply that asks for a time"], held: ["The first send of each new email version", "Anything over the budget"],
      runs: [["Claude Max (Work)", "Used first"], ["Claude Max (Personal)", "Used when Work is full"]], runsLine: "Claude Max (Work), then Personal",
      runsNote: "Jordan’s accounts, because Jordan started it. Before the first real send, 5 emails went to Jordan.",
      automated: { now: 38, before: 31 },
      ladder: [
        { rung: "Done by an agent each time", example: "Reading each reply", why: "Otto reads every reply himself. It stays with an agent." },
        { rung: "A script", example: "Check 94 emails with Findymail", why: "One summary comes back instead of 94 separate steps." },
        { rung: "An automation", example: "Send the booking link to an interested reply", why: "Done by hand 3 times. An automation since 5 December, 6 runs." },
        { rung: "Built into the table", example: "The Do not contact list", why: "Checked at the moment of sending, not remembered." },
      ],
      draft: {
        sentence: { pre: "Book", mid: "demo calls with clinic owners by", n: "10", date: "31 January" },
        teamLine: "Mira leads, with Sage, Otto and Rook",
        team: [["mira", "Leads. Writes the emails and runs the sending."], ["sage", "Finds clinics and checks the emails."], ["otto", "Reads every new email version and every reply before it goes out."], ["rook", "Checks the inboxes every night at 02:00."]],
        accessLine: "5 apps, 4 to learn, about 22 min",
        access: [["Instantly", "Will learn it, about 6 min. Asks for: the Instantly key from the Vault."], ["Findymail", "Will learn it, about 3 min. Asks for: the Findymail key from the Vault."], ["Apollo", "Will learn it, about 4 min. Asks for: the Apollo key from the Vault. Search only."],
          ["Premium Inboxes", "Will learn it in its own Chrome, about 9 min. Asks for: the login from the Vault."], ["Google Calendar", "Knows it."]],
        budgetLine: `$${st.budget}`,
        estimate: { total: "about $520", parts: [["Inboxes", "$320"], ["Lead data", "$200"]], free: "On your Claude plan, no extra cost" },
        rehearsalLine: "Sends 5 emails to you first",
        rehearsal: "Before the first real send, 5 emails go to you. You see them, then decide.",
      },
    };
  };

  /** The states the first sample has none of, picked by the goal's id: a stuck one, a draft, a number that counts down. */
  const state = (id: string): GoalSnap => {
    const s = snap();
    s.mine = [{ id: "call", title: "Take the call with Coastline Dental on Tuesday", status: "Not started", due: at(9, 10) }];
    if (id === "stuck") return { ...s, id, stuck: { reason: "The calendar stopped answering, so booked calls cannot be counted.", options: "1. Sign in again 2. Count the calls by hand", task: "stuck-ask", who: "usr_jordan" } };
    if (id === "draft")
      return { ...s, id, drafted: true, got: 0, mine: [], now: [], needs: [], waiting: [], learned: [], exact: [], funnel: [], report: null, pace: "", objectives: [{ bold: "0 of 10 calls booked", rest: ", read from the calendar." }], pause: { may: true, live: false, paused: false, draft: true, by: "", at: 0, budget: false, raise: false },
        plan: [{ title: "Find 400 dental clinics with a named owner", who: "Sage", done: ["Each email is verified"] }, { title: "Write the first email", who: "Mira", done: ["Under 50 characters in the subject", "No price"] }, { title: "Take the booked calls", who: "You", done: [] }] };
    if (id === "countdown")
      return { ...s, id, title: "Unpaid invoices", sentence: "Collect the unpaid invoices of autumn", n: 0, got: 7, unit: "unpaid invoices", pace: "", objectives: [{ bold: "7 unpaid invoices left", rest: ", counted by hand.", after: "Counted by hand." }], funnel: [],
        count: { num: "7", of: "left", label: "unpaid invoices left", reached: false, total: 20, done: 13 } };
    return s;
  };
  const idOf = (i: unknown): string => (i as { id?: string } | undefined)?.id ?? "";

  return {
    "goal.snap": (i: unknown) => state(idOf(i)),
    "goal.crew": () => null,
    "goal.of_project": () => ({ name: "Website", none: "yes" }),
    "goal.pieces": (i: unknown) => (idOf(i) === "draft" ? [] : pieces),
    "goal.answer": () => ({ ok: true }),
    "goal.notes": () => notes,
    "goal.board": () => board,
    "goal.activity": (): Activity => ({
      rows: HISTORY, more: true, zone: "UTC", lead: "agt_mira", helpers: ["agt_sage", "agt_rook"], unit: "calls booked", target: 10, names: {},
      tasks: { inboxes: { title: "Set up the 8 sending inboxes", who: "agt_rook" }, list: { title: "Find and check 400 more dental clinics", who: "agt_sage" } },
    }),
    "goal.activity.earlier": () => ({ rows: FIRST_DAYS, more: false }),
    "session.me": () => ({ id: "usr_jordan", name: "Jordan" }),
    "session.principals": () => PEOPLE,
    "goal.assign": (i: unknown) => {
      const a = i as { piece: string; to: WhoId };
      const p = pieces.find((x) => x.id === a.piece);
      if (p) p.owner = a.to;
      return { ok: true };
    },
    "goal.crew.add": () => ({ ok: true }),
    "goal.say": (i: unknown) => {
      const a = i as { to: WhoId; about: string };
      const n = (notes[a.to] ?? []).find((x) => x.text === a.about);
      if (n) n.said = true;
      return { ok: true };
    },
    "goal.budget": (i: unknown) => {
      st.budget = (i as { value: number }).value;
      return { ok: true };
    },
    "goal.number": () => ({ ok: true }),
    "goal.board.add": (i: unknown) => {
      const a = i as { kind: "question" | "decision" | "fact"; text: string };
      const l: BoardLine = { id: `a-${a.kind}${st.added++}`, by: "jordan", at: "just now", text: a.text, ev: "", evId: "", evidence: "Written by you just now. No record is attached.", fresh: true };
      (a.kind === "question" ? board.questions : a.kind === "decision" ? board.decisions : board.facts).push(l);
      return { ok: true };
    },
    "goal.add": () => ({ ok: true }),
    "goal.pause": () => ({ ok: true }),
    "goal.resume": () => ({ ok: true }),
    "goal.go": () => {
      st.started = true;
      return { ok: true };
    },
    "goal.limit": (i: unknown) => {
      const a = i as { index: number; text: string };
      st.limits[a.index] = a.text;
      return { ok: true };
    },
  };
}

export const sample: SampleSet = makeSample();
