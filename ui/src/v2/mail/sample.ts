// The prototype's sample data (Jordan Lee's Friday at Northwind), answering every query. The surface renders fully from this alone.
// 38 arrived = 21 Mira answered + 13 filed + 4 need Jordan. 14 texts = 9 answered + 3 filed + 2 need Jordan.
import type { SurfaceData } from "../surface.ts";
import type { SampleSet } from "../provider/types.ts";

/** This surface opens no stream: the live call arrives through `watch`. */
const unavailable: SurfaceData["stream"] = (_name, _input, on) => { on.state("unavailable"); return { send: () => undefined, close: () => undefined }; };
import type {
  Answered, Arranged, DayAsk, DayEvent, DayOverview, Draft, Filed, Found, MailOverview, Msg, Need, Person, Queries, RuleChoice, Rules, SendResult, TextsOverview,
} from "./queries.ts";

export const ME = "Jordan Lee";
const slug = (n: string): string => n.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

const NEEDS: Need[] = [
  { id: "n1", who: "Dana Kim", org: "Tidewater Clinic", subj: "Contract for 40 seats", wait: "5 h", project: "calls",
    sum: "Dana sent the 40 seat contract back with one change: a 30 day exit instead of 90.", why: "A contract, and a clause I was not sure of",
    thread: [
      { from: ME, me: true, t: "Mon 8 Dec", txt: "Dana, here is the agreement for 40 seats on the Business plan. Say the word and we start on 1 January." },
      { from: "Dana Kim", t: "Today 08:40", txt: "Thank you. We agree with everything except section 6. We need to be able to leave with 30 days notice, not 90. Can you confirm?" } ],
    draft: "Hi Dana,\nThirty days works for us. I will send the updated agreement today for your signature, and the start date stays 1 January.\nJordan" },
  { id: "n2", who: "Elena Lindqvist", org: "Cedar Park Dental", subj: "Charged twice in December", wait: "3 h",
    sum: "Elena was charged $348 twice on 1 December and asks for one back before Monday.", why: "A refund over $200",
    thread: [
      { from: "Elena Lindqvist", t: "Today 10:30", txt: "Hello, my card was charged $348 twice on 1 December for the Team plan, 12 seats. Please refund one of them." },
      { from: "Elena Lindqvist", t: "Today 12:10", txt: "Any news? We close our books on Monday." } ],
    draft: "Hi Elena,\nI am sorry about the double charge. I found both payments of $348 and I will refund the second one today. It reaches your card in 3 to 5 working days.\nJordan" },
  { id: "n3", who: "Maya Ortega", org: "Lantern Hill Dental", subj: "Can we talk before we decide?", wait: "2 h", project: "calls",
    sum: "Maya wants to talk with you, not a rep, about 12 seats before she decides.", why: "She asked for you by name",
    thread: [
      { from: "Maya Ortega", t: "Thu 11:05", txt: "Sounds useful. What does it cost for 12 seats?" },
      { from: "Mira", agent: true, t: "Thu 11:20", txt: "Hi Maya, 12 seats on the Team plan is $348 a month. Every plan has a 14 day trial with no card." },
      { from: "Maya Ortega", t: "Today 11:40", txt: "Thanks. Before we decide I would like to talk to Jordan himself. Does Monday work?" } ],
    draft: "Hi Maya,\nI would be glad to. Monday at 10:00 or 14:00 works for me. Pick one and I will send the invite.\nJordan" },
  { id: "n4", who: "Dana Kim", org: "Tidewater Clinic", subj: "Re: Price for 40 seats", wait: "1 h", project: "calls",
    sum: "My answer to Dana about the price did not reach her.", why: "It did not send", amber: true,
    stuck: { bad: "dana.kim@tidewaterclinic.example", found: "dana@tidewater-clinic.example" },
    thread: [
      { from: "Dana Kim", t: "Thu 16:20", txt: "What would 40 seats cost per month?" },
      { from: "Mira", agent: true, t: "Today 12:40", txt: "40 seats on the Business plan is $2,360 a month. Paying by the year takes 10% off." } ],
    draft: "" },
];

const A = (r: string[], i: number, p = "a"): Answered => ({ id: p + (i + 1), who: r[0]!, org: r[1]!, subj: r[2]!, said: r[3]!, when: r[4]!, q: r[5]!, r: r[6]! });
const ANS: Answered[] = [
  ["Tom Weller", "Harbor Family Dental", "Which plan fits six people?", "Team, $29 a seat", "12 min", "We are six people. Which plan fits us?", "Hi Tom, Team fits six people well. It is $29 a seat a month, and you can change plans on any day."],
  ["Ana Ruiz", "Juniper Smiles", "Can we book a demo?", "Offered Wednesday or Thursday", "25 min", "Could we see a demo this week?", "Hi Ana, Wednesday 09:30 or Thursday 14:00 are open. Tell me which one and I will send the invite."],
  ["Lee Park", "Oakridge Dental", "Does it use our calendar?", "Yes, Google and Outlook calendars", "40 min", "Does it work with our shared calendar?", "Hi Lee, yes. It reads Google and Outlook calendars, and only the ones you choose."],
  ["Omar Haddad", "Westbrook Dental", "How do I add a teammate?", "Members, then invite by email", "1 h", "How do I add someone to our account?", "Hi Omar, open Members and type their email. They get a link, and they are in after they sign in."],
  ["Nina Volk", "Bluebird Orthodontics", "Is there a free trial?", "Yes, 14 days, no card", "1 h", "Do you have a free trial?", "Hi Nina, yes. Every plan has 14 days, and no card is needed to start."],
  ["Hannah Brandt", "Brightwater Dental", "Change plans mid month?", "Yes, billed for the days used", "2 h", "Can I move from Starter to Team in the middle of the month?", "Hi Hannah, yes. You pay only for the days on each plan, and nothing is lost in the move."],
  ["Diego Castillo", "Copperfield Dental", "Where is my invoice?", "Linked the invoice page", "2 h", "I cannot find our November invoice.", "Hi Diego, every invoice is under Billing, then Invoices. Here is the link to yours."],
  ["Grace Moreau", "Eastgate Dental", "Single sign-on?", "Business plan, on request", "3 h", "Single sign-on?", "Hi Grace, yes, on the Business plan. Tell me your provider and the setup takes one day."],
  ["Kenji Nakamura", "Larkspur Smiles", "Can I export my data?", "Yes, one file, from Settings", "4 h", "If we leave, can we take our data?", "Hi Kenji, yes. Settings has one button that gives you all of it in a single file."],
  ["Leah Fischer", "Hawthorn Dental", "Booking a time for Tuesday", "Booked Tuesday 10:00", "4 h", "Could we talk on Tuesday morning?", "Hi Leah, Tuesday 10:00 is booked. The invite is in your inbox."],
  ["Noah Adeyemi", "Granite Bay Dental", "Where is our data stored?", "In the US only", "5 h", "Where do you store our data?", "Hi Noah, in the United States only. It is not copied to another region."],
  ["Zoe Novak", "Ironwood Dental", "How many seats can I add?", "No limit, billed per seat", "6 h", "Is there a limit on seats?", "Hi Zoe, there is no limit. You pay for the seats you use, and you can remove them any time."],
  ["Felix Reyes", "Driftwood Dental", "Reset link never arrived", "Sent a fresh reset link", "7 h", "The password reset email never came.", "Hi Felix, I sent a new link. Check the spam folder if it is not there in a minute."],
  ["Iris Larsen", "Maple Court Dental", "Agents and my calendar?", "Only if you allow it", "8 h", "Can the agents see my calendar?", "Hi Iris, only if you allow it, and only the calendars you pick. You can take it back at any time."],
  ["Caleb Banerjee", "Northfield Dental", "Pricing for 20 seats", "$580 a month on Team", "9 h", "What would 20 seats cost?", "Hi Caleb, 20 seats on the Team plan is $580 a month. The Business plan would be $1,180."],
  ["Mei Whitaker", "Alder Street Dental", "Moving to the Business plan", "No fee, same day", "Yesterday", "We want to move up to Business. Is there a fee?", "Hi Mei, there is no fee. The change takes effect the same day."],
  ["Hugo Duarte", "Kestrel Dental", "A call on Thursday", "Booked Thursday 14:00", "Yesterday", "Could we have a call on Thursday afternoon?", "Hi Hugo, Thursday 14:00 is booked. You will find the invite in your inbox."],
  ["Tessa Kowalski", "Orchard Lane Dental", "What does an agent cost?", "Agents use your own Claude plan", "Yesterday", "Is there an extra charge for the agents?", "Hi Tessa, no. Agents run on your own Claude plan, so there is nothing extra on our side."],
  ["Andre Abara", "Pinecrest Smiles", "How do approvals work?", "You approve each send first", "Yesterday", "Can I check what goes out before it is sent?", "Hi Andre, yes. Anything you want to see first waits for your approval before it goes out."],
  ["Rosa Quinn", "Fernhill Dental", "Is there a phone app?", "Yes, same account, same rooms", "Yesterday", "Is there an app for my phone?", "Hi Rosa, yes. It is the same account and the same rooms, in a layout made for the phone."],
  ["Ben Moretti", "Cedar Dental Care", "Can we pause our plan?", "Yes, from Billing, up to 60 days", "Yesterday", "We close for the winter. Can we pause the plan?", "Hi Ben, yes. Billing has a Pause button, and a pause can last up to 60 days."],
].map((r, i) => A(r, i));

const FILED: Filed[] = ([
  ["newsletters", "Practice Weekly", "Five ways to fill Monday"], ["newsletters", "Clinic Ops Digest", "This month in front desk software"],
  ["newsletters", "The Booking Letter", "Why people miss appointments"], ["newsletters", "Chairside Notes", "Winter schedules"],
  ["newsletters", "Schedule Smart", "The December issue"], ["newsletters", "Front Desk Monthly", "A better recall list"],
  ["receipts", "Premium Inboxes", "Receipt for $84"], ["receipts", "Findymail", "Receipt for $29"], ["receipts", "Apollo", "Receipt for $32"], ["receipts", "Northwind domain", "Renewal receipt for $14"],
  ["notifications", "Calendar", "Coastline Dental call, Tuesday 10:00"], ["notifications", "Instantly", "Daily send report"], ["notifications", "Build server", "Build 218 passed"],
] as const).map((r, i) => ({ id: "f" + (i + 1), kind: r[0], who: r[1], subj: r[2] }));

const ch = (rows: [string, string, string][]): RuleChoice[] => rows.map(([id, label, effect]) => ({ id, label, effect }));
const RULES: Rules = {
  topics: { options: [["prices", "prices"], ["booking", "booking"], ["product", "how the product works"], ["billing", "billing questions"], ["partners", "partnership asks"]].map(([id, label]) => ({ id: id!, label: label! })), value: ["prices", "booking", "product"] },
  contracts: { value: "always", options: ch([["always", "contracts", "Mira asks you first. 1 mail today."], ["changes", "contracts that change the terms", "She answers questions about a contract, and asks only when terms change. 1 mail today."]]) },
  refunds: { value: "200", options: ch([["100", "refunds over $100", "Would have asked you about 1 more refund this month"], ["200", "refunds over $200", "As now. 1 mail today."], ["500", "refunds over $500", "She would have answered 1 refund today"], ["0", "any refund", "Every refund comes to you"]]) },
  name: { value: "ask", options: ch([["ask", "anyone who asks for you by name", "Always comes to you. 1 mail today."], ["unknown", "anyone you do not know who asks for you by name", "She answers customers who ask for you, and asks about strangers"]]) },
  attach: { value: "never", options: ch([["never", "never", "She sends only what she wrote herself"], ["ask", "only after asking you", "She asks before sending any file you wrote"]]) },
  news: { value: "filed", options: ch([["filed", "filed, not shown", "Filed. 10 mail today."], ["line", "filed, and you get one line a day", "One line each morning says what was filed"], ["shown", "shown", "They come into the page like other mail"]]) },
  custom: [],
};

const TNEEDS: Need[] = [
  { id: "t1", who: "Maya Ortega", org: "Lantern Hill Dental", subj: "Wants a call today", wait: "1 h", chan: "text", project: "calls",
    sum: "Maya texted after her email: she would rather talk this through than write, even for five minutes.", why: "She asked for you by name",
    thread: [
      { from: "Maya Ortega", by: "mail", t: "Thu 11:05", txt: "Sounds useful. What does it cost for 12 seats?" },
      { from: "Mira", agent: true, by: "mail", t: "Thu 11:20", txt: "Hi Maya, 12 seats on the Team plan is $348 a month. Every plan has a 14 day trial with no card." },
      { from: "Maya Ortega", by: "mail", t: "Fri 11:40", txt: "Thanks. Before we decide I would like to talk to Jordan himself. Does Monday work?" },
      { from: "Maya Ortega", by: "text", t: "Fri 12:52", txt: "Did you see my email? I would rather talk this through, even five minutes today." } ],
    draft: "Hi Maya, it is Jordan. Monday at 10:00 works for me, and I can do five minutes today at 15:30 if that is easier. Which one?" },
  { id: "t2", who: "Omar Haddad", org: "Westbrook Dental", subj: "Follow-up held", wait: "3 h", amber: true,
    held: { rule: "Nobody on the Do not contact list is texted.", because: "Omar asked on 8 Dec not to be contacted again." },
    sum: "My follow-up to Omar was held. He is on the Do not contact list.", why: "A rule stopped it",
    thread: [
      { from: "Omar Haddad", by: "mail", t: "Mon 8 Dec", txt: "Not now, thanks. Please do not contact us again." },
      { from: "Mira", agent: true, by: "text", t: "Today 10:48", txt: "Hi Omar, a quick note that we have a Tuesday slot if you change your mind.", held: true } ],
    draft: "" },
];
const TANS: Answered[] = [
  ["Ravi Shah", "Coastline Dental", "Is Tuesday still 10:00?", "Yes, Tuesday 10:00, invite resent", "8 min", "Is Tuesday still 10:00?", "Hi Ravi, yes, Tuesday 10:00. I resent the invite to your email."],
  ["Tom Weller", "Harbor Family Dental", "Got your email, thanks", "Noted, no reply needed", "20 min", "Got your email, thanks.", "Noted"],
  ["Ana Ruiz", "Juniper Smiles", "Is Wednesday still free?", "Yes, held it for you", "35 min", "Is Wednesday 09:30 still free?", "Hi Ana, yes. I am holding Wednesday 09:30 for you."],
  ["Lee Park", "Oakridge Dental", "Who is this?", "Said who we are, one line", "1 h", "Who is this?", "Hi Lee, this is Jordan from Northwind. You and I traded emails about scheduling software."],
  ["Hannah Brandt", "Brightwater Dental", "Is the trial really free?", "Yes, 14 days, no card", "2 h", "Is the trial really free?", "Hi Hannah, yes. It is 14 days and no card is needed."],
  ["Diego Castillo", "Copperfield Dental", "Link to my invoice?", "Sent the invoice page link", "3 h", "Can you text me the link to my invoice?", "Hi Diego, here it is: northwind.example/billing. Sign in and open Invoices."],
  ["Mei Whitaker", "Alder Street Dental", "Can I call you?", "Offered Thursday at 14:00", "5 h", "Can I call you this week?", "Hi Mei, yes. Thursday at 14:00 is open. I will send the invite."],
  ["Noah Adeyemi", "Granite Bay Dental", "What time is the demo?", "Tuesday at 11:30", "Yesterday", "What time is the demo again?", "Hi Noah, Tuesday at 11:30. The invite is in your email."],
  ["Rosa Quinn", "Fernhill Dental", "Thanks!", "Noted", "Yesterday", "Thanks for the quick answer!", "Noted"],
].map((r, i) => A(r, i, "b"));
const TFILED: Filed[] = ([["Carrier", "Delivery receipt, 2 texts"], ["Carrier", "Number registration renewed"], ["Instantly", "Daily send report"]] as const).map((r, i) => ({ id: "g" + (i + 1), who: r[0], subj: r[1], kind: "notices" }));
const NUMS = [
  { id: "0142", number: "650 555 0142", label: "Northwind, registered for business texting", effect: "" },
  { id: "0177", number: "650 555 0177", label: "The sales line, registered for business texting", effect: "" },
  { id: "last", number: "the number each person last texted", label: "the number each person last texted", effect: "Replies go back to where they came from" },
];

const DAYEV: DayEvent[] = [
  { id: "e1", time: "09:30", min: 570, txt: "Standup with Priya and Sam.", done: true },
  { id: "e2", time: "15:00", min: 900, txt: "Tidewater proposal review with Sam.", note: "Mira has the notes ready.", project: "calls" },
  { id: "e3", time: "16:30", min: 990, txt: "Pricing review with Priya.", note: "Mira moved it from 15:00." },
];
const ARRANGED: Arranged[] = [
  { id: "m1", what: "Mira booked Coastline Dental, Tuesday 10:00.", why: "Ravi Shah chose that time from your booking link." },
  { id: "m2", what: "Mira moved the pricing review with Priya to 16:30.", why: "The Tidewater review needed 15:00, and you are free at 16:30.", undo: true },
  { id: "m3", what: "Mira declined the Chairside Notes webinar, Thursday 11:00.", why: "It overlaps the Tidewater follow-up, and nobody on the team had said yes.", undo: true },
];
const DAYASK: DayAsk = { id: "d1", who: "Maya Ortega", org: "Lantern Hill Dental", wait: "2 h", q: "Lantern Hill asks to move to Thursday. Say yes?", det: "Her call with you moves from Monday 10:00 to Thursday 14:00. Thursday 14:00 is free.", why: "She asked for you by name", when: "Thu 18 Dec 14:00", to: "Thursday 14:00", from: "Monday 10:00" };

const PEOPLE: Record<string, Omit<Person, "id" | "name">> = {
  "dana-kim": { role: "Owner, Tidewater Clinic", deal: "Tidewater Clinic: 40 seats on Business, $2,360 a month. Contract with you for the 30 day exit.",
    mail: [["Contract for 40 seats", "Today 08:40"], ["Re: Price for 40 seats", "Thu 16:20"], ["Agreement for 40 seats, first version", "Fri 5 Dec"]],
    texts: [["Thanks, speak Thursday", "Thu 16:05"]], calls: [["Demo call, 32 minutes", "Thu 11 Dec 15:00"]],
    notes: [["sage", "Owns three clinics. Only Tidewater is in this goal."], ["mira", "Reads mail in the morning. Asked for the 30 day exit."]] },
  "maya-ortega": { role: "Practice manager, Lantern Hill Dental", deal: "Lantern Hill Dental: 12 seats on Team, $348 a month. Deciding.",
    mail: [["Can we talk before we decide?", "Fri 11:40"], ["Price for 12 seats", "Thu 11:05"]], texts: [["Wants a call today", "Fri 12:52"]], calls: [],
    notes: [["mira", "Wants Jordan himself, not a rep."]] },
  "ravi-shah": { role: "Owner, Coastline Dental", deal: "Coastline Dental: demo booked, Tuesday 10:00.",
    mail: [["Booking Tuesday", "Wed 10 Dec"]], texts: [["Is Tuesday still 10:00?", "Today 13:37"]], calls: [],
    notes: [["mira", "Picked the time himself from the booking link."]] },
  "elena-lindqvist": { role: "Customer, Cedar Park Dental", deal: "Team plan, 12 seats, $348 a month. Charged twice on 1 December.",
    mail: [["Charged twice in December", "Today 12:10"]], texts: [], calls: [],
    notes: [["rook", "Both payments found in the November batch. Only one invoice exists."]] },
  "omar-haddad": { role: "Office manager, Westbrook Dental", deal: "Westbrook Dental: not now.",
    mail: [["Not now, thanks", "Mon 8 Dec"]], texts: [["Follow-up held", "Today 10:48"]], calls: [],
    notes: [["mira", "On the Do not contact list since 8 Dec. Do not message."]] },
};

const ARCH: (Found & { text: string })[] = [
  { id: "x1", who: "Dana Kim", org: "Tidewater Clinic", subj: "Agreement for 40 seats, first version", when: "Fri 5 Dec", has: "agreement.pdf attached", text: "tidewater contract agreement sent last week dana kim 40 seats pdf attached",
    why: "From Dana at Tidewater, last Friday, with a contract attached", ex: "Hi Jordan, the contract is attached. Our lawyer has read it and has one question about section 6." },
  { id: "x2", who: "Sam Ortiz", org: "Northwind", subj: "Fwd: Tidewater markup", when: "Mon 8 Dec", text: "tidewater contract markup forwarded sam sent last week",
    why: "Sam forwarded Tidewater’s marked up copy of the same contract, and you were copied", ex: "Forwarding the markup from Dana’s lawyer. Two small edits, and the exit clause is still open." },
];

const STOP = new Set("the and for that this with from last sent about what when where which have has was were are you your our how".split(" "));
const find = (q: string, channel: "mail" | "text"): Found[] => {
  const toks = q.toLowerCase().split(/[^a-z0-9$]+/).filter((w) => w.length > 2 && !STOP.has(w));
  type Doc = { d: Found & { text?: string }; text: string };
  const fromNeed = (n: Need): Doc => ({ d: { id: n.id, who: n.who, org: n.org, subj: n.subj, when: "Today", why: "", ex: n.thread[n.thread.length - 1]?.txt ?? "" }, text: (n.who + " " + n.org + " " + n.subj + " " + n.sum + " " + n.thread.map((m) => m.txt).join(" ")).toLowerCase() });
  const fromAns = (a: Answered): Doc => ({ d: { id: a.id, who: a.who, org: a.org, subj: a.subj, when: a.when, why: "", ex: a.q }, text: (a.who + " " + a.org + " " + a.subj + " " + a.q + " " + a.r).toLowerCase() });
  const arch: Doc[] = ARCH.map((d) => ({ d, text: d.text }));
  const docs: Doc[] = channel === "text" ? [...TNEEDS.map(fromNeed), ...TANS.map(fromAns)] : [...arch, ...NEEDS.map(fromNeed), ...ANS.map(fromAns)];
  return docs
    .map((x) => { const hit = toks.filter((w) => x.text.includes(w)); return { x, hit, sc: hit.length ? hit.length + (x.d.id.startsWith("x") ? 0.5 : 0) : 0 }; })
    .filter((r) => r.sc > 0).sort((a, b) => b.sc - a.sc).slice(0, 2)
    .map(({ x, hit }) => { const { text: _t, ...d } = x.d; return { ...d, why: x.d.why || `Mentions ${hit.slice(0, 3).join(", ")}; from ${x.d.who}, ${x.d.when === "Today" ? "today" : x.d.when}` }; });
};

const compose = (txt: string, channel: "mail" | "text"): Draft => {
  const t = txt.trim();
  if (channel === "text") {
    const m = t.match(/^(?:tell|ask|text|let|remind)\s+([A-Z][a-z]+)(?:\s+at\s+([A-Z][\w ]*?))?\s+(?:that\s+)?(.+)$/);
    const name = m ? m[1]! : "Priya", rest = (m ? m[3]! : t).replace(/[.]+$/, "");
    const dana = /dana/i.test(name), ravi = /ravi/i.test(name);
    return { to: dana ? "Dana Kim" : ravi ? "Ravi Shah" : name, addr: dana ? "650 555 0119" : ravi ? "650 555 0163" : "650 555 0100", text: true, subj: "Text", body: `Hi ${name}, it is Jordan. ${rest.charAt(0).toUpperCase() + rest.slice(1)}.` };
  }
  if (/dana|tidewater/i.test(t)) return { to: "Dana Kim", addr: "dana@tidewater-clinic.example", subj: "The proposal is coming Friday",
    body: "Hi Dana,\nThank you for your time on Thursday. The proposal for 40 seats will reach you on Friday.\nIf you want anything covered first, reply here and I will add it.\nJordan" };
  const m = t.match(/^(?:tell|ask|email|write to|let)\s+([A-Z][a-z]+)(?:\s+at\s+([A-Z][\w ]*?))?\s+(?:that\s+)?(.+)$/);
  const name = m ? m[1]! : "Priya", org = m && m[2] ? m[2] : "", rest = (m ? m[3]! : t).replace(/[.]+$/, "");
  const sub = rest.charAt(0).toUpperCase() + rest.slice(1);
  return { to: name, addr: org ? slug(name) + "@" + slug(org).replace(/-/g, "") + ".example" : slug(name) + "@northwind.example", subj: sub.length > 44 ? sub.slice(0, 44).replace(/\s\S*$/, "") : sub,
    body: `Hi ${name},\nI wanted to let you know: ${rest}.\nTell me if anything should change before then.\nJordan` };
};

export const reword = (text: string, ask: string): string => {
  const lines = text.split("\n"), a = ask.toLowerCase();
  if (/short|brief|less/.test(a) && lines.length > 3) return [lines[0], (lines[1] ?? "").split(". ")[0]!.replace(/[.]*$/, "."), lines[lines.length - 1]].join("\n");
  if (/warm|friend|kind/.test(a)) return [lines[0], "Thank you for writing, it is good to hear from you."].concat(lines.slice(1)).join("\n");
  if (/formal/.test(a)) return text.replace(/^Hi /, "Dear ");
  return lines.slice(0, -1).concat(["I have also taken this into account: " + ask.replace(/[.]*$/, "") + ".", lines[lines.length - 1] ?? ""]).join("\n");
};

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export const sampleMail = (): MailOverview => ({ agent: { id: "mira", name: "Mira" }, needs: clone(NEEDS), answered: clone(ANS), filed: clone(FILED), rules: clone(RULES), from: "jordan@northwind.example" });
export const sampleTexts = (): TextsOverview => ({ agent: { id: "mira", name: "Mira" }, needs: clone(TNEEDS), answered: clone(TANS), filed: clone(TFILED), numbers: clone(NUMS), number: "0142" });
export const sampleDay = (): DayOverview => ({ events: clone(DAYEV), arranged: clone(ARRANGED), ask: clone(DAYASK), nowMin: 825 });

/** A provider for tests and for the surface when no live data is wired. It records every action it was given in `log`. */
export function sampleData(opts: { send?: (a: Queries["mail.send"]["in"]) => SendResult } = {}): SurfaceData & { log: { a: string; input: unknown }[] } {
  const log: { a: string; input: unknown }[] = [];
  const person = (id: string): Person | null => {
    const p = PEOPLE[id];
    if (p) return { id, name: id.split("-").map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" "), ...clone(p) };
    const any = ANS.concat(TANS).find((a) => slug(a.who) === id) ?? NEEDS.concat(TNEEDS).find((a) => slug(a.who) === id);
    if (!any) return null;
    return { id, name: id.split("-").map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" "), role: "Contact, " + any.org, deal: "Nothing open.",
      mail: ANS.filter((a) => slug(a.who) === id).map((a) => [a.subj, a.when] as [string, string]), texts: TANS.filter((a) => slug(a.who) === id).map((a) => [a.subj, a.when] as [string, string]), calls: [], notes: [] };
  };
  const get = async (q: string, input?: unknown): Promise<unknown> => {
    const i = (input ?? {}) as Record<string, string>;
    switch (q) {
      case "mail.overview": return sampleMail();
      case "texts.overview": return sampleTexts();
      case "day.overview": return sampleDay();
      case "person.get": return person(i["id"] ?? "");
      case "mail.compose": return compose(i["text"] ?? "", (i["channel"] as "mail" | "text") ?? "mail");
      case "mail.find": return find(i["q"] ?? "", (i["channel"] as "mail" | "text") ?? "mail");
      case "mail.images": return null;
      case "mail.mine": return { mailboxId: "mbx_sample" };
      case "mail.reword": return { text: reword(i["text"] ?? "", i["ask"] ?? "") };
      case "day.find": { const t = i["text"] ?? ""; return { time: "14:00", min: 840, line: t.charAt(0).toUpperCase() + t.slice(1).replace(/[.]*$/, "."), note: "Today at 14:00, the first free time. You are free until 15:00." }; }
      default: throw new Error("no such query: " + q);
    }
  };
  const act = async (a: string, input?: unknown): Promise<unknown> => {
    log.push({ a, input });
    if (a === "mail.send" || a === "text.send") return opts.send ? opts.send(input as Queries["mail.send"]["in"]) : ({ status: "sent", undoable: true } satisfies SendResult);
    if (a === "day.answer") return { status: "sent", undoable: true } satisfies SendResult;
    return { ok: true };
  };
  return { stream: unavailable, get: get as SurfaceData["get"], act: act as SurfaceData["act"], watch: () => () => undefined, log };
}

export type { Msg };

/** The registry's sample set: every query and action of queries.ts, answered from one sample provider. */
const shared = sampleData();
const GETS = ["mail.overview", "texts.overview", "day.overview", "person.get", "mail.compose", "mail.find", "mail.images", "mail.reword", "day.find", "mail.mine"];
const ACTS = ["mail.send", "text.send", "mail.undo", "mail.withdraw", "mail.discard", "mail.heart", "mail.rule", "day.answer", "day.add", "day.undo"];
export const sample: SampleSet = {
  ...Object.fromEntries(GETS.map((n) => [n, (i: unknown) => shared.get(n, i)])),
  ...Object.fromEntries(ACTS.map((n) => [n, (i: unknown) => shared.act(n, i)])),
};
