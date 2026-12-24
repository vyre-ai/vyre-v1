// The prototype's sample data (round 8, next-library), answering every query. The surface must render fully from this alone.
import type { SampleSet } from "../provider/types.ts";
import type { Counts, Index, Item, KindId, Touch, Touched } from "./queries.ts";
import { sample as dataSample } from "../data/sample.ts";

const D = 1440;

export const PROJECTS: Record<string, string> = {
  calls: "Book 10 demo calls",
  ads: "Cost per lead under $40 on Meta",
  web: "New site live on 6 January",
  ab: "15% more trial starts from pricing",
  support: "Customer replies in under 2 hours",
  inv: "December invoices",
};

const FILE_ROWS: Array<[string, string, string, number, string]> = [
  ["pricing.md", "This Mac mini", "mira", 2, "Team and Business changed"],
  ["pricing-test-notes.md", "This Mac mini", "mira", 190, "Notes on test B"],
  ["email-v3.md", "This Mac mini", "mira", 38, "Version 3 of the email"],
  ["email-v2.md", "This Mac mini", "mira", 3900, "Version 2 of the email"],
  ["email-v1.md", "This Mac mini", "mira", 17000, "First version of the email"],
  ["home-copy.md", "This Mac mini", "otto", 12, "Home page words"],
  ["invoices-december.pdf", "OneDrive, Finance", "mira", 66, "12 invoices ready"],
  ["ad-creatives-dec.pdf", "This Mac mini", "otto", 190, "6 new creatives"],
  ["brand-guide.pdf", "Google Drive, Priya", "priya", 4400, "Colours, type and logo"],
  ["launch-plan.md", "Google Drive, Priya", "priya", 5800, "Steps to 6 January"],
  ["roadmap-q1.md", "Google Drive, Priya", "jordan", 9800, "First quarter"],
  ["customer-interviews.md", "Sage’s computer", "sage", 6200, "Twelve calls, summarised"],
  ["support-macros.md", "Sage’s computer", "sage", 3000, "Saved answers"],
  ["board-update-nov.pdf", "OneDrive, Finance", "jordan", 21000, "November update"],
  ["clinic-list-notes.md", "Mira’s computer", "mira", 7000, "Why dental clinics"],
  ["sending-limits.md", "Mira’s computer", "mira", 12000, "40 emails per inbox a day"],
  ["contact-form-test.md", "This Mac mini", "mira", 1500, "Send test, step by step"],
  ["hiring-plan.md", "Google Drive, Priya", "priya", 15000, "Two roles for Q1"],
  ["terms-of-service.pdf", "OneDrive, Finance", "jordan", 30000, "Current terms"],
  ["meeting-notes-dec.md", "This Mac mini", "sam", 1700, "Weekly notes"],
];
const FILES: Item[] = FILE_ROWS.map((f) => ({ k: "file", id: f[0], name: f[0], where: f[1], who: f[2], m: f[3], what: f[4] }));
FILES.push({ k: "file", id: "tidewater-contract.pdf", name: "tidewater-contract.pdf", where: "Google Drive, Priya", who: "priya", m: 9 * D, what: "40 seats, signed", kw: "contract tidewater signed seats" });

const TABLE_ROWS: Array<[string, string, string, string, number, string]> = [
  ["leads", "Leads", "In this Space, 318 rows", "mira", 6, "prospects clinics"],
  ["customers", "Customers", "Google Sheet, 214 rows", "sage", 70, "customers accounts tidewater granite cedar"],
  ["invoices", "Invoices", "Company database, 1,208 rows", "mira", 240, "invoices billing"],
  ["plans", "Plans", "In this Space, 3 rows", "jordan", 3000, "plans prices pricing tiers"],
  ["deals", "Deals", "HubSpot, 87 rows", "priya", 600, "deals pipeline proposals"],
  ["reviews", "Reviews", "In this Space, 200 rows", "mira", 300, "ratings feedback"],
];
const TABLES: Item[] = TABLE_ROWS.map((t) => ({ k: "data", id: t[0], name: t[1], where: t[2], who: t[3], m: t[4], kw: t[5] }));

const LOOP_ROWS: Array<[string, string, string, string, number, string]> = [
  ["dr", "Daily report", "Every day 17:00", "mira", 1200, "report"],
  ["ic", "Inbox check", "Every night 02:00", "rook", 700, "inboxes"],
  ["rw", "Reply watcher", "When a reply arrives", "otto", 33, "replies"],
  ["bc", "Bounce cleanup", "Every night 03:00", "rook", 640, "bounces"],
  ["sc", "Spend check", "Every morning 07:00", "otto", 400, "spend meta"],
  ["fw", "Fatigue watch", "Every 6 hours", "otto", 120, "ads creative"],
  ["mn", "Meta notes", "Every Monday", "sage", 5800, "meta updates"],
  ["sp", "Speed check", "Every day 06:00", "rook", 470, "site"],
  ["tc", "Trial counter", "Every hour", "mira", 45, "trial starts pricing test"],
  ["ts", "Test stopper", "Every hour", "mira", 45, "test"],
  ["rr", "Reply reader", "When a reply arrives", "sage", 4, "support replies"],
  ["ds", "Summary", "Every day 17:00", "sage", 1200, "support summary"],
  ["ir", "Invoice run", "Every Friday 09:00", "mira", 10000, "invoices"],
];
const LOOPS: Item[] = LOOP_ROWS.map((l) => ({ k: "running", id: l[0], name: l[1], where: l[2], who: l[3], m: l[4], kw: l[5], exact: l[0] === "rw" || l[0] === "bc" }));

const APP_ROWS: Array<[string, string, string, string, number, string]> = [
  ["outreach", "Outreach", "Built for Book 10 demo calls", "mira", 3, "pipeline leads replies"],
  ["pricewatch", "Price watch", "Watches three rival pages", "rook", 240, "rivals prices"],
  ["replies", "Customer replies", "Sorts replies by need", "sage", 1500, "support"],
  ["invoices", "Invoice run", "Makes the monthly invoices", "mira", 17000, "billing"],
  ["website", "Northwind website", "Built and hosted by Mira", "mira", 1500, "site pages"],
  ["demo-form", "Demo request form", "Built and hosted by Sage", "sage", 900, "forms requests"],
];
const APPS: Item[] = APP_ROWS.map((a) => ({ k: "app", id: a[0], name: a[1], where: a[2], who: a[3], m: a[4], kw: a[5] }));

const LEARNED_ROWS: Array<[string, string, string, string, number, string]> = [
  ["instantly", "Instantly", "By API, 14 tools", "mira", 2, "sending email"],
  ["findymail", "Findymail", "By API, 3 tools", "sage", 11, "email checking"],
  ["apollo", "Apollo", "By API, 5 tools", "sage", 11, "companies"],
  ["premium", "Premium Inboxes", "By browser, 3 routines", "rook", 720, "inboxes"],
  ["gcal", "Google Calendar", "By MCP, 6 tools", "mira", 1500, "booking"],
  ["stripe", "Stripe", "By MCP, 112 tools", "mira", 1500, "payments"],
  ["slack", "Slack", "By MCP, 71 tools", "otto", 60, "chat"],
  ["gmail", "Gmail", "By MCP, 25 tools", "sage", 4, "mail"],
];
const LEARNED: Item[] = LEARNED_ROWS.map((a) => ({ k: "learn", id: a[0], name: a[1], where: a[2], who: a[3], m: a[4], kw: a[5] }));

const KEY_ROWS: Array<[string, string, string, string, number]> = [
  ["cw", "Claude Work", "AI account", "jordan", 64],
  ["cp", "Claude Personal", "AI account", "jordan", 600],
  ["gp", "ChatGPT Plus", "AI account", "jordan", 4000],
  ["ok", "OpenAI key", "AI account", "jordan", 900],
  ["instantly", "Instantly", "Key", "mira", 2],
  ["findymail", "Findymail", "Key", "sage", 11],
  ["apollo", "Apollo", "Key", "sage", 11],
  ["premium", "Premium Inboxes", "Login", "rook", 720],
  ["gcal", "Google Calendar", "Sign-in", "mira", 1500],
  ["stripe", "Stripe", "Key", "mira", 1500],
  ["slack", "Slack", "Sign-in", "otto", 60],
  ["gmail", "Gmail", "Sign-in", "sage", 4],
  ["lnc", "Namecheap", "Login", "priya", 9000],
  ["lgw", "Northwind admin", "Login", "jordan", 20000],
  ["visa", "Company card ending 4410", "Card", "jordan", 1500],
  ["meta", "Meta Ads", "Sign-in", "otto", 400],
  ["lpi", "Premium Inboxes, site login", "Login", "rook", 720],
];
const KEYS: Item[] = KEY_ROWS.map((v) => ({ k: "vault", id: v[0], name: v[1], where: v[2], who: v[3], m: v[4], kw: "" }));

const AG: Record<string, string> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
const SKILL_ROWS: Array<[string, string, string, number, number, string]> = [
  ["s1", "Write a cold email", "mira", 11, 41, "emails outreach subject lines"],
  ["s2", "Sort an inbox of replies", "sage", 9, 120, "replies mail triage"],
  ["s3", "Check a list against Do not contact", "otto", 7, 63, "suppression lists"],
  ["s4", "Book a call from a calendar", "mira", 7, 12, "meetings booking link"],
  ["s5", "Check sending inboxes in a browser", "rook", 8, 9, "inboxes warmup"],
  ["s6", "Answer a price question", "otto", 4, 7, "quotes seats"],
  ["s7", "Time a web page", "rook", 4, 11, "speed site"],
  ["s8", "Make the monthly invoices", "mira", 10, 3, "billing"],
  ["s9", "Write a daily summary for a teammate", "sage", 3, 6, "report"],
];
const SKILLS: Item[] = SKILL_ROWS.map((s) => ({
  k: "skill",
  id: s[0],
  name: s[1],
  who: s[2],
  m: s[3] * D,
  uses: s[4],
  kw: s[5],
  where: `Learned by ${AG[s[2]] ?? s[2]} ${s[3]} d ago, used ${s[4]} times`,
  shared: s[0] === "s1" || s[0] === "s2",
}));

const CALL_ROWS: Array<[string, string, string, string, number, string, string]> = [
  ["c1", "Coastline Dental demo", "With Ravi Shah, Tuesday 10:00", "mira", 0, "Tue 10:00", "demo clinic"],
  ["c2", "Lantern Hill Dental demo", "With Maya Ortega, Thursday 11:30", "mira", 0, "Thu 11:30", "demo clinic"],
  ["c3", "Tidewater Clinic price talk", "With Dana Kim, notes by Sage", "sage", 3 * D, "", "seats quote tidewater"],
  ["c4", "Harbor Family Dental intro", "With Tom Weller, notes by Sage", "sage", 2 * D, "", "intro clinic"],
  ["c5", "Juniper Smiles intro", "With Ana Ruiz, notes by Sage", "sage", 5 * D, "", "intro clinic"],
  ["c6", "Weekly check-in", "Jordan, Priya and Sam", "jordan", 4 * D, "", "team weekly"],
];
const CALLS: Item[] = CALL_ROWS.map((c) => ({ k: "calls", id: c[0], name: c[1], where: c[2], who: c[3], m: c[4], t: c[5], kw: c[6] }));

const MAIL_ROWS: Array<[string, string, string, string, number, string, string]> = [
  ["m1", "Contract for 40 seats", "From Dana Kim, Tidewater Clinic", "sage", 9 * D, "dana kim tidewater clinic", "contract signed attached seats"],
  ["m2", "Seats for next quarter", "From Dana Kim, Tidewater Clinic", "otto", 60, "dana kim tidewater clinic", "seats quote"],
  ["m3", "Booking link", "From Ravi Shah, Coastline Dental", "mira", 700, "ravi shah coastline dental", "calendar"],
  ["m4", "Invoice question", "From Tom Weller, Harbor Family Dental", "sage", 2 * D, "tom weller harbor family dental", "invoice"],
];
const MAIL: Item[] = MAIL_ROWS.map((x) => ({ k: "mail", id: x[0], name: x[1], where: x[2], who: x[3], m: x[4], from: x[5], kw: x[6] }));

const SESSION_ROWS: Array<[string, number, number, number]> = [
  ["northwind-site", 34, 7, 3],
  ["outreach-scripts", 33, 0, 20],
  ["billing-run", 11, 18, 2 * D],
  ["support-macros", 26, 0, 3 * D],
  ["trial-test", 15, 7, 5 * D],
  ["data-imports", 4, 15, 6 * D],
  ["landing-pages", 16, 0, 9 * D],
  ["infra-notes", 9, 6, 11 * D],
  ["scratch", 13, 0, 18 * D],
];
const SESSIONS: Item[] = SESSION_ROWS.map((s) => ({ k: "sessions", id: s[0], name: s[0], cc: s[1], cx: s[2], m: s[3], who: "", kw: "sessions history", where: `${s[1] + s[2]} sessions` }));

const TEMPLATE_ROWS: Array<[string, string, string, number, number, number, boolean, string]> = [
  ["t1", "Send the booking link when a reply is interested", "mira", 6, 0, 15, true, "Gmail and Google Calendar"],
  ["t2", "Remove bounced addresses every night", "rook", 11, 0, 15, true, "the Leads table"],
  ["t3", "Write the daily report at 17:00", "mira", 12, 0, 6, false, "every goal"],
  ["t4", "Watch Google reviews under 4 stars", "sage", 24, 1, 30, false, "the web"],
  ["t5", "Check rival prices every Monday", "rook", 3, 0, 8, false, "the web"],
  ["t6", "Summarise customer replies for a teammate", "sage", 9, 0, 12, false, "Gmail"],
];
const TEMPLATES: Item[] = TEMPLATE_ROWS.map((t) => ({
  k: "template",
  id: t[0],
  name: t[1],
  who: t[2],
  runs: t[3],
  fails: t[4],
  m: t[5] * D,
  exact: t[6],
  needs: t[7],
  kw: "template loop",
  where: `Ran ${t[3]} times, ${t[4]} failures, last ${t[5]} d ago`,
}));

const EMAIL_ROWS: Array<[string, string, string, number]> = [
  ["e1", "Demo confirmation", "mira", 3 * D],
  ["e2", "Reminder the day before", "mira", 3 * D],
  ["e3", "First answer, nurture 1", "sage", 6 * D],
  ["e4", "Newsletter, December", "sage", 8 * D],
  ["e5", "Invoice sent", "mira", 10 * D],
];
const EMAILS: Item[] = EMAIL_ROWS.map((x) => ({ k: "email", id: x[0], name: x[1], who: x[2], m: x[3], kw: "email design layout", where: "Email design" }));

const DOC_ROWS: Array<[string, string, string, string, number]> = [
  ["d1", "Service agreement", "client, start date, seats and price", "mira", 6],
  ["d2", "Mutual NDA", "client and date", "otto", 20],
  ["d3", "Order form", "client, plan and seats", "mira", 3],
  ["d4", "Statement of work", "client, scope, dates and fee", "mira", 15],
  ["d5", "Renewal notice", "client, renewal date and plan", "sage", 9],
  ["d6", "Offer letter", "name, role, start date and pay", "priya", 30],
];
const DOCS: Item[] = DOC_ROWS.map((d) => ({ k: "doc", id: d[0], name: d[1], blanks: d[2], who: d[3], m: d[4] * D, kw: "word template document", where: `Word template, fills ${d[2]}` }));

const TOUCH_ROWS: Array<[string, Touch["k"], string, string, string, string, number]> = [
  ["ab", "file", "pricing.md", "pricing.md", "Team and Business changed", "mira", 2],
  ["support", "running", "rr", "Reply reader", "Read 4 new replies", "sage", 4],
  ["calls", "data", "leads", "Leads", "87 dental clinics added", "sage", 6],
  ["web", "file", "home-copy.md", "home-copy.md", "Two notes for Priya", "otto", 12],
  ["calls", "running", "rw", "Reply watcher", "Tidewater Clinic wrote back", "otto", 33],
  ["calls", "file", "email-v3.md", "email-v3.md", "Version 3 waits for your OK", "mira", 38],
  ["ab", "running", "tc", "Trial counter", "B 212, A 194", "mira", 45],
  ["calls", "app", "outreach", "Outreach", "Two answers drafted in Replies", "otto", 52],
  ["inv", "file", "invoices-december.pdf", "invoices-december.pdf", "12 invoices ready", "mira", 66],
  ["support", "data", "customers", "Customers", "Three rows added from the inbox", "sage", 70],
  ["ads", "file", "ad-creatives-dec.pdf", "ad-creatives-dec.pdf", "6 new creatives added", "otto", 190],
  ["calls", "learn", "premium", "Premium Inboxes", "8 inboxes checked, all fine", "rook", 700],
  ["web", "running", "sp", "Speed check", "Home page 1.8 s", "rook", 470],
  ["ads", "running", "sc", "Spend check", "$208 yesterday, on budget", "otto", 400],
];
const TOUCH: Touch[] = TOUCH_ROWS.map((t) => ({ p: t[0], k: t[1], id: t[2], name: t[3], what: t[4], who: t[5], m: t[6] }));

export const INDEX: Index = {
  files: FILES,
  tables: TABLES,
  loops: LOOPS,
  apps: APPS,
  learned: LEARNED,
  vault: KEYS,
  skills: SKILLS,
  calls: CALLS,
  mail: MAIL,
  sessions: SESSIONS,
  templates: TEMPLATES,
  emails: EMAILS,
  docs: DOCS,
};

export const COUNTS: Counts = {
  space: "Northwind",
  files: 231,
  places: 5,
  tables: TABLES.length,
  loops: LOOPS.length,
  apps: APPS.length,
  learned: LEARNED.length,
  keys: KEYS.length,
  skills: SKILLS.length,
  conns: 3,
  calls: CALLS.length,
  sessions: SESSIONS.reduce((n, s) => n + (s.cc ?? 0) + (s.cx ?? 0), 0),
  folders: SESSIONS.length,
  templates: TEMPLATES.length,
  emails: EMAILS.length,
  docs: DOCS.length,
};

export const RECORDS = ["Dana Kim", "Ravi Shah", "Maya Ortega"];
const TOUCHED: Touched = { projects: PROJECTS, touched: TOUCH };

export const answers: Record<string, (input: unknown) => unknown> = {
  ...Object.fromEntries((Object.keys(INDEX) as KindId[]).map((k) => [`library.items.${k}`, () => INDEX[k]])),
  "library.files.total": () => COUNTS.files,
  "library.places": () => COUNTS.places,
  "library.conns": () => COUNTS.conns,
  "library.space": () => COUNTS.space,
  "library.touched": () => TOUCHED,
  "library.records": () => RECORDS,
};
/** What the harness and the tests use: the data surface's own answers are added so a table or the files opened inside the Library draw too, and every action answers `{ ok: true }`. */
export const sample: SampleSet = {
  ...dataSample,
  ...answers,
  ...Object.fromEntries(["library.share-skill", "library.use-template", "library.import-sessions", "library.fill"].map((a) => [a, () => ({ ok: true })])),
};
