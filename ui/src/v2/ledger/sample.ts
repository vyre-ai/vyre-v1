// The prototype's Northwind ledger, answering every query and action. Made-up tasks, calls, skill changes and checks.
import type { Change, ActRec, Actions, Check, Found, LedgerPage, Queries, Row, Step, TaskRow, TaskView, Verdict, Who } from "./queries.ts";
import type { SurfaceData as Data } from "../surface.ts";
import type { SampleSet } from "../provider/types.ts";

const GOAL = "Book 10 demo calls";
const NAMES: Record<string, string> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
const mkWho = (id: string, renamed: boolean): Who => (renamed && id === "mira" ? { id, name: "Ava", was: "Mira" } : { id, name: NAMES[id] ?? id });

type Call = [what: string, result: string, app: string, verdict: Verdict, time: string, act?: string];
const call = (c: Call): Row => ({ t: "call", what: c[0], result: c[1], app: c[2], verdict: c[3], time: c[4], act: c[5] });

/* ---------- the long task: Send version 2 to 120 clinics ---------- */
const V2_TITLE = "Send version 2 to 120 clinics";
const reads = (id: string, line: string, app: string, time: string, items: string[]): Row => ({ t: "reads", id, line, app, time, items });
function v2Steps(renamed: boolean): Step[] {
  const w = (id: string) => mkWho(id, renamed);
  return [
    { who: w("sage"), title: "Choose the clinics", rows: [reads("reads1", "Read 12 things: the Leads table and 11 emails", "Leads", "09:01", ["The Leads table, 318 verified addresses", "11 earlier replies, to leave those clinics out"]), call(["Picked dental clinics not emailed yet", "126 chosen", "Leads", "ok", "09:02", "pick"]), call(["Checked the 126 addresses", "6 risky, left out; 120 kept", "Findymail", "ok", "09:05", "check"])] },
    { who: w("mira"), title: "Get the email ready", rows: [reads("reads2", "Read 2 things: version 2 and Otto’s note on it", "Files", "09:14", ["Version 2 of the email, subject line A, 94 words", "Otto’s note: no changes asked"]), call(["Sent a test to Jordan", "Arrived in 2 minutes", "Instantly", "ok", "09:20", "test"])] },
    { who: w("mira"), title: "Load the campaign", rows: [call(["Made the campaign “Dental, version 2”", "Ready", "Instantly", "ok", "09:31", "camp"]), call(["Add 60 leads", "refused, 3 were already in the campaign", "Instantly", "fail", "09:33", "fail"]), call(["Removed the 3, sent again", "57 added", "Instantly", "ok", "09:34", "redo"]), { t: "change", item: "bounce", text: "Check for duplicates before adding leads.", held: "Agreed 14 times since." }, call(["Added the other 60 leads", "None were already in", "Instantly", "ok", "09:36", "add60"]), call(["Set the sending window", "Tuesday 10:00, 40 a day per inbox", "Instantly", "ok", "09:38", "window"])] },
    { who: w("mira"), title: "Send", rows: [call(["Started sending from 8 inboxes", "All 120 out by 10:40", "Instantly", "ok", "10:00", "send"]), call(["Checked bounces", "1.1%, under the 3% limit", "Instantly", "ok", "11:30", "bounce"]), call(["Marked the 120 as emailed", "120 rows", "Leads", "ok", "11:32", "mark"])] },
  ];
}
const OK = "Jordan started the goal. Allowed by the goal’s access to Instantly.";
const SEEN: Record<string, string> = {
  _: "Since then, Jordan looked at it on Tuesday 9 December.",
  fail: "Since then, Otto read it on Tuesday 9 December and Jordan on Wednesday 10 December.",
  add60: "Since then, Otto read it on Tuesday 9 December, Priya on Wednesday 10 December at 09:15, and Jordan this morning.",
  send: "Since then, Jordan looked at it every day, and Priya on Wednesday 10 December.",
};
type ActSeed = [intent: string, inputs: string, auth: string, results: string, ver: [ActRec["verification"]["kind"], string], cost: string, applied: string, gave: string];
const ACT: Record<string, ActSeed> = {
  pick: ["Choose who gets version 2", "Leads, pick rows: dental clinics, not emailed yet, address verified", "Jordan started the goal. Allowed by the goal’s access to Leads.", "126 chosen. Nothing changes in Leads, so there is nothing to undo.", ["checked", "Counted the rows again, 126"], "2,310 tokens on Claude Work, 6 s, $0.00", "none", "none"],
  check: ["Keep only addresses that will not bounce", "Findymail, check addresses: 126 addresses from Leads", "Jordan started the goal. Allowed by the goal’s access to Findymail.", "6 risky, left out. 120 kept. Nothing to undo.", ["checked", "Findymail returned a verdict for all 126"], "126 checks on the Findymail plan, 3 min, $0.63", "Skip addresses Findymail marks risky.", "none"],
  test: ["Make sure version 2 looks right before it goes to clinics", "Instantly, send a test email: version 2 to Jordan", "Jordan started the goal. Sending was approved by Jordan at 09:19.", "Sent. Cannot be undone, it went to Jordan only.", ["confirmed", "It arrived in Jordan’s inbox in 2 minutes"], "640 tokens on Claude Work, 2 s, $0.00", "none", "none"],
  camp: ["Get version 2 ready to send", "Instantly, create a campaign: “Dental, version 2”, 8 inboxes", OK, "Campaign made, empty. Can be undone: delete the campaign.", ["checked", "Opened the campaign, it is there and empty"], "980 tokens on Claude Work, 3 s, $0.00", "none", "none"],
  fail: ["Get version 2 to the first 60 clinics", "Instantly, add leads to a campaign: 60 leads from Leads, campaign Version 2", OK, "Refused: 3 were already in the campaign. Nothing was added.", ["contradicted", "Contradicted by the result"], "1,210 tokens on Claude Work, 2 s, $0.00", "Send 60 at a time.", "Check for duplicates before adding leads (now held)."],
  redo: ["Get version 2 to the first 60 clinics", "Instantly, add leads to a campaign: 57 leads from Leads, campaign Version 2", OK, "57 added. Can be undone: remove them from the campaign.", ["checked", "Read the campaign back, 57 there"], "1,420 tokens on Claude Work, 3 s, $0.00", "Send 60 at a time.", "none"],
  add60: ["Get version 2 to the first 60 clinics", "Instantly, add leads to a campaign: 60 leads from Leads, campaign Version 2", "Jordan started the goal. Allowed by the goal’s access to Instantly. Sending was approved by Jordan at 09:22.", "60 added. Can be undone: remove them from the campaign.", ["checked", "Read the campaign back, 60 there"], "1,840 tokens on Claude Work, 4 s, $0.00", "Send 60 at a time and check for duplicates before adding leads.", "none"],
  window: ["Send at the time that gets the most replies", "Instantly, set the sending window: Tuesday 10:00, 40 a day per inbox", "Jordan started the goal. The 40 a day is the goal’s own limit.", "Window set. Can be undone: set the old window back.", ["checked", "Read the campaign back, window as set"], "760 tokens on Claude Work, 2 s, $0.00", "Tuesday 10:00 gets twice the replies of Friday 16:00.", "none"],
  send: ["Get version 2 to 120 clinics", "Instantly, start a campaign: “Dental, version 2”, 120 leads, 8 inboxes", "Jordan started the goal. The first send of a new version is always held, and Jordan approved it at 09:58.", "120 out by 10:40. Cannot be undone once sent. It can be paused.", ["confirmed", "7 replies and a booked call came back by Thursday"], "2,050 tokens on Claude Work, 40 min, $0.00 (inboxes already paid for)", "Never send from an inbox that is still warming up.", "none"],
  bounce: ["Stop sending if bounces pass 3%", "Instantly, read bounce rate: campaign “Dental, version 2”", "Jordan started the goal. Standing rule: stop above 3%.", "1.1%, under the limit. Nothing to undo.", ["checked", "Compared against the 3% limit"], "520 tokens on Claude Work, 2 s, $0.00", "none", "none"],
  mark: ["Keep the next send from emailing them twice", "Leads, change rows: mark 120 as emailed", "Jordan started the goal. Allowed by the goal’s access to Leads.", "120 rows changed. Can be undone: clear the mark.", ["checked", "Counted the marked rows, 120"], "880 tokens on Claude Work, 3 s, $0.00", "none", "none"],
};
function acts(): Record<string, ActRec> {
  const out: Record<string, ActRec> = {};
  for (const [k, a] of Object.entries(ACT)) out[k] = { intent: a[0], inputs: a[1], authorization: a[2], results: a[3], verification: { kind: a[4][0], text: a[4][1] }, cost: a[5], applied: a[6] === "none" ? "" : a[6], gaveRise: a[7] === "none" ? null : { item: "bounce", text: a[7] }, seen: SEEN[k] ?? SEEN["_"]! };
  return out;
}

/* ---------- the ledger rows ---------- */
type T = [id: string, title: string, who: string, goal: string, w: number, f: number, u: number, when: string, day: string];
const TASKS: T[] = [
  ["t1", "Check 94 new emails", "sage", GOAL, 51, 1, 0, "13:20", "Today"], ["t2", "Read version 3 of the email", "otto", GOAL, 11, 0, 0, "12:55", "Today"],
  ["t3", "Write version 3 of the email", "mira", GOAL, 18, 0, 0, "12:30", "Today"], ["t4", "Send today’s 38 emails", "mira", GOAL, 44, 2, 1, "10:02", "Today"],
  ["t5", "Answer 4 new replies", "otto", GOAL, 22, 1, 1, "09:41", "Today"], ["t7", "Watch competitor prices", "rook", "Price watch", 17, 0, 0, "08:15", "Today"],
  ["t8", "Sort customer replies", "sage", "Customer replies", 13, 1, 0, "07:30", "Today"], ["t6", "Check the 8 inboxes", "rook", GOAL, 20, 1, 0, "02:00", "Today"],
  ["t9", "Run the December invoices", "mira", "Invoice run", 8, 0, 0, "00:30", "Today"], ["v2", V2_TITLE, "mira", GOAL, 13, 1, 0, "Tue 9 Dec", "Earlier this week"],
  ["t10", "Find 85 dental clinics", "sage", GOAL, 30, 1, 0, "Mon 8 Dec", "Earlier this week"], ["t11", "Set up the 8 sending inboxes", "rook", GOAL, 22, 0, 0, "Mon 1 Dec", "Earlier this week"],
];
const SMALL: Record<string, string[]> = {
  t1: ["Read the 94 new emails", "94 read", "Leads", "ok", "13:20", "Checked each one", "91 valid, 3 risky", "Findymail", "ok", "13:26", "Marked the 3 risky ones", "3 rows changed", "Leads", "ok", "13:27"],
  t2: ["Opened version 3", "88 words", "Files", "ok", "12:55", "Read it against the notes", "Shorter first line", "Files", "ok", "12:58", "Left two notes", "No price in the email", "Files", "ok", "13:01"],
  t3: ["Read replies to version 2", "2% replies", "Instantly", "ok", "12:30", "Wrote version 3", "New subject line", "Files", "ok", "12:41", "Asked for your OK", "Waiting", "Inbox", "ok", "12:44"],
  t4: ["Started sending", "38 out from 8 inboxes", "Instantly", "ok", "10:00", "Sent one to a risky address", "Bounced, taken back", "Instantly", "undone", "10:20", "Checked bounces", "1.4%, under the limit", "Instantly", "ok", "11:00"],
  t5: ["Read the 4 new replies", "4 read", "Instantly", "ok", "09:41", "Drafted an answer for Dana", "Waiting for your OK", "Replies", "ok", "09:48", "Sent a thank you to Ravi", "Taken back, he had asked for a call", "Instantly", "undone", "09:52"],
  t6: ["Opened the inbox page", "Signed out after 20 minutes", "Premium Inboxes", "fail", "02:00", "Signed in again, ran the check", "All 8 healthy", "Premium Inboxes", "ok", "02:03", "Wrote the bounce rate down", "1.4%", "Leads", "ok", "02:06"],
  t7: ["Opened 6 competitor pages", "All loaded", "Browser", "ok", "08:15", "Read the prices", "1 changed, Starter 9 to 12", "Browser", "ok", "08:19", "Wrote the change down", "Price watch updated", "Records", "ok", "08:20"],
  t8: ["Read 14 customer replies", "14 read", "Gmail", "ok", "07:30", "Tagged 3 as urgent", "Tagged", "Gmail", "ok", "07:34", "Added one to the tracker", "Refused, it was already there", "Records", "fail", "07:36"],
  t9: ["Read the 8 open invoices", "8 found", "Stripe", "ok", "00:30", "Made the 8 PDFs", "8 files", "Files", "ok", "00:34", "Marked them as sent", "8 rows", "Records", "ok", "00:36"],
  t10: ["Searched dental clinics in 6 states", "212 found", "Apollo", "ok", "09:00", "Kept those with an owner name", "85 kept", "Leads", "ok", "09:10", "Exported the 85", "Held for your OK, then approved", "Apollo", "fail", "09:14"],
  t11: ["Opened the order page", "Loaded", "Premium Inboxes", "ok", "10:05", "Ordered 8 inboxes", "8 ready in 2 days", "Premium Inboxes", "ok", "10:12", "Saved the login", "In the Vault", "Vault", "ok", "10:15"],
};
const SMALL_OUT: Record<string, string> = { t1: "94 checked, 3 marked risky.", t2: "Two notes left on version 3.", t3: "Version 3 is waiting for your OK.", t4: "38 sent. 1 taken back.", t5: "4 answers drafted. 1 taken back.", t6: "All 8 inboxes healthy.", t7: "1 price changed.", t8: "14 sorted, 3 urgent.", t9: "8 invoices sent.", t10: "85 clinics kept.", t11: "8 inboxes ready." };
const afterRename = (t: T) => t[8] === "Today" && t[7] >= "11:00";

function taskRows(renamed: boolean): TaskRow[] {
  return TASKS.map((t) => ({ id: t[0], title: t[1], who: mkWho(t[2], renamed), goal: t[3], tally: { worked: t[4], failed: t[5], undone: t[6] }, when: t[7], day: t[8], today: t[8] === "Today", after: afterRename(t) }));
}
function taskView(id: string, renamed: boolean): TaskView | null {
  const t = TASKS.find((x) => x[0] === id) ?? (id === "" ? TASKS.find((x) => x[0] === "v2") : undefined); if (!t) return null;
  const goal = t[3] === GOAL ? { id: "calls", name: GOAL } : null;
  const base = { id: t[0], title: t[1], who: mkWho(t[2], renamed), after: afterRename(t), goal };
  if (t[0] === "v2") {
    return { ...base, goal, when: "Tuesday 9 December", heading: "How it turned out, as of today", outcome: "7 replies, 1 call booked. Nothing sent back.", tally: { worked: 13, failed: 1, undone: 0 },
      past: { at: "08:58", lessons: [["Batches over 100 get refused. Send 60 at a time.", "Held 5 times"], ["Tuesday 10:00 gets twice the replies of Friday 16:00.", "Held 5 times"], ["Skip addresses Findymail marks risky.", "Held 6 times"]] },
      steps: v2Steps(renamed), acts: acts(), later: [["Wed", "5 replies."], ["Thu", "2 more replies, 1 call booked with Coastline Dental."]], last: "Nobody sent anything back." };
  }
  const flat = SMALL[t[0]] ?? [], rows: Row[] = [];
  for (let i = 0; i < flat.length; i += 5) rows.push(call([flat[i]!, flat[i + 1]!, flat[i + 2]!, flat[i + 3] as Verdict, flat[i + 4]!]));
  return { id: t[0], title: t[1], who: mkWho(t[2], renamed), after: afterRename(t), goal, when: t[7] + (t[8] === "Today" ? " today" : ""), heading: "How it turned out", outcome: SMALL_OUT[t[0]] ?? "Done.", tally: { worked: t[4], failed: t[5], undone: t[6] }, shown: rows.length, past: null, steps: [{ title: "", who: null, rows }], acts: {}, later: [], last: "" };
}

const seedChanges = (): Change[] => [
  { id: "c1", item: "bounce", itemName: "Check a list before a send", who: mkWho("sage", false), text: "Added a line: check for duplicates before adding leads.", when: "Fri 12 Dec", state: "held" },
  { id: "c2", item: "sending", itemName: "Send a campaign", who: mkWho("mira", false), text: "Added a line: batches over 100 get refused, send 60 at a time.", when: "Tue 9 Dec", state: "held" },
  { id: "c3", item: "pause", itemName: "Pause a campaign", who: mkWho("mira", false), text: "Added a line: pause a campaign before editing its email.", when: "Thu 11 Dec", state: "testing" },
  { id: "c4", item: "catch", itemName: "Check a list before a send", who: mkWho("sage", false), text: "Added a line: trust valid on catch-all domains.", when: "Thu 4 Dec", state: "retired" },
];

const CHK: Check[] = [
  { id: "sample", line: "Otto read 40 of this week’s 612 answers. 39 were right.", rows: [["How", "Picked at random from Monday to Friday, nobody chose them. Otto read each one against the page or file it came from."], ["The one that was not right", "The Team plan was quoted as 25. It is 29. Otto sent it back and the answer was corrected on Wednesday."], ["Skill change", "None. One miss is not a pattern."]] },
  { id: "reported", line: "Sam reported an answer from Mira on Thursday 11 December. It was wrong, and the skill was changed.", rows: [["What was said", "Mira told a lead the Team plan was 25 a month."], ["Reported by", "Sam Ortiz, Thursday 11 December at 15:12"], ["Why", "The price was wrong."], ["What Otto found", "The price quoted was the old one. Mira read a cached page."], ["Skill change", "Read the live pricing page, not a saved copy, when quoting a price. Noticed, not in use yet."]] },
  { id: "restore", line: "Last night’s copy was restored to a scratch space and checked: 231 files, 8 tables, every chat. All there.", rows: [["Files", "All 214 found, the same size and contents as the originals."], ["Tables", "All 8 found, with the same number of rows."], ["Chats", "Every chat opened, and its last message matched."], ["When", "At 03:10 this morning, 4 minutes. The scratch space was deleted afterwards."]] },
];

/* ---------- find ---------- */
type FE = [task: string, day: string, what: string, result: string, app: string, verdict: Verdict];
const KINDS: { name: string; words: string[]; entries: FE[]; take: string[] }[] = [
  { name: "add leads", words: ["add lead", "lead", "add"], entries: [["t4", "Thu 11 Dec", "Added 60 leads, checked for duplicates first", "60 added", "Instantly", "ok"], ["v2", "Tue 9 Dec", "Add 60 leads", "refused, 3 were already in the campaign", "Instantly", "fail"], ["t10", "Tue 2 Dec", "Add 150 leads", "refused, over 100 in one batch", "Instantly", "fail"]], take: ["Check for duplicates before adding leads. Held 4 times.", "Batches over 100 get refused. Send 60 at a time."] },
  { name: "send emails", words: ["send", "email"], entries: [["t4", "Fri 12 Dec", "Started sending, 38 emails", "38 out from 8 inboxes", "Instantly", "ok"], ["t5", "Thu 11 Dec", "Sent a thank you to a lead who asked for a call", "taken back", "Instantly", "undone"], ["v2", "Tue 9 Dec", "Started sending from 8 inboxes", "all 120 out by 10:40", "Instantly", "ok"]], take: ["Tuesday 10:00 gets twice the replies of Friday 16:00.", "Never send from an inbox that is still warming up."] },
  { name: "check emails", words: ["check", "verify", "findymail", "address"], entries: [["t1", "Fri 12 Dec", "Checked 94 addresses", "3 marked risky", "Findymail", "ok"], ["t10", "Mon 8 Dec", "Checked 85 addresses", "2 marked risky", "Findymail", "ok"], ["v2", "Tue 9 Dec", "Checked the 126 addresses", "6 risky, left out", "Findymail", "ok"]], take: ["Skip addresses Findymail marks risky. Held 6 times."] },
  { name: "search companies", words: ["search", "find", "apollo", "compan", "clinic"], entries: [["t10", "Mon 8 Dec", "Searched dental clinics in 6 states", "212 found", "Apollo", "ok"], ["t10", "Mon 8 Dec", "Exported the 85 clinics", "held for your OK", "Apollo", "fail"], ["t11", "Fri 28 Nov", "Searched dental clinics in 2 states", "60 found", "Apollo", "ok"]], take: ["Search by state and clinic type, 25 rows a page.", "Search first and ask later. An export waits for your OK."] },
];
const kindFor = (q: string) => { const s = q.trim().toLowerCase(); if (!s) return null; return KINDS.find((k) => k.name.includes(s) || s.includes(k.name)) ?? KINDS.find((k) => k.words.some((w) => s.includes(w))) ?? null; };

/** A provider whose state lives in this closure. Two providers never share state. */
export function createSampleData(): Data {
  const CHANGES = seedChanges();
  const reads_: { [K in keyof Queries]: (i: Queries[K]["in"]) => Queries[K]["out"] } = {
    "ledger.page": ({ start }): LedgerPage => ({ tasks: taskRows(!!start?.includes("renamed")), checks: CHK, changes: structuredClone(CHANGES) }),
    "ledger.task": ({ id, start }) => taskView(id, !!start?.includes("renamed")),
    "ledger.find": ({ q }): Found | null => { const k = kindFor(q); return k ? { name: k.name, take: k.take, entries: k.entries.map((e) => ({ task: e[0], day: e[1], what: e[2], result: e[3], app: e[4], verdict: e[5] })) } : null; },
  };
  const acts: { [K in keyof Actions]: (i: Actions[K]["in"]) => Actions[K]["out"] } = {
    "ledger.change": ({ id, do: what }) => {
      const c = CHANGES.find((x) => x.id === id); if (!c) return { ok: false };
      c.state = what === "restore" ? "held" : "retired"; return { ok: true };
    },
  };
  return {
    get: async (q, input) => { const f = (reads_ as Record<string, (i: unknown) => unknown>)[q]; if (!f) throw new Error("no query " + q); return structuredClone(f(input ?? {})); },
    act: async (a, input) => { const f = (acts as Record<string, (i: unknown) => unknown>)[a]; if (!f) throw new Error("no action " + a); return f(input); },
    watch: () => () => {},
    stream: (_n, _i, on) => { on.state("unavailable"); return { send() {}, close() {} }; },
  };
}

/** The sample set the app's sample mode reads: every name answers from one sample provider (state kept for the life of the page, as the goal surface does). */
const READS = ["ledger.page", "ledger.task", "ledger.find"];
const ACTS = ["ledger.change"];
export const sample: SampleSet = (() => {
  const d = createSampleData();
  return Object.fromEntries([...READS, ...ACTS].map((n) => [n, (input: unknown) => (ACTS.includes(n) ? d.act(n, input) : d.get(n, input))]));
})();
