// The prototype's sample data, answering every query. Friday 12 December 2026, about 13:45.
// Prices: Starter $9, Team $29 (was $25), Business $59 (was $49).
import { GOOGLE_FILES } from "./sample-google.ts";
import { PICTURE_FILES, pictureBytes } from "./sample-picture.ts";
import { rosterBytes, rosterFile } from "./sample-sheet.ts";
import { officeBytes, officeFiles } from "./sample-office.ts";
import { DataError } from "../provider/types.ts";
import type { SampleSet } from "../provider/types.ts";
import { signSample } from "../sign/sample.ts";
import { sample as shareSample } from "../share/sample.ts";
import type { Ad, Block, CanvasKit, CanvasPage, Cell, DocxPara, MediaLine, SheetTab, Slide, Version, ViewFile } from "./types.ts";

/* ---------- versions, newest first: [who, ago, note, today, lvl] ---------- */
type VTop = [string, string, string, 0 | 1, number?];
const V = (top: VTop[], total: number): Version[] => {
  const out: VTop[] = top.slice();
  const days = ["Thu 4 Dec", "Wed 3 Dec", "Tue 2 Dec", "Mon 1 Dec", "Fri 28 Nov", "Thu 27 Nov", "Wed 26 Nov", "Tue 25 Nov", "Mon 24 Nov", "Fri 21 Nov"];
  let i = 0;
  while (out.length < total - 1) {
    out.push(["jordan", days[i % 10] as string, "Small edit", 0]);
    i++;
  }
  out.push(["jordan", "Mon 17 Nov", "First version", 0]);
  return out.map((v, k) => ({ n: total - k, who: v[0], ago: v[1], note: v[2], today: !!v[3], ...(v[4] ? { lvl: v[4] } : {}) }));
};

const pricingBlocks = (t: number, b: number): Block[] => [
  ["h1", "Plans and prices"],
  ["p", "Starter is $9 a seat a month. For one person who wants to try it."],
  ["p", `Team is $${t} a seat a month${t === 29 ? " (was $25)" : ""}. For teams of up to 50, with shared rooms.`],
  ["p", `Business is $${b} a seat a month${b === 59 ? " (was $49)" : ""}. For 50 or more, with single sign-on and a named contact.`],
  ["p", "Every plan has 14 days free and no card. Paying by the year takes 10% off."],
];

const INV: [string, number][] = [
  ["Tidewater Clinic", 2360], ["Cedar Park Dental", 348], ["Cedar Park Dental", 348], ["Northfield Dental", 580], ["Harbor Family Dental", 174], ["Juniper Smiles", 1475],
  ["Oakridge Dental", 696], ["Westbrook Dental", 1770], ["Copperfield Dental", 4130], ["Eastgate Dental", 2065], ["Larkspur Smiles", 522], ["Hawthorn Dental", 3952],
];
const INV_TOTAL = INV.reduce((a, b) => a + b[1], 0);

const PROPOSAL: DocxPara[][] = [
  [
    { tag: "h1", text: "Proposal for Tidewater Clinic" },
    { tag: "p", text: "Prepared for Dana Kim by Jordan Lee, Northwind. 10 December 2026." },
    { tag: "h2", text: "What we will do" },
    { tag: "p", text: "Northwind will set up front desk agents for 40 seats on the Business plan, starting on 1 January.", note: { agent: "mira", text: "Same start date as the agreement sent on 8 December." } },
    { tag: "h2", text: "What it costs" },
    { tag: "p", text: "Business is $59 a seat a month. For 40 seats that is $2,360 a month, or $28,320 a year.", note: { agent: "mira", text: "40 times $59 is $2,360. Times 12 is $28,320." } },
    { tag: "p", text: "Paying by the year takes 10% off, so $25,488.", note: { agent: "mira", text: "$28,320 less 10% is $25,488." } },
  ],
  [
    { tag: "h2", text: "Terms" },
    { tag: "p", text: "The agreement runs for one year. Either side can end it with {{1}} notice.", note: { agent: "otto", text: "This is section 6 of the agreement, the exit clause." } },
    { tag: "p", text: "Data stays in the United States and is never copied to another region." },
    { tag: "h2", text: "Next step" },
    { tag: "p", text: "Sign the agreement and we begin on 1 January. Jordan joins the first week of calls himself." },
  ],
];
const SLIDES: Slide[] = [
  { t: "Tidewater Clinic", b: ["A front desk that runs itself.", "40 seats from 1 January."], title: 1, note: "Open with the clinic’s own numbers, not ours." },
  { t: "What changes for the front desk", b: ["The mail is answered the same day", "Calls are booked without a back and forth", "You see only what needs you"], note: "Dana said they take about forty calls a day." },
  { t: "Plans and price", b: ["Starter $9", "Team $29", "Business {{1}}"], note: "Say that Business is the plan with single sign-on." },
  { t: "What it costs", b: ["40 seats on Business", "$2,360 a month", "$28,320 a year, 10% off if paid yearly"], note: "Give the yearly figure only if she asks." },
  { t: "How we start", b: ["1 January", "Sign the agreement", "Jordan joins the first week of calls"], note: "End on the date, not on a question." },
  { t: "Questions", b: ["Dana Kim, Tidewater Clinic"], title: 1, note: "Leave this slide up while she asks." },
];
const CALL: MediaLine[] = [
  [0, "Jordan", "Thanks for making time, {{1}}. I want to show you how the front desk would run."], [22, "Reena", "We get about forty calls a day, and half are people asking the same three things."],
  [51, "Jordan", "Then the agent answers those and books the rest straight into the calendar."], [78, "Reena", "What happens when it does not know?"],
  [112, "Jordan", "It stops, says what it could not do, and brings it to you. Nothing goes out guessed."], [134, "Reena", "And the price for the whole team?"],
  [150, "Jordan", "Team is $29 a seat a month. For your 14 people that is $406."], [185, "Reena", "Is there a trial?"], [200, "Jordan", "Fourteen days, no card. We can start on Monday."],
  [250, "Reena", "Good. Send me the agreement and I will take it to our owner."],
];
const VM: MediaLine[] = [
  [0, "", "Hi Jordan, it is Dana at Tidewater."], [6, "", "Thank you for the agreement. We agree with all of it except {{1}}."],
  [17, "", "We need thirty days notice, not ninety."], [26, "", "Please call me back before Friday. Thanks."],
];
const CODE = [
  "// Checks that every page shows the prices in pricing.md.", "// Run it after any price change.", "",
  "const PRICES = { starter: 9, team: {{1}}, business: 59 };", "", "const PLACES = [", "  'Pricing page',", "  'Home page plans strip',", "  'Compare page',", "  'Signup plan step',", "  'Help: billing',", "  'Invoice footer',", "];", "",
  "async function readPrice(place, plan) {", "  const page = await open(place);", "  return Number(page.find(plan).text.replace('$', ''));", "}", "",
  "for (const place of PLACES) {", "  for (const plan of Object.keys(PRICES)) {", "    const seen = await readPrice(place, plan);", "    if (seen !== PRICES[plan]) {", "      console.log(place + ': ' + plan + ' says $' + seen);", "    }", "  }", "}",
];
const REDIR: [string, string, number, string][] = [
  ["/pricing-old", "/pricing", 301, "Renamed in October"], ["/plans", "/pricing", 301, ""], ["/signup-v1", "/signup", 301, ""], ["/features/mail", "/product/mail", 301, ""],
  ["/features/calls", "/product/calls", 301, ""], ["/features/files", "/product/files", 301, ""], ["/blog/launch", "/blog/we-launched", 301, ""], ["/blog/2025-recap", "/blog/year-in-review-2025", 301, ""],
  ["/help/billing-faq", "{{1}}", 301, "Moved with the help pages"], ["/about-us", "/about", 301, ""], ["/careers/engineer", "/careers", 302, "Role closed, kept for a month"], ["/download", "/get", 301, ""],
  ["/changelog-old", "/changelog", 301, ""], ["/docs/start", "/docs/getting-started", 301, ""], ["/docs/api-v1", "/docs/api", 301, ""], ["/demo", "/book-a-demo", 301, ""], ["/partners", "/about", 302, "Under review"],
  ["/terms-2024", "/terms", 301, ""], ["/privacy-2024", "/privacy", 301, ""], ["/press-kit", "/press", 301, ""], ["/status-page", "https://status.example", 302, ""], ["/newsletter", "/subscribe", 301, ""],
  ["/compare/old", "/compare", 301, ""], ["/team", "/about", 301, ""], ["/jobs", "/careers", 301, ""],
];

const money = (n: number): string => "$" + Math.round(n).toLocaleString("en-US");
const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const M6 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const plansTabs = (business: number): SheetTab[] => {
  const pd: Record<string, { p: number; s0: number; step: number }> = { Starter: { p: 9, s0: 300, step: 10 }, Team: { p: 29, s0: 180, step: 8 }, Business: { p: business, s0: 90, step: 5 } };
  const names = Object.keys(pd);
  const at = (k: string, m: number): number => (pd[k] as { s0: number; step: number }).s0 + (pd[k] as { step: number }).step * m;
  const P = (k: string): number => (pd[k] as { p: number }).p;
  const S0 = (k: string): number => (pd[k] as { s0: number }).s0;
  const plans: SheetTab = {
    name: "Plans", head: ["Plan", "Price a seat", "Seats in January", "Monthly in January"],
    rows: names
      .map((k): Cell[] => [
        { v: k, f: "Typed. The name of the plan." },
        { v: k === "Business" ? "{{1}}" : "$" + P(k), f: "Typed. The price of a seat a month, from pricing.md." + (k === "Business" && business === 49 ? " Mira thinks it is out of date." : "") },
        { v: num(S0(k)), f: `Taken from the Seats sheet, January, ${k}.` },
        { v: money(P(k) * S0(k)), f: `Price times seats: ${S0(k)} times $${P(k)}, which is ${money(P(k) * S0(k))}.` },
      ])
      .concat([[
        { v: "Total", f: "A label." }, { v: "", f: "" },
        { v: num(names.reduce((a, k) => a + S0(k), 0)), f: "The seats of the three plans added up: " + names.map((k) => S0(k)).join(" plus ") + "." },
        { v: money(names.reduce((a, k) => a + S0(k) * P(k), 0)), f: "The three monthly amounts added up: " + names.map((k) => money(S0(k) * P(k))).join(" plus ") + "." },
      ]]),
  };
  const seats: SheetTab = {
    name: "Seats", head: ["Plan"].concat(M6),
    rows: names
      .map((k): Cell[] => [{ v: k, f: "Typed. The name of the plan." } as Cell].concat(M6.map((_, m) => ({ v: num(at(k, m)), f: m === 0 ? "Typed. Where the forecast starts: a guess, not a count of real seats." : `Last month’s seats plus ${(pd[k] as { step: number }).step}. ${k} is forecast to grow by ${(pd[k] as { step: number }).step} seats a month.` }))))
      .concat([[{ v: "Total", f: "A label." } as Cell].concat(M6.map((_, m) => ({ v: num(names.reduce((a, k) => a + at(k, m), 0)), f: "The seats of the three plans added up for this month." })))]),
  };
  const rev: SheetTab = {
    name: "Revenue", head: ["Plan"].concat(M6),
    rows: names
      .map((k): Cell[] => [{ v: k, f: "Typed. The name of the plan." } as Cell].concat(M6.map((_, m) => ({ v: money(at(k, m) * P(k)), f: `Seats this month times the price: ${at(k, m)} times $${P(k)}, which is ${money(at(k, m) * P(k))}.` }))))
      .concat([[{ v: "Total", f: "A label." } as Cell].concat(M6.map((_, m) => ({ v: money(names.reduce((a, k) => a + at(k, m) * P(k), 0)), f: "The three plans added up for this month." })))]),
  };
  return [plans, seats, rev];
};

const heroSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" width="1600" height="1000"><rect width="1600" height="1000" fill="#D9E4EA"/><circle cx="1180" cy="300" r="120" fill="#EFC77A"/>
<path d="M0 560C220 500 380 600 600 560S980 500 1200 560 1480 600 1600 560V1000H0z" fill="#8FB1B5"/><path d="M0 640C260 590 420 680 700 640S1100 590 1330 650 1520 690 1600 650V1000H0z" fill="#5F8F96"/>
<path d="M0 760C300 720 520 800 820 760S1260 720 1600 780V1000H0z" fill="#E6D8BC"/><path d="M360 560l90-190 90 190z" fill="#F7F4EC"/><path d="M470 560l70-130 70 130z" fill="#EAE4D6"/><rect x="330" y="560" width="300" height="14" rx="7" fill="#33474D"/>
<path d="M900 540l60-120 60 120z" fill="#F7F4EC"/><rect x="880" y="540" width="180" height="10" rx="5" fill="#33474D"/></svg>`;

const mk = (id: string, o: Omit<ViewFile, "id" | "sg"> & { sg?: ViewFile["sg"] }): ViewFile => ({ id, sg: [], ...o });

export const FILES: Record<string, ViewFile> = {
  ...GOOGLE_FILES,
  ...PICTURE_FILES,
  pricing: mk("pricing", {
    name: "pricing.md", kind: "doc", size: "2 KB", place: "Website", pid: "website",
    vers: V([["mira", "12 min ago", "Listed the six places that show the prices", 1, 3], ["mira", "1 h ago", "Business is now $59", 1, 3], ["mira", "3 h ago", "Team is now $29", 1, 2]], 4),
    sg: [
      { n: 1, agent: "mira", from: "$25", to: "$29", why: "The home page plans strip still says Team $25. The price is $29." },
      { n: 2, agent: "mira", from: "$49", to: "$59", why: "The invoice footer still says Business $49. The price is $59." },
    ],
    blocksAt: { 1: pricingBlocks(25, 49), 2: pricingBlocks(29, 49), 3: pricingBlocks(29, 59) },
    places: [
      ["Pricing page", "Starter $9, Team $29, Business $59"], ["Home page plans strip", "Starter $9, Team {{1}}, Business $59"], ["Compare page", "Starter $9, Team $29, Business $59"],
      ["Signup plan step", "Starter $9, Team $29, Business $59"], ["Help: billing", "Starter $9, Team $29, Business $59"], ["Invoice footer", "Starter $9, Team $29, Business {{2}}"],
    ],
  }),
  copy: mk("copy", {
    name: "home-copy.md", kind: "doc", size: "6 KB", place: "Website", pid: "website",
    vers: V([["otto", "12 min ago", "Shortened the hero line", 1], ["otto", "2 h ago", "Added the Friday numbers", 1], ["jordan", "Yesterday", "Rewrote the closing line", 0]], 7),
    sg: [
      { n: 1, agent: "mira", from: "$25", to: "$29", why: "The plans strip says Team $25. The price is $29." },
      { n: 2, agent: "mira", from: "Start your trial.", to: "Start free for 14 days. No card.", why: "The last line does not say what the trial is. Every plan has 14 days and no card." },
    ],
    blocks: [
      ["h1", "Home page copy"], ["h2", "Top of the page"], ["p", "Run your practice from one room."],
      ["p", "Agents answer the mail, book the calls and keep the books. You see only what needs you."],
      ["h2", "Plans strip"], ["p", "Starter $9, Team {{1}}, Business $59 a seat a month. 14 days free, no card."],
      ["h2", "Proof"], ["p", "On a normal Friday 38 messages arrive and 4 need you. The agent handles the other 34."],
      ["h2", "Last line"], ["p", "{{2}}"],
    ],
  }),
  replies: mk("replies", {
    name: "customer-replies.md", kind: "doc", size: "9 KB", place: "Support", pid: "support",
    vers: V([["mira", "40 min ago", "Added the answer about pausing a plan", 1]], 12),
    sg: [{ n: 1, agent: "mira", from: "$25", to: "$29", why: "The Team answer says $25 a seat. The price is $29, which makes 12 seats $348." }],
    blocks: [
      ["h1", "Customer replies"], ["h2", "How much is the Team plan?"], ["p", "Team is {{1}} a seat a month. Twelve seats is $348 a month."],
      ["h2", "Can I try it first?"], ["p", "Yes. Every plan has 14 days free and no card is needed."],
      ["h2", "Can I pause the plan?"], ["p", "Yes. Billing has a Pause button, and a pause can last up to 60 days."],
      ["h2", "Where is our data?"], ["p", "In the United States only. It is not copied to another region."],
    ],
  }),
  note: mk("note", {
    name: "price-change-note.md", kind: "doc", size: "1 KB", place: "Billing", pid: "billing",
    vers: V([["jordan", "Yesterday", "Wrote the note", 0]], 3),
    sg: [{ n: 1, agent: "mira", from: "", to: "Yearly plans keep today’s price until they renew.", why: "Customers on a yearly plan will ask. This sentence answers them." }],
    blocks: [
      ["h1", "Price change from 1 January"],
      ["p", "From 1 January, Team goes from $25 to $29 a seat a month and Business from $49 to $59. Starter stays at $9."],
      ["p", "Tidewater’s 40 Business seats go from $1,960 to $2,360 a month. {{1}}"],
      ["p", "Questions go to Jordan, who will answer within a day."],
    ],
  }),
  inv: mk("inv", {
    name: "invoices-december.pdf", kind: "pdf", size: "340 KB", place: "Billing", pid: "billing",
    vers: V([["otto", "2 days ago", "Added the 12 December run", 0]], 5),
    sg: [{ n: 1, agent: "mira", from: "$49", to: "$59", why: "The footer on every invoice says Business $49. The price is $59." }],
    lead: `13 pages: a summary and ${INV.length} invoices, ${money(INV_TOTAL)} in all.`,
    pdf: {
      title: "December invoices", sub: "Northwind, 1 to 31 December 2026", pages: 13, footer: "Starter $9, Team $29, Business {{1}} a seat a month.",
      invoices: INV.map((r, i) => ({ client: r[0], amount: r[1], line: i === 0 ? "40 seats on the Business plan, $59 a seat" : i === 1 || i === 2 ? "Team plan, 12 seats, charged 1 December" : "Monthly subscription, December" })),
    },
  }),
  redirect: mk("redirect", {
    name: "redirect-map.csv", kind: "sheet", size: "14 KB", place: "Website", pid: "website",
    vers: V([["otto", "3 h ago", "Added the help pages", 1]], 9),
    sg: [{ n: 1, agent: "mira", from: "/help/billing-old", to: "/help/billing", why: "Row 10 sends people to a page that no longer exists, so they land on a 404. The page is /help/billing." }],
    sheet: {
      tabs: [{
        name: "redirect-map", head: ["Old address", "New address", "Code", "Note"],
        rows: REDIR.map((r) => [
          { v: r[0], f: "Typed. The address people used to visit." }, { v: r[1], f: "Typed. Where they land now." },
          { v: String(r[2]), f: `Typed. ${r[2] === 301 ? "301 tells browsers and search engines this page moved for good." : "302 tells browsers this page moved for now."}` },
          { v: r[3], f: "Typed. A note for whoever reads this next." },
        ]),
      }],
    },
  }),
  plans27: mk("plans27", {
    name: "plans-2027.xlsx", kind: "sheet", size: "38 KB", place: "Billing", pid: "billing",
    vers: V([["jordan", "Yesterday", "Set the 2027 seat forecast", 0]], 6),
    sg: [{ n: 1, agent: "mira", from: "$49", to: "$59", why: "Plans B4 still has Business at $49. At $59 January’s monthly total is $13,230, not $12,330." }],
    sheet: { tabs: plansTabs(49), accepted: plansTabs(59) },
  }),
  hero: mk("hero", {
    name: "hero-1.png", kind: "image", size: "412 KB", place: "Website", pid: "website",
    vers: V([["otto", "1 day ago", "Replaced the sky", 0]], 3),
    sg: [{ n: 1, agent: "otto", crop: 1, why: "The home page shows this at 16 by 9. Crop 50 pixels off the top and bottom?" }],
    image: { src: "data:image/svg+xml;utf8," + encodeURIComponent(heroSvg), w: 1600, h: 1000, crop: { y: 50, h: 900 } },
  }),
  proposal: mk("proposal", {
    name: "proposal-tidewater.docx", kind: "docx", size: "96 KB", place: "Calls", pid: "calls",
    vers: V([["mira", "25 min ago", "Added the yearly figure", 1], ["jordan", "Wed 10 Dec", "Wrote the proposal", 0]], 6),
    sg: [{ n: 1, agent: "mira", from: "90 days", to: "30 days", why: "Dana asked for 30 days in her mail this morning. The proposal still says 90 days." }],
    docx: PROPOSAL,
  }),
  pitch: mk("pitch", {
    name: "pitch-tidewater.pptx", kind: "pptx", size: "2.4 MB", place: "Calls", pid: "calls",
    vers: V([["otto", "1 h ago", "Fixed the cost slide", 1], ["jordan", "Wed 10 Dec", "First version", 0]], 4),
    sg: [{ n: 1, agent: "mira", from: "$49", to: "$59", why: "Slide 3 shows Business at $49. The price is $59, as slide 4 says." }],
    slides: SLIDES,
  }),
  democall: mk("democall", {
    name: "demo-call-coastline.mp4", kind: "video", size: "48 MB", place: "Calls", pid: "calls",
    vers: V([["otto", "Tue 9 Dec", "Added the transcript", 0]], 2),
    sg: [{ n: 1, agent: "otto", from: "Rina", to: "Reena", why: "The transcript spells her name Rina in the first line. Everywhere else it is Reena." }],
    lead: "A call with Coastline Dental, 05:30 long. Press a line to jump there.",
    media: { len: 330, start: 134, lines: CALL, names: ["Jordan", "Reena Shah, Coastline Dental"] },
  }),
  voicemail: mk("voicemail", {
    name: "voicemail-dana.m4a", kind: "audio", size: "612 KB", place: "Calls", pid: "calls",
    vers: V([["mira", "3 h ago", "Wrote the transcript", 1]], 2),
    sg: [{ n: 1, agent: "mira", from: "section sixteen", to: "section six", why: "The agreement has no section sixteen. Dana’s mail says section six, the exit clause." }],
    lead: "A voicemail from Dana Kim, 00:38 long. Press a line to jump there.",
    media: { len: 38, start: 12, lines: VM },
  }),
  checkprices: mk("checkprices", {
    name: "check-prices.js", kind: "code", size: "3 KB", place: "Billing", pid: "billing", edit: { text: "const price = 49;\nconsole.log(price);\n", base: 3 },
    vers: V([["mira", "5 h ago", "Added the invoice footer", 1]], 5),
    sg: [{ n: 1, agent: "mira", from: "25", to: "29", why: "The check still expects Team at 25, so it would call the right pages wrong." }],
    lead: "It checks the six places that show a price.",
    code: CODE,
  }),
  landing: mk("landing", {
    name: "landing.html", kind: "html", size: "1 KB", place: "Website", pid: "website",
    vers: V([["otto", "1 day ago", "Drafted the page", 0]], 2),
    html: { srcdoc: "<!doctype html><title>Landing</title><h1>Run your practice from one room.</h1><p>Starter $9, Team $29, Business $59.</p>" },
  }),
  ...Object.fromEntries(["waiting", "signed", "hostile"].map((x) => [`agreement-${x}`, mk(`agreement-${x}`, { name: "agreement.pdf", kind: "pdf", size: "120 KB", place: "Calls", pid: "calls", vers: V([["jordan", "Wed 10 Dec", "Saved the final text", 0]], 2), lead: "" })])),
  hostile: mk("hostile", {
    name: '<img src=x onerror="window.__pwn=1">.md', kind: "doc", size: "1 KB", place: "<b>Website</b>", pid: "website",
    vers: V([["mira", "1 h ago", '<script>window.__pwn=1</script>', 1]], 2),
    blocks: [["h1", "<img src=x onerror=window.__pwn=1>"], ["p", "<script>window.__pwn=1</script>"]],
  }),
  archive: mk("archive", { name: "archive-2026.zip", kind: "other", size: "48 MB", place: "Files", pid: "files", other: { what: "a zip file", google: false }, vers: V([["jordan", "3 weeks ago", "Saved the year", 0]], 2) }),
};

/* ---------- the canvas ---------- */
const HOURS = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 3, 1, 1, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
const ADS: Ad[] = [
  { id: "a1", n: "Fewer no-shows, video", cpl: 34, st: "Winning", video: 1, art: "cal", leads: 12, head: "Fewer no-shows at your clinic", why: "Winning. The first line names a problem every clinic knows.", spent: 74, body: "A text reminder fills most of the chairs that go empty each week. Watch it in 20 seconds." },
  { id: "a2", n: "Front desk, video", cpl: 38, st: "Winning", video: 1, art: "desk", leads: 9, head: "Your front desk, with 5 fewer calls a day", why: "Winning. It reaches office managers, who answer fastest.", spent: 58, body: "See how a dental front desk stops chasing confirmations by phone." },
  { id: "a3", n: "Quiet chairs, video", cpl: 47, st: "Testing", video: 1, art: "chairs", leads: 5, head: "Empty chairs cost more than you think", why: "Testing. Close to the winners; Otto gives it three more days.", spent: 30, body: "Four missed visits a week add up to a month of rent." },
  { id: "a4", n: "Front desk, image", cpl: 58, st: "Testing", video: 0, art: "desk", leads: 5, head: "Fewer calls at the front desk", why: "Testing. Kept only to measure the gap with its video twin.", spent: 28, body: "A reminder that goes out on its own." },
  { id: "a5", n: "Reminder text, image", cpl: 61, st: "Testing", video: 0, art: "phone", leads: 5, head: "Text them before they forget", why: "Testing. Paused on Monday if it stays above $60.", spent: 22, body: "Reminders by text cut missed visits for dental clinics." },
  { id: "a6", n: "Waiting room, image", cpl: 79, st: "Paused", video: 0, art: "wait", leads: 2, head: "A full waiting room, an empty schedule", why: "Paused on Tuesday. The same photo ran for 12 days and its cost rose from $55 to $79.", spent: 0, body: "Fix the gap between who shows up and who books." },
];

const PAGES: Record<string, CanvasPage> = {
  calls: {
    id: "calls", by: "mira", name: "Mira", title: "Book 10 demo calls",
    blocks: {
      calls: { t: "number", w: 4, title: "Calls booked", src: "Leads", open: ["goalmod", "plan"], d: { n: 3, of: 10, words: "of 10 calls booked", day: "Day 12 of 62. Ends 31 January.", pace: "At this pace, 10 by about 22 January." } },
      replies: { t: "line", w: 8, title: "Replies a day", src: "Leads", d: { vals: [0, 0, 1, 1, 2, 1, 3, 2, 2, 3, 2, 2], unit: "replies", marks: [[6, "All sends moved to subject A"], [8, "List moved to dental clinics"]] } },
      pipeline: { t: "board", w: 12, title: "Where the 240 are now", src: "Leads", open: ["app", "outreach"], d: { cols: [["No reply yet", 221], ["Replied", 7], ["Interested", 3], ["Booked", 3], ["Not now", 6]] } },
      rate: { t: "bars", w: 4, title: "Reply rate by email", src: "Instantly", open: ["app", "outreach"], d: { rows: [["Subject A", 7.1], ["Subject B", 3.2], ["Version 2", 2.0]], fmt: "%" } },
      places: { t: "places", w: 4, title: "Where replies come from", src: "Leads", open: ["app", "outreach"], d: { rows: [["Austin", 6, 20, 72], ["Denver", 4, 30, 50], ["Portland", 3, 9, 22], ["Tampa", 3, 76, 84], ["Columbus", 3, 76, 36]] } },
      next: { t: "list", w: 4, title: "Next calls", src: "Google Calendar", open: ["app", "outreach"], d: { rows: [["Coastline Dental", "Tue 10:00"], ["Larkspur Dental Studio", "Wed 09:30"], ["Driftwood Dental", "Thu 14:00"]] } },
      note: { t: "text", w: 12, title: "Mira’s note", src: "Mira", by: "mira", open: ["ledger", "lessons"], d: { lines: ["Dental clinics reply three times as often as gyms.", "Version 3 is ready and waits for your OK."], link: ["What Mira learned", "ledger", "lessons"] } },
      hours: { t: "bars", w: 12, title: "Replies by hour", src: "Instantly", open: ["app", "outreach"], d: { cols: HOURS, sub: "10 of 19 replies came between 9 and 11." } },
    },
    views: { jordan: ["calls", "replies", "pipeline", "rate", "places", "next", "note"] },
    pool: { "calls|jordan": ["hours"] },
  },
  ads: {
    id: "ads", by: "otto", name: "Otto", title: "Cost per lead under $40 on Meta", ads: ADS,
    request: "Give me a workspace for my Meta campaigns: spend, performance, creative previews, experiments, and decisions that need me. Nothing else.",
    names: { jordan: "Your view", priya: "Priya’s view", sam: "Sam’s view" },
    blocks: {
      spend: { t: "number", w: 4, title: "Spend", src: "Meta", open: ["agent", "otto"], kw: "spend|budget|money", d: { big: "$212", words: "yesterday, limit $250", frac: 212 / 250, pace: "On budget today." } },
      cpl: { t: "line", w: 8, title: "Cost per lead", src: "Meta", kw: "cost|performance|lead", aside: "$52 today, target $40", d: { vals: [71, 70, 68, 66, 63, 60, 58, 55, 52], lo: 37, hi: 74, target: 40, tl: "$40", pre: "$", first: "$71", marks: [[3, "Moved $40 a day to video"], [6, "Paused 2 tired ads"], [8, "6 new creatives"]] } },
      creatives: { t: "cards", w: 12, title: "Creatives", src: "Meta", kw: "creative|preview|ads?\\b", aside: "2 winning, 3 testing, 1 paused", d: { size: "sm" } },
      exp: { t: "table", w: 8, title: "Experiments", src: "Otto", open: ["ledger", "lessons"], kw: "experiment|test", d: { cols: ["Test", "What it showed"], left: 1, rows: [["Video against image", "Video wins, $38 against $74"], ["Morning against evening", "Mornings cost a third less"], ["“Dental” in the first line", "Doubles the click rate"]] } },
      needs: { t: "list", w: 4, title: "Needs you", src: "Otto", kw: "decision|attention|needs", by: "otto", d: { ask: { q: "Raise the daily limit to $300? Two winners are capped.", go: "Decide", yes: "Raise to $300", no: "Keep $250", yesDone: "Raised to $300. Otto uses it from today.", noDone: "Kept at $250. Otto will ask again next week." } } },
      creativesL: { t: "cards", w: 12, title: "Creatives", src: "Meta", kw: "creative|preview|ads?\\b", aside: "2 winning, 3 testing, 1 paused", d: { size: "lg" } },
      click: { t: "bars", w: 6, title: "Clicks by first line", src: "Meta", kw: "click|first line", d: { rows: [["Starts with “dental”", 2.1], ["Starts with a question", 1.2], ["Starts with a number", 1.0], ["Starts with the brand", 0.8]], fmt: "%", lw: "10.5em" } },
      learned: { t: "text", w: 6, title: "What Otto learned", src: "Otto", open: ["ledger", "lessons"], kw: "learn|lesson", small: 1, d: { lines: ["Video beats images two to one.", "Mornings cost a third less.", "“Dental” in the first line doubles the click rate."], link: ["All lessons", "ledger", "lessons"] } },
      week: { t: "timeline", w: 12, title: "This week", src: "Otto", open: ["agent", "otto"], kw: "week|timeline|happened", d: { rows: [["Tue", "Paused Waiting room, image after 12 days of the same photo"], ["Wed", "Video beat images two to one, so the budget moved to video"], ["Thu", "Two leads were not clinics. Sage told Otto which ad they came from"], ["Today", "Otto is writing 6 new creatives from the two winners"]] } },
    },
    views: { jordan: ["spend", "cpl", "creatives", "exp", "needs"], priya: ["creativesL", "click", "learned", "week"] },
    pool: {},
  },
};

const KIT: CanvasKit = {
  kit: [
    ["number", "Number", "One figure that matters, and how far it has come."], ["line", "Line", "A number over time, with marks where something changed."],
    ["bars", "Bars", "A few amounts side by side, or one amount by hour."], ["table", "Table", "Rows and columns, a few at a time."], ["board", "Board", "Where things stand, as counts in order."],
    ["list", "List", "The next few things, one line each."], ["cards", "Cards", "A handful of items that each need a few words."], ["places", "Places", "Where things come from, as dots sized by count."],
    ["timeline", "Timeline", "What happened, and when, in order."], ["text", "Text", "A short note from the agent, in its own words."], ["media", "Media", "A picture or a drawing of something made."], ["action", "Action", "One button that starts work."],
  ],
  rules: [
    "A page is twelve columns wide.", "A block is 3, 4, 6, 8 or 12 columns wide, and a row holds at most three blocks.", "Every block has a title of four words or fewer, and says where its data comes from.",
    "Outcomes are ink. Activity is grey.", "Numbers line up, in the same figures, on the right.", "One accent colour on the whole page.", "Nothing is there only to decorate.",
  ],
  ads: ADS,
  samples: {
    number: { t: "number", w: 4, title: "Calls booked", src: "Leads", d: { n: 3, of: 10, words: "of 10 booked", day: "Day 12 of 62.", pace: "On pace for January." } },
    line: { t: "line", w: 8, title: "Replies a day", src: "Leads", aside: "12 in 7 days", d: { vals: [0, 1, 1, 2, 1, 3, 2], marks: [[5, "Moved to subject A"]] } },
    bars: { t: "bars", w: 4, title: "Reply rate", src: "Instantly", d: { rows: [["Subject A", 7.1], ["Subject B", 3.2], ["Version 2", 2.0]] } },
    table: { t: "table", w: 8, title: "Tests", src: "Otto", d: { cols: ["Test", "Result"], rows: [["Video, image", "$38, $74"], ["Morning, evening", "Mornings"], ["First line", "Doubled"]] } },
    board: { t: "board", w: 12, title: "Where the 240 are now", src: "Leads", d: { cols: [["No reply yet", 221], ["Replied", 10], ["Booked", 3], ["Not now", 6]] } },
    list: { t: "list", w: 4, title: "Next calls", src: "Calendar", d: { rows: [["Coastline Dental", "Tue 10:00"], ["Larkspur Dental", "Wed 09:30"], ["Driftwood Dental", "Thu 14:00"]] } },
    cards: { t: "cards", w: 8, title: "Creatives", src: "Meta", d: { size: "sm", n: 3 } },
    places: { t: "places", w: 4, title: "Where from", src: "Leads", d: { rows: [["Austin", 6, 30, 72], ["Portland", 3, 10, 22], ["Tampa", 3, 80, 84]] } },
    timeline: { t: "timeline", w: 8, title: "This week", src: "Otto", d: { rows: [["Tue", "Paused a tired ad"], ["Wed", "Video beat images"], ["Today", "Writing six new ads"]] } },
    text: { t: "text", w: 8, title: "Note", src: "Mira", d: { lines: ["Dental clinics reply three times as often as gyms.", "Version 3 waits for your OK."] } },
    media: { t: "media", w: 4, title: "Email, version 3", src: "Files", d: { cap: "Version 3, ready" } },
    action: { t: "action", w: 4, title: "Send", src: "Instantly", d: { label: "Send version 3", done: "Sent", sub: "To 120 dental clinics." } },
  },
};

const ok = (): { ok: true } => ({ ok: true });

/** What the harness and the tests use: every query, and every action answering `{ ok: true }`. */
/** A published page two agents have worked on. A test moves `__pageAt` to say a new version was saved. */
const pageAt = (): number => (globalThis as { __pageAt?: number }).__pageAt ?? Date.UTC(2026, 11, 12, 6, 40);
const livePage = (i: unknown): unknown => {
  const id = (i as { id?: string } | undefined)?.id ?? "sit_numbers";
  if (id === "sit_gone") return null;
  const at = pageAt();
  return {
    title: id === "sit_hostile" ? '<img src=x onerror="window.__pwn=1">' : "December numbers",
    url: id === "sit_badurl" ? "http://elsewhere.example/x/1" : `https://pages.example/x/${String(at).padStart(48, "0")}`,
    updatedAt: at,
    versions: [
      { n: 2, by: "agt_otto", byName: "Otto", model: "GPT-6 Codex", at, note: "Added the total row" },
      { n: 1, by: "agt_mira", byName: "Mira", model: "Sonnet 5.6", at: at - 3_600_000, note: id === "sit_hostile" ? "<script>window.__pwn=1</script>" : "First draft" },
    ],
  };
};

export const sample: SampleSet = {
  ...signSample,
  ...shareSample,
  // sit_new is a page still being published: it is not there the first two times it is asked for
  "page.open": (i) => {
    if ((i as { id: string }).id !== "sit_new") return livePage(i as never);
    const g = globalThis as { __pageAsked?: number };
    if ((g.__pageAsked = (g.__pageAsked ?? 0) + 1) <= 2) throw new DataError("There is no site by that name that you can see.", "resource.not_found");
    return livePage({ id: "sit_numbers" } as never);
  },
  "page.changed": () => ((globalThis as { __pageGone?: boolean }).__pageGone ? { gone: true } : { updatedAt: pageAt() }),
  "file.get": (i) => {
    const id = (i as { id?: string } | undefined)?.id ?? "pricing";
    if (id === "refused") throw new Error("There is no file called refused that you can see.");
    // the server answers, and not with the file: it is starting, or the file is in the Trash
    if (id === "paused") throw new DataError("The server is starting or paused for a moment.", "internal.unavailable");
    if (id === "denied") throw new DataError("You do not have access to this file.", "permission.no_grant");
    // the connection drops once, then holds
    if (id === "cut") {
      const g = globalThis as { __cutOnce?: boolean };
      if (!g.__cutOnce) {
        g.__cutOnce = true;
        throw new DataError("Couldn’t reach Vyre. Check your connection and try again.", "network");
      }
      return FILES["pricing"] ?? null;
    }
    // a test says somebody else saved: the file is then at their version
    const theirs = (globalThis as { __theirs?: { text: string; base: number } }).__theirs;
    if (id === "roster") return theirs ? rosterFile(theirs.text, theirs.base) : rosterFile();
    const file = officeFiles[id] ?? FILES[id === "other" ? "archive" : id] ?? null;
    return theirs && file?.edit ? { ...file, edit: theirs } : file;
  },
  "file.versions": (i) => FILES[(i as { id?: string } | undefined)?.id === "other" ? "archive" : ((i as { id?: string } | undefined)?.id ?? "pricing")]?.vers ?? null,
  "canvas.page": (i) => PAGES[(i as { id?: string } | undefined)?.id ?? "calls"] ?? null,
  "canvas.kit": () => KIT,
  "file.answer": {},
  "files.place.roots": { roots: [{ key: "personal", title: "Personal", folderId: "f_me", count: 0 }, { key: "shared", title: "Team papers", folderId: "f_team", count: 2 }] },
  "file.bytes": (i) => {
    const id = (i as { id?: string } | undefined)?.id ?? "";
    return id === "roster" ? rosterBytes() : id === "letter" || id === "slides" ? officeBytes() : pictureBytes(id);
  },
  "file.save": (i) => {
    const x = i as { text: string; acceptWarnings?: boolean };
    if (x.text.startsWith("WARN") && !x.acceptWarnings) throw new DataError("Not saved: that line looks wrong. Save again with the warnings accepted.", "validation.precondition_failed");
    return ok;
  },
  "file.write": (i) => {
    const theirs = (globalThis as { __theirs?: { base: number } }).__theirs;
    if (theirs && (i as { base: number }).base !== theirs.base) throw new DataError("The file changed since it was read.", "refused");
    return ok;
  },
  "file.say": { agentId: "agt_mira", name: "Mira", thread: "th_mira" },
  ...Object.fromEntries(["file.accept", "file.leave", "file.move", "file.rename", "file.restore", "file.undo", "canvas.decision", "canvas.make", "canvas.save", "canvas.start"].map((a) => [a, ok])),
};
