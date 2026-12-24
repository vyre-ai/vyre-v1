// The prototype's sample data (Northwind's apps, the Outreach build proposal, the Northwind website and the Outreach app as hosted pages).
// `sampleData()` answers every query and keeps each action in `log`. The build advances when `step()` is called, or every 1.1 s when `every` is given.
import type { SurfaceData } from "../surface.ts";
import type { SampleSet } from "../provider/types.ts";

/** This surface opens no stream: the live call arrives through `watch`. */
const unavailable: SurfaceData["stream"] = (_name, _input, on) => { on.state("unavailable"); return { send: () => undefined, close: () => undefined }; };
import { outreachSample } from "./outreach-sample.ts";
import type { Ack, AppCard, BuildPlan, Deploy, LogLine, Page, Queries, Site } from "./queries.ts";

const NAMES: Record<string, string> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
const card = (c: Omit<AppCard, "byName">): AppCard => ({ ...c, byName: NAMES[c.by] ?? c.by });

const APPS: AppCard[] = [
  card({ id: "outreach", live: true, name: "Outreach", by: "mira", for: "Book 10 demo calls with clinic owners", used: "Used 3 min ago", pic: "board" }),
  card({ id: "pricewatch", name: "Price watch", by: "rook", for: "Watches three rival price pages and tells you when one changes", used: "Used this morning", pic: "table" }),
  card({ id: "replies", name: "Customer replies", by: "sage", for: "Sorts every customer reply by what it needs", used: "Used yesterday", pic: "thread" }),
  card({ id: "invoices", name: "Invoice run", by: "mira", for: "Makes and sends the monthly invoices", used: "Used on 1 Dec", pic: "ledger" }),
  card({ id: "site", name: "Northwind website", by: "mira", for: "The public site, live at northwind.co", used: "Hosted by Vyre, last deployed today 11:20", pic: "site", host: true, addr: "northwind.co",
    log: [["Today 11:20", "Updated the pricing table"], ["Tue 9 Dec", "New headline on the home page"], ["Fri 5 Dec", "Added the demo request form"]] }),
  card({ id: "emails", name: "Email designs", by: "mira", for: "The mails the apps send: confirmation, nurture and newsletter", used: "Used today", pic: "email", host: true, addr: "Confirmation, Nurture, Newsletter",
    log: [["Today 10:40", "Changed the confirmation button to Add to my calendar"], ["Mon 8 Dec", "Wrote the nurture mail"], ["Mon 1 Dec", "Wrote the newsletter"]], logTitle: "The last three changes" }),
  card({ id: "form", name: "Demo request form", by: "sage", for: "Collects demo requests into Leads", used: "3 requests this week", pic: "form", host: true, addr: "northwind.co/demo",
    log: [["Today 09:12", "Request from Lantern Hill Dental"], ["Yesterday", "Request from Harbor Family Dental"], ["Mon 8 Dec", "Request from Westbrook Dental"]], logTitle: "The last three requests" }),
];

const PLAN: BuildPlan = {
  id: "outreach", name: "Outreach", sub: "An app for “Book 10 demo calls with clinic owners”, built on the Leads table, so every agent on the goal works from one place.",
  data: [["Uses ", { b: "Leads" }, " in Records, 318 rows"], ["Adds two fields: ", { b: "Step" }, " and ", { b: "Last touch" }]],
  screens: ["Pipeline", "Leads", "Replies", "Numbers"],
  logic: [["When a reply is interested, send the booking link and add the lead to Leads"], ["Every night, remove bounced addresses from the list"]],
  skill: [[{ b: "Run the outreach desk" }, ", so every agent knows how to read the board, answer a reply and what it may not do"]],
  note: "About 2 minutes. Nothing leaves Vyre.",
  steps: ["Making the table fields", "Drawing Pipeline", "Drawing Leads", "Drawing Replies", "Drawing Numbers", "Wiring the automations", "Writing the skill"],
};

const LOGS: (LogLine & { src: string; k: string })[] = [
  { d: "Today", t: "13:12", k: "note", src: "home page", x: "GET / answered in 41 ms" },
  { d: "Today", t: "11:21", k: "note", src: "deploy", x: "The 11:20 version went live and answered its first request" },
  { d: "Yesterday", t: "16:09", k: "note", src: "contact form", x: "The message from 16:02 was sent after the retry" },
  { d: "Yesterday", t: "16:02", k: "error", src: "contact form", x: "The mail service did not answer within 10 s. The message was kept for a retry", error: true },
  { d: "Yesterday", t: "09:48", k: "error", src: "contact form", x: "The mail service did not answer within 10 s. The message was kept for a retry", error: true },
  { d: "Yesterday", t: "09:31", k: "slow", src: "pricing page", x: "GET /pricing took 1.8 s, the image was not cached" },
  { d: "Tue 9 Dec", t: "16:41", k: "note", src: "deploy", x: "The 16:40 version went live" },
];
export function findLogs(q: string): LogLine[] {
  const t = q.toLowerCase(); if (!t.trim()) return [];
  let r = LOGS.slice();
  if (/error|fail|broke/.test(t)) r = r.filter((x) => x.k === "error");
  if (/slow/.test(t)) r = r.filter((x) => x.k === "slow");
  if (/contact|form/.test(t)) r = r.filter((x) => /contact/.test(x.src));
  if (/pricing/.test(t)) r = r.filter((x) => /pricing/.test(x.src));
  if (/deploy/.test(t)) r = r.filter((x) => x.src === "deploy");
  if (/yesterday/.test(t)) r = r.filter((x) => x.d === "Yesterday");
  if (/today/.test(t)) r = r.filter((x) => x.d === "Today");
  return r.map(({ d, t: tt, x, error }) => ({ d, t: tt, x, ...(error ? { error } : {}) }));
}

const LIVE: Page = { hero: "Text reminders that keep patients coming back.", price: false, btn: "Book a demo" };
const PREV: Page = { hero: "Fewer no-shows, without calling anyone.", price: true, btn: null };
const dep = (id: string, n: number, w: string, by: string, t: string): Deploy => ({ id, n, w, by, t });

export function changesOf(live: Page | null, pv: Page | null): Site["changes"] {
  if (!live || !pv) return [];
  const a: Site["changes"] = [];
  if (pv.hero !== live.hero) a.push({ k: "hero", name: "the hero line", from: live.hero, to: pv.hero });
  if (pv.price !== live.price) a.push({ k: "price", name: "the price strip", from: "Three prices, each “per seat”", to: "Each price reads “a seat, billed monthly” and Team is marked Most chosen" });
  if ((pv.btn ?? live.btn) !== live.btn) a.push({ k: "btn", name: "the button", from: String(live.btn), to: String(pv.btn) });
  return a;
}

const website = (): Site => ({
  id: "website", name: "Northwind website", addr: "northwind.co", kind: "site", by: "mira", byName: "Mira", upDays: 9, since: "on 3 Dec at 14:02", cur: "v14",
  deploys: [dep("v14", 14, "Wed 3 Dec, 14:02", "Mira", "Added the demo request form"), dep("v13", 13, "Mon 1 Dec, 16:20", "Mira", "Wrote a new headline and the three plans"), dep("v12", 12, "Fri 28 Nov, 11:05", "Sage", "Fixed the contact address in the footer"), dep("v11", 11, "Wed 26 Nov, 09:30", "Mira", "Published the first version")],
  live: { ...LIVE }, preview: { ...PREV }, previewAt: "12:05", changes: changesOf(LIVE, PREV), failed: null,
  visits: [["Today", "412 visits, 9 filled the form"], ["Yesterday", "388 visits, 7 filled the form"], ["Wed 10 Dec", "351 visits, 8 filled the form"], ["Tue 9 Dec", "366 visits, 6 filled the form"], ["Mon 8 Dec", "297 visits, 5 filled the form"]],
  visitsLine: "412 visits today, 9 filled the form.", logsLine: "It logged 214 lines today and 2 errors yesterday.", members: [],
  vars: [
    { n: "STRIPE_PUBLIC_KEY", secret: true, what: "Lets the price page take a card.", from: "your Stripe key", exp: 6 },
    { n: "MAIL_SERVICE_KEY", secret: true, what: "Sends the contact form.", from: "the mail key Mira made on 2 December", exp: 0 },
    { n: "CONTACT_FORM_TO", secret: false, what: "Where the contact form goes.", from: "", exp: 0, val: "hello@northwind.example" },
    { n: "ANALYTICS_ID", secret: false, what: "Counts visits.", from: "", exp: 0, val: "NW-7731" },
  ],
});
const outreach = (): Site => ({
  id: "outreach", name: "Outreach", addr: "outreach.northwind.app", kind: "app", by: "mira", byName: "Mira", upDays: 11, since: "3 min ago", cur: "v9",
  deploys: [dep("v9", 9, "Today 13:42", "Mira", "Added Deals with gates, Flow and Calendar"), dep("v8", 8, "Tue 9 Dec", "Mira", "Made Replies read Otto’s drafts"), dep("v7", 7, "Sat 6 Dec", "Mira", "Added the Numbers screen"), dep("v6", 6, "Mon 1 Dec", "Mira", "Built the first version for the goal")],
  live: null, preview: null, previewAt: "", changes: [], failed: null,
  visits: [["Jordan", "14 times today"], ["Priya", "3 times today"], ["Sam", "once today"], ["Mira, Otto, Sage and Rook", "2,310 reads, every one logged"]],
  visitsLine: "Jordan, Priya and Sam can open it, and they opened it 18 times today.", logsLine: "It logged 96 lines today and no errors.", members: ["Jordan", "Priya", "Sam"],
  vars: [
    { n: "INSTANTLY_API_KEY", secret: true, what: "Sends the emails.", from: "the Instantly key Jordan pasted on 1 December", exp: 0 },
    { n: "FINDYMAIL_API_KEY", secret: true, what: "Checks every address before a send.", from: "the Findymail key Sage was given on 1 December", exp: 0 },
    { n: "APOLLO_API_KEY", secret: true, what: "Finds companies and people.", from: "the Apollo key Sage was given on 2 December", exp: 21 },
    { n: "CALENDAR_ID", secret: false, what: "Which calendar a booked call goes into.", from: "", exp: 0, val: "jordan@northwind.example" },
  ],
});
const FAIL: Site["failed"] = { n: 15, w: "Today 12:04", step: "the build, step 3 of 5", why: "The new menu links to /plans/compare, and that page does not exist yet.", tried: "Mira ran the build a second time and it stopped at the same place, so she stopped and left it.", kept: "Version 14 is still live and nobody saw anything change. The preview was kept." };

export type Scenario = { failed?: boolean };

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export interface SampleApp extends SurfaceData {
  log: { a: string; input: unknown }[];
  /** one more build step done */
  step(): void;
  /** make the website's last deploy fail, as the prototype's `failed` token does */
  fail(): void;
}

export function sampleData(o: { every?: (fn: () => void, ms: number) => () => void } = {}): SampleApp {
  const log: { a: string; input: unknown }[] = [];
  const sites: Record<string, Site> = { website: website(), outreach: outreach() };
  let done = 0, started = false;
  const orData = outreachSample();
  const watchers = new Set<(v: unknown) => void>();
  const push = (): void => watchers.forEach((w) => w(done));
  const step = (): void => { if (started && done < 7) { done++; push(); } };
  const get = async (q: string, input?: unknown): Promise<unknown> => {
    const x = (input ?? {}) as Record<string, string>;
    switch (q) {
      case "apps.list": return clone(APPS);
      case "build.get": return clone(PLAN);
      case "build.progress": return done;
      case "site.get": return clone(sites[x["id"] ?? "website"] ?? sites["website"]);
      case "outreach.get": return clone(orData);
      case "site.logs": return findLogs(x["q"] ?? "");
      default: throw new Error("no such query: " + q);
    }
  };
  const act = async (a: string, input?: unknown): Promise<unknown> => {
    log.push({ a, input });
    const x = (input ?? {}) as Record<string, string>;
    const s = sites[x["id"] ?? "website"] ?? sites["website"]!;
    switch (a) {
      case "outreach.move": case "outreach.undo": case "outreach.gate": case "outreach.flow": return { ok: true } satisfies Ack;
      case "outreach.deal": return { ok: true, value: "yes" };
      case "outreach.send": return { status: "sent" } as const;
      case "build.start": started = true; return { ok: true } satisfies Ack;
      case "app.describe": return { drafting: String(x["text"] ?? "") };
      case "site.promote": {
        const n = (s.deploys[0]?.n ?? 0) + 1;
        s.deploys.unshift(dep("v" + n, n, "Today 13:48", "Mira", "Made the preview live")); s.cur = "v" + n;
        if (s.preview) s.live = { ...s.live!, hero: s.preview.hero, price: s.preview.price, btn: s.preview.btn ?? s.live!.btn };
        s.preview = null; s.changes = []; s.note = "Version " + n + " is live.";
        return clone(s);
      }
      case "site.back": { const d = s.deploys.find((y) => y.id === x["deploy"]); if (d) { s.cur = d.id; s.failed = null; s.note = "Version " + d.n + " is live again. The newer versions are kept, so you can go forward."; } return clone(s); }
      case "site.fix": {
        const n = (s.deploys[0]?.n ?? 0) + 1;
        s.deploys.unshift(dep("v" + n, n, "Today 12:09", "Mira", "Added the compare page and deployed again")); s.cur = "v" + n; s.failed = null; s.note = "Mira added the page. Version " + n + " went live at 12:09.";
        return clone(s);
      }
      case "site.ask": {
        const t = String(x["text"] ?? ""), pv = s.preview ?? (s.live ? { ...s.live } : null); if (!pv) return clone(s);
        if (/(hero|headline)/i.test(t) && /short/i.test(t)) { pv.hero = "Fewer no-shows."; s.note = "Mira shortened the hero line to “Fewer no-shows.” in the preview."; }
        else { const m = /(?:say|to|read|reads)\s+(.+)$/i.exec(t)?.[1]?.trim().replace(/^["“”']+|["“”'.]+$/g, ""); if (m && /button/i.test(t)) { pv.btn = m; s.note = "Mira changed the button to “" + m + "” in the preview."; } else if (m && /(hero|headline)/i.test(t)) { pv.hero = m; s.note = "Mira changed the hero line to “" + m + "” in the preview."; } else s.note = "Mira has it: “" + t + "”. She will show it in the preview when it is done."; }
        s.preview = pv; s.changes = changesOf(s.live, pv);
        return clone(s);
      }
      case "site.var": { const v = s.vars.find((y) => y.n === x["name"]); if (v && !v.secret) { const from = v.val ?? ""; v.val = String(x["value"]); s.changes = s.changes.filter((c) => c.k !== "var:" + v.n).concat([{ k: "var:" + v.n, name: "the variable " + v.n, from, to: String(x["value"]) }]); s.note = "Changed just now. " + (s.kind === "app" ? "It takes effect at the next deploy." : "It lands in the preview, not on the live site."); } return clone(s); }
      default: return { ok: true } satisfies Ack;
    }
  };
  const watch = (q: string, _i: unknown, on: (v: unknown) => void): (() => void) => {
    if (q !== "build.progress") return () => undefined;
    watchers.add(on); on(done);
    const stop = o.every ? o.every(step, 1100) : () => undefined;
    return () => { watchers.delete(on); stop(); };
  };
  return { stream: unavailable, get: get as SurfaceData["get"], act: act as SurfaceData["act"], watch: watch as SurfaceData["watch"], log, step, fail: () => { sites["website"]!.failed = clone(FAIL); } };
}

export type { Queries };

/** The registry's sample set: every query and action of queries.ts and outreach.ts, answered from one sample provider. */
const shared = sampleData();
const GETS = ["apps.list", "build.get", "build.progress", "site.get", "site.logs", "outreach.get"];
const ACTS = ["build.start", "app.describe", "site.promote", "site.back", "site.fix", "site.ask", "site.var", "outreach.move", "outreach.undo", "outreach.deal", "outreach.gate", "outreach.flow", "outreach.send"];
export const sample: SampleSet = {
  ...Object.fromEntries(GETS.map((n) => [n, (i: unknown) => shared.get(n, i)])),
  ...Object.fromEntries(ACTS.map((n) => [n, (i: unknown) => shared.act(n, i)])),
};
