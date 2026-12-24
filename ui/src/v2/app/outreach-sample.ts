// The prototype's Outreach sample: 318 leads (the counts of the prototype), 19 replies and three charts, made the same way every time.
import type { Deal, FlowDef, Gate, Lead, OutreachData, ReplyRow, Step } from "./outreach.ts";

const CITIES: Record<string, string> = { Portland: "Pacific", Sacramento: "Pacific", "San Diego": "Pacific", Boise: "Mountain", Denver: "Mountain", Phoenix: "Mountain", Austin: "Central", Nashville: "Central", Minneapolis: "Central", Tulsa: "Central", Columbus: "Eastern", Raleigh: "Eastern", Tampa: "Eastern", Richmond: "Eastern" };
const FIVE = ["Austin", "Denver", "Portland", "Tampa", "Columbus"];
const PRE = ["Alder Street", "Brightwater", "Cedar Park", "Copperfield", "Driftwood", "Eastgate", "Fernhill", "Granite Bay", "Hawthorn", "Ironwood", "Kestrel", "Larkspur", "Maple Court", "Northfield", "Orchard Lane", "Pinecrest", "Quarry Hill", "Redfern", "Silverlake", "Thistle", "Valley View", "Willow Run", "Yarrow", "Zephyr Point", "Ashgrove", "Bayview", "Cobalt", "Dunmore", "Elmwood", "Fairhaven", "Glenrock", "Harbor Point", "Inglewood", "Juniper Hill", "Knollwood", "Lakeshore", "Meadowbrook", "Norwood", "Oak Hollow", "Pelican Bay", "Quail Run", "Ridgeway", "Stonebridge", "Timberline", "Union Square", "Vine Street", "Westfield", "Xavier Park", "Yellowwood", "Zinnia Court", "Aspen Ridge", "Birchwood", "Clover Lane", "Dogwood", "Eagle Point"];
const SUF = ["Dental", "Family Dental", "Dental Care", "Smiles", "Dental Studio", "Orthodontics"];
const FIRST = ["Elena", "Marcus", "Hannah", "Diego", "Grace", "Kenji", "Leah", "Noah", "Zoe", "Felix", "Iris", "Caleb", "Mei", "Hugo", "Tessa", "Andre", "Rosa", "Ben", "Chloe", "Victor", "Amara", "Jonas", "Lucia", "Ethan", "Farah", "Miles", "Ines", "Theo"];
const LAST = ["Lindqvist", "Okafor", "Brandt", "Moreau", "Nakamura", "Castillo", "Fischer", "Adeyemi", "Novak", "Reyes", "Larsen", "Banerjee", "Whitaker", "Duarte", "Kowalski", "Abara", "Quinn", "Moretti", "Sandoval", "Hughes", "Tanaka", "Petrov", "Mendez", "Haas"];
const ROLES = ["Owner", "Owner", "Owner", "Practice manager", "Office manager", "Clinic director", "Operations lead"];
const DAYL = ["Mon 1 Dec", "Tue 2 Dec", "Wed 3 Dec", "Thu 4 Dec", "Fri 5 Dec", "Sat 6 Dec", "Sun 7 Dec", "Mon 8 Dec", "Tue 9 Dec", "Wed 10 Dec", "Thu 11 Dec", "Fri 12 Dec"];
const SENDDAYS = [1, 2, 3, 4, 7, 8, 9, 10];
const SPRING = ["2 Mar", "9 Mar", "16 Mar", "23 Mar", "30 Mar"];

type Seed = Omit<Lead, "id" | "tz" | "email" | "seats" | "sentOn" | "ver" | "found"> & { seats?: number; email?: Lead["email"] };
const NAMED: Seed[] = [
  { clinic: "Marlow Bay Dental", person: "Owen Fairchild", role: "Owner", city: "Portland", step: "Replied", touch: 33, price: true, asked: true },
  { clinic: "Coastline Dental", person: "Ravi Shah", role: "Owner", city: "Tampa", step: "Booked", touch: 1180, slot: "Tue 16 Dec, 10:00" },
  { clinic: "Lantern Hill Dental", person: "Maya Ortega", role: "Practice manager", city: "Denver", step: "Interested", touch: 75, asked: true, msg: "Sounds useful. What does it cost for 12 seats, and do you have time this week?" },
  { clinic: "Harbor Family Dental", person: "Tom Weller", role: "Owner", city: "Raleigh", step: "Emailed", touch: 140 },
  { clinic: "Juniper Smiles", person: "Ana Ruiz", role: "Clinic director", city: "Austin", step: "Emailed", touch: 205 },
  { clinic: "Oakridge Dental", person: "Lee Park", role: "Owner", city: "Columbus", step: "Replied", touch: 190 },
  { clinic: "Tidewater Clinic", person: "Dana Kim", role: "Owner", city: "Portland", step: "Call held", touch: 2900, held: true, heldOn: "Thu 11 Dec, 15:00", seats: 40 },
  { clinic: "Bluebird Orthodontics", person: "Nina Volk", role: "Owner", city: "Boise", step: "Not now", touch: 2900 },
  { clinic: "Westbrook Dental", person: "Omar Haddad", role: "Office manager", city: "Austin", step: "Replied", touch: 410 },
];
const POOL: Record<string, number> = { Emailed: 221, Replied: 7, Interested: 3, Booked: 3, "Call held": 1, "Not now": 6, Ready: 77 };

const RT = [
  ["Not right now. Can you try again in March?", "Thanks, {f}. I will write again in March and not before.", "Not right now, try March"],
  ["Who is this? How did you get my address?", "Hi {f}, I am Mira, an AI agent working with Jordan Lee at Northwind. I found {c} in the public clinic directory. If you would rather not hear from us, say so and I will remove you today.", "Who is this?"],
  ["Can you send more details first?", "Of course. Northwind sends text reminders so fewer patients miss a visit. There is a one page summary here: northwind.example/clinics. Happy to answer anything once you have read it.", "Asks for more details"],
  ["Out of office until 5 January.", "Thanks, {f}. I will write again on 6 January.", "Out of office until 5 Jan"],
  ["We already use a booking tool. How is this different?", "Fair question, {f}. Northwind sits next to your booking tool and texts patients before the visit, so most clinics change nothing they use today. Ten minutes on a call would show it better than I can here.", "Already has a booking tool"],
  ["Please forward this to our practice manager, Hannah.", "Thanks, {f}. Could you copy Hannah on a reply, or share her email? I will keep it short.", "Asks to forward it"],
  ["Not interested, thanks.", "Understood, {f}. I will not write again.", "Not interested", "dnc"],
  ["Does it work with our scheduling system?", "It works with most of them. Which one do you use? I will check and tell you for certain.", "Asks about scheduling system"],
  ["Please remove me from your list.", "Done, {f}. You are removed and will not hear from us again.", "Asks to be removed", "dnc"],
  ["Send me the version with examples for dental clinics.", "Here it is, {f}: northwind.example/dental. It shows three clinics and what changed for each.", "Asks for dental examples"],
] as const;
const INT = ["Yes, this looks useful. Do you have time this week?", "This is interesting. How do we talk?", "Sounds good. Send me a time."];

const ago = (m: number): string => (m < 2 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : m < 2880 ? "yesterday" : Math.round(m / 1440) + " d ago");

const DEALS: Deal[] = [
  { id: "lantern", clinic: "Lantern Hill Dental", person: "Maya Ortega", plan: "Team", seats: 12, col: "demo", age: 3280, file: true, lead: true },
  { id: "kestrel", clinic: "Kestrel Family Dental", person: "Marcus Okafor", plan: "Starter", seats: 8, col: "demo", age: 5900, file: false },
  { id: "redfern", clinic: "Redfern Orthodontics", person: "Hannah Brandt", plan: null, seats: 20, col: "demo", age: 8700, file: false },
  { id: "coastline", clinic: "Coastline Dental", person: "Ravi Shah", plan: "Team", seats: 18, col: "proposal", age: 1500, file: true, close: null, signed: false, lead: true },
  { id: "thistle", clinic: "Thistle Dental Care", person: "Grace Moreau", plan: "Team", seats: 25, col: "proposal", age: 4300, file: true, close: "19 Dec" },
  { id: "tidewater", clinic: "Tidewater Clinic", person: "Dana Kim", plan: "Team", seats: 40, col: "closing", age: 2900, file: true, close: "16 Dec", paid: null, inv: null, lead: true },
  { id: "northfield", clinic: "Northfield Dental", person: "Kenji Nakamura", plan: "Team", seats: 15, col: "won", age: 7200, file: true, close: "9 Dec", paid: { amt: 435, on: "9 Dec" }, inv: { no: "NW-2398-04" } },
  { id: "pinecrest", clinic: "Pinecrest Smiles", person: "Leah Castillo", plan: "Starter", seats: 10, col: "won", age: 11500, file: true, close: "4 Dec", paid: { amt: 90, on: "4 Dec" }, inv: { no: "NW-2377-11" } },
];
const GATES: Record<string, Gate> = { demo: { req: [], strict: false }, proposal: { req: ["plan", "seats", "file"], strict: false }, closing: { req: ["plan", "amount", "close"], strict: false }, won: { req: ["plan", "close", "paid", "inv"], strict: true }, booked: { req: ["slot"], strict: false } };
const FLOW: FlowDef = {
  nodes: [["found", "Found", 1240, "Sage found 1,240 companies in Apollo. Only the ones that fit go on."], ["fit", "Fit", 412, "412 are dental clinics with at least 6 seats."], ["ver", "Email verified"], ["e1", "Email 1 sent"], ["replied", "Replied"], ["noreply", "No reply after 3 days"], ["interested", "Interested"], ["question", "Asked a question"], ["notnow", "Not now"], ["link", "Booking link sent"], ["otto", "Otto drafts an answer"], ["spring", "Write again in spring"], ["booked", "Booked"], ["e2", "Email 2", undefined, "Version 3 waits for your OK. It goes first to 120 dental clinics, then to the rest of the 217 who have not replied."], ["n5", "No reply after 5 days", 0, "Nobody is here yet."], ["last", "Last note", 0, "Nobody is here yet."], ["bounced", "Bounced", 4, "4 of the 221 bounced and were taken off the list. They are not in Leads."], ["removed", "Removed from the list", 4, "4 addresses were removed from the list at 02:00."]].map(([id, name, fixed, say]) => ({ id: id as string, name: name as string, ...(fixed !== undefined ? { fixed: fixed as number } : {}), ...(say ? { say: say as string } : {}) })),
  edges: [["found", "fit"], ["fit", "ver"], ["ver", "e1"], ["e1", "replied"], ["e1", "noreply"], ["replied", "interested"], ["replied", "question"], ["replied", "notnow"], ["interested", "link"], ["link", "booked"], ["question", "otto"], ["notnow", "spring"], ["noreply", "e2"], ["noreply", "bounced"], ["e2", "n5"], ["n5", "last"], ["bounced", "removed"]],
  rules: {
    "found>fit": ["A company is a fit when it is a dental clinic with at least 6 seats."], "fit>ver": ["Findymail checks every address. Only a verified one goes on."], "ver>e1": ["Otto reads the email, then Mira sends it from a rested inbox, at most 40 an inbox a day."],
    "e1>replied": ["If the person writes back, the reply watcher moves them to Replied."], "e1>noreply": ["If there is no reply after ", { k: "w1" }, ", they wait for the next email."], "noreply>bounced": ["If the address bounces, it is taken off the list."],
    "replied>interested": ["If the reply is interested, send the booking link and add the lead to Leads."], "replied>question": ["If the reply asks a question, Otto drafts an answer and waits for a send."], "replied>notnow": ["If the reply says not now, write again in ", { k: "sp" }, "."],
    "interested>link": ["The booking link goes out at once, from Google Calendar."], "link>booked": ["When the person picks a time, Mira books the call and sends the invite."], "question>otto": ["Otto drafts the answer. A price question waits for Jordan."],
    "notnow>spring": ["Mira writes once more in ", { k: "sp" }, " and not before."], "noreply>e2": ["If there is no reply after ", { k: "w1" }, " and the address did not bounce, send ", { k: "nx" }, ". The first send of a new version waits for Jordan."],
    "e2>n5": ["After the second email, wait ", { k: "w2" }, " for a reply."], "n5>last": ["If there is still no reply after ", { k: "w2" }, ", send the last note."], "bounced>removed": ["Every night at 02:00, remove bounced addresses from the list."],
  },
  options: { w1: ["2 days", "3 days", "4 days", "5 days"], w2: ["3 days", "5 days", "7 days"], sp: ["spring", "summer", "autumn"], nx: ["Email 2", "Last note"] },
  values: { w1: "3 days", w2: "5 days", sp: "spring", nx: "Email 2" },
};
const CAL_DAYS = Array.from({ length: 14 }, (_, i) => ({ n: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i % 7]!, d: 8 + i, w: i < 7 ? 0 : 1 }));

export function outreachSample(): OutreachData {
  let seed = 20261212;
  const R = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(R() * a.length)]!;
  const shuffle = <T,>(a: T[]): T[] => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
  const touchOf: Record<string, () => number> = { Emailed: () => 90 + Math.floor(R() * R() * 15000), Replied: () => 40 + Math.floor(R() * 1700), Interested: () => 120 + Math.floor(R() * 2400), Booked: () => 1500 + Math.floor(R() * 9000), "Not now": () => 1500 + Math.floor(R() * 8000), "Call held": () => 2900 };
  const left: Record<string, number> = { ...POOL };
  for (const n of NAMED) left[n.step] = (left[n.step] ?? 0) - 1;
  const steps: Step[] = [];
  for (const k of Object.keys(left)) for (let i = 0; i < (left[k] ?? 0); i++) steps.push(k as Step);
  shuffle(steps);
  const combos: string[] = []; PRE.forEach((p) => SUF.forEach((s) => combos.push(p + " " + s))); shuffle(combos);
  const seeds: Seed[] = NAMED.slice();
  let slot = 0;
  const SLOTS = ["Wed 17 Dec, 09:30", "Thu 18 Dec, 14:00"];
  steps.forEach((step, i) => {
    const l: Seed = { clinic: combos[i]!, person: pick(FIRST) + " " + pick(LAST), role: pick(ROLES), city: pick(Object.keys(CITIES)), step, touch: step === "Ready" ? null : (touchOf[step] ?? (() => 100))() };
    if (step === "Booked") l.slot = SLOTS[slot++]!;
    if ((step === "Ready" || step === "Emailed") && R() < 0.1) l.email = "Risky";
    seeds.push(l);
  });
  const hsh = (id: string): number => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  let k = 0;
  const leads: Lead[] = seeds.map((x, i) => {
    const id = "l" + (i + 1), h = hsh(id), d = SENDDAYS[h % 8]!;
    const city = ["Replied", "Interested", "Booked"].includes(x.step) && !NAMED.some((n) => n.clinic === x.clinic) ? FIVE[k++ % 5]! : x.city;
    return { ...x, id, city, tz: CITIES[city] ?? "Central", email: x.email ?? "Verified", seats: x.seats ?? (x.price ? 40 : x.asked ? 12 : [6, 8, 10, 12, 14, 18, 22, 25, 30][h % 9]!), sentOn: DAYL[d]!, ver: d < 5 && h % 3 === 0 ? "Subject B" : "Subject A", found: "Found by Sage in Apollo on " + Math.max(1, d) + " Dec" };
  });
  const nn = leads.filter((l) => l.step === "Not now");
  nn.forEach((l, i) => { l.why = i === nn.length - 1 ? { k: "stop" } : { k: "spring", on: SPRING[i % 5]! }; l.peak = 1; });
  const em = leads.filter((l) => l.step === "Emailed").sort((a, b) => (b.touch ?? 0) - (a.touch ?? 0));
  em.forEach((l) => { l.touch = Math.min(l.touch ?? 0, 12900); }); if (em[0]) em[0].touch = 13400;

  const rows = leads.filter((l) => !l.held && ["Replied", "Interested", "Booked", "Not now"].includes(l.step)).sort((a, b) => (b.price ? 1 : 0) - (a.price ? 1 : 0) || (a.touch ?? 0) - (b.touch ?? 0));
  let ti = 0, ii = 0;
  const replies: ReplyRow[] = rows.map((l) => {
    const f = l.person.split(" ")[0]!;
    const base = { id: l.id, name: l.person, clinic: l.clinic, role: l.role, email: (f + "." + (l.person.split(" ")[1] ?? "")).toLowerCase() + "@" + l.clinic.toLowerCase().replace(/[^a-z]+/g, "") + ".example", t: l.touch ?? 0 };
    if (l.price) return { ...base, kind: "price", m: "Hi Mira, this sounds useful. What would it cost for 40 seats?", s: "Asks the price for 40 seats", d: "Hi " + f + ", for 40 seats the Team plan is $1,160 a month. I can show you how the reminders work in ten minutes. Would Thursday suit?" };
    if (l.step === "Replied") { const t = RT[ti++ % RT.length]!; return { ...base, kind: "replied", m: t[0], s: t[2], d: t[1].replace(/\{f\}/g, f).replace(/\{c\}/g, l.clinic), ...(t[3] ? { dnc: true } : {}) }; }
    if (l.step === "Interested") return { ...base, kind: "interested", m: l.msg ?? INT[ii++ % 3]!, s: "Interested", d: "", auto: (l.asked ? "The price and the booking link went out " : "The booking link went out ") + ago(Math.max(2, (l.touch ?? 0) - 2)) + ", and the lead is in Leads." };
    if (l.step === "Not now") { const stop = l.why?.k === "stop"; return { ...base, kind: "notnow", m: stop ? "Please remove me from your list." : "Not right now. Can you try again in March?", s: stop ? "Asks to be removed" : "Not right now, try March", d: "" }; }
    return { ...base, kind: "booked", m: ({ Tue: "Tuesday works. Talk then.", Wed: "Wednesday suits me. See you then.", Thu: "Thursday is fine. Talk soon." } as Record<string, string>)[(l.slot ?? "").slice(0, 3)] ?? "That time works. Talk then.", s: "Booked " + (l.slot ?? ""), d: "", auto: "Booked for " + (l.slot ?? "") + " on Google Calendar. Mira sent the invite." };
  });

  return {
    agent: { id: "mira", name: "Mira" },
    deals: DEALS.map((d) => ({ ...d })), gates: JSON.parse(JSON.stringify(GATES)) as Record<string, Gate>, flow: JSON.parse(JSON.stringify(FLOW)) as FlowDef,
    calendar: { days: CAL_DAYS, sent: { 8: 34, 9: 36, 10: 38, 11: 24, 12: 14 }, huddles: [8, 10, 12, 15, 17, 19], today: 12 },
    leads, replies, sentToday: 14, nextSend: "Tue 16 Dec, 10:00", nowLabel: "13:46",
    numbers: {
      days: [0, 14, 22, 28, 30, 0, 0, 34, 36, 38, 24, 14], dayN: ["M", "T", "W", "T", "F", "S", "S", "M", "T", "W", "T", "F"], total: 240,
      marks: {
        bars: [{ at: 0, label: "Mon 1 Dec", text: "Rehearsal: 5 emails went to Jordan. Nothing real was sent." }, { at: 5, label: "Sat 6 Dec", text: "All sends moved to subject A." }, { at: 7, label: "Mon 8 Dec", text: "The list moved to dental clinics." }, { at: 9, label: "Wed 10 Dec", text: "Sends moved to mornings. Tuesday 10:00 beats Friday 16:00 by 2 to 1." }],
        vers: [{ at: 0, label: "", text: "Subject A drew 7.1% replies, B drew 3.2%." }, { at: 2, label: "", text: "Version 2 is tired: replies fell to 2%. Version 3 is ready for your look." }],
        kinds: [{ at: 0, label: "Dental clinics", text: "Dental clinics reply at 9%, so the list moved to them on day 8." }, { at: 4, label: "Gyms", text: "Gyms reply at 2%, so no more were added." }],
      },
      versions: [["Subject A", 7.1], ["Subject B", 3.2], ["Version 2", 2.0]], kinds: [["Dental clinics", 9], ["Orthodontists", 6.4], ["Physio", 4.1], ["Vet clinics", 3.3], ["Gyms", 2]],
    },
  };
}
