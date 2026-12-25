// Every piece of data the App surface reads and every action it takes. The surface calls nothing else (surface rule 5).
// This slice holds three of the prototype's views: the gallery of apps agents built, the build proposal, and one deployed site (or app) as its own page.
// The prototype's `app` view (Pipeline, Deals, Flow, Calendar, Leads, Replies, Numbers) is the next slice (GAPS.md).

export interface AppCard {
  id: string;
  name: string;
  by: string;
  byName: string;
  for: string;
  used: string;
  pic: "board" | "table" | "thread" | "ledger" | "site" | "email" | "form" | "chart";
  /** an app Vyre hosts (a site, a form, the email designs): the card opens in place */
  host?: boolean;
  /** an app with a live address: the word Live opens its page */
  live?: boolean;
  addr?: string;
  /** a short list of recent events: [when, what] */
  log?: [string, string][];
  logTitle?: string;
}

/** A line of text with some words in bold. A plain string is plain; { b } is bold. */
export type Seg = string | { b: string };

export interface BuildPlan {
  id: string;
  name: string;
  sub: string;
  data: Seg[][];
  screens: string[];
  logic: Seg[][];
  skill: Seg[][];
  /** "About 2 minutes. Nothing leaves Vyre." */
  note: string;
  /** the words for each step of the build, in order, shown while it runs */
  steps: string[];
}

/** How the hosted page looks to a visitor, for a site the surface can draw. Null when it cannot be drawn here; the page then offers the address. */
export interface Page {
  hero: string;
  price: boolean;
  btn: string | null;
}

export interface Deploy {
  id: string;
  n: number;
  w: string;
  by: string;
  t: string;
}

export interface Failure {
  n: number;
  w: string;
  step: string;
  why: string;
  tried: string;
  kept: string;
}

export interface Variable {
  n: string;
  secret: boolean;
  what: string;
  /** where the value comes from, in words */
  from: string;
  /** days until it expires; 0 for never */
  exp: number;
  /** the value of a variable that is not a secret. A secret's value is never sent to the surface. */
  val?: string;
}

export interface Site {
  id: string;
  name: string;
  addr: string;
  kind: "site" | "app";
  by: string;
  byName: string;
  upDays: number;
  /** "on 3 Dec at 14:02" or "3 min ago" */
  since: string;
  cur: string;
  deploys: Deploy[];
  live: Page | null;
  /** the next version waiting for the person, or null when nothing waits */
  preview: Page | null;
  previewAt: string;
  /** what the preview changes against the live version, as before and after */
  changes: { k: string; name: string; from: string; to: string }[];
  failed: Failure | null;
  visits: [string, string][];
  visitsLine: string;
  logsLine: string;
  vars: Variable[];
  /** for an app: who can open it */
  members: string[];
  /** a short sentence the server wants shown ("Version 15 is live.") */
  note?: string;
  /** the product told only the address, state and time: no deploys, preview, variables, visits or members */
  partial?: true;
  /** whether it is live now, when the product said */
  isLive?: boolean;
}

export interface LogLine {
  d: string;
  t: string;
  x: string;
  error?: boolean;
}

export interface Ack {
  ok: boolean;
  note?: string;
}

export type Queries = {
  "apps.list": { in: undefined; out: AppCard[] };
  "build.get": { in: { id: string }; out: BuildPlan };
  /** pushes the number of steps done, 0 to 7, while an app is being built */
  "build.progress": { in: { id: string }; out: number };
  "site.get": { in: { id: string }; out: Site };
  "site.logs": { in: { id: string; q: string }; out: LogLine[] };
  "build.start": { in: { id: string }; out: Ack };
  "app.describe": { in: { text: string }; out: { drafting: string } };
  "site.promote": { in: { id: string }; out: Site };
  "site.back": { in: { id: string; deploy: string }; out: Site };
  "site.fix": { in: { id: string }; out: Site };
  "site.ask": { in: { id: string; text: string }; out: Site };
  "site.var": { in: { id: string; name: string; value: string }; out: Site };
};

export type { OutreachQueries } from "./outreach.ts";
