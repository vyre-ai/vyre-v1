// The prototype's sample data, answering every query and action of the Work surface (prototypes/next-proc/work.js CONFIG and its click-through behaviour).
// The surface renders fully from this alone. The Findymail check moves when `work.sample.tick` is called (the harness calls it every 100 ms, the way the prototype's timer ticked): no clock is read here.
import type { ClosedTab, Line, ListRow, PageKind, PageView, TabInfo, TermInfo, TermView, WorkState } from "./queries.ts";
import { lead, verdict } from "./pages.ts";

import type { SampleHelpers, SampleSet } from "../provider/types.ts";
export type { SampleSet } from "../provider/types.ts";

const TOTAL = 94;
const AG: Record<string, string> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };

interface T {
  id: string;
  kind: PageKind;
  title: string;
  url: string;
  agent?: string;
  work?: boolean;
  asleep?: string;
  login?: boolean;
}
interface X {
  id: string;
  name: string;
  agent?: string;
  running?: boolean;
  min?: number;
}
const t = (id: string, kind: PageKind, title: string, url: string, o: Partial<T> = {}): T => ({ id, kind, title, url, ...o });
const x = (id: string, name: string, o: Partial<X> = {}): X => ({ id, name, ...o });

const CONFIG: Record<string, { asleep?: boolean; since?: string; tabs: T[]; terms: X[] }> = {
  calls: {
    tabs: [t("t1", "findy", "Findymail", "app.findymail.com/verify", { agent: "sage", work: true }), t("t2", "inst", "Instantly", "app.instantly.ai/campaigns", { agent: "mira" }), t("t3", "apollo", "Apollo", "app.apollo.io/companies", { agent: "sage" }), t("t4", "cal", "Google Calendar", "calendar.google.com/day", { agent: "rook" })],
    terms: [x("x1", "check list", { agent: "sage", running: true, min: 4 }), x("x2", "build", { agent: "mira" })],
  },
  ads: { tabs: [t("t1", "meta", "Meta Ads Manager", "adsmanager.facebook.com/campaigns", { agent: "otto" }), t("t2", "cal", "Google Calendar", "calendar.google.com/day", { agent: "rook", asleep: "12:40" })], terms: [] },
  web: { tabs: [t("t1", "site", "Staging site", "staging.northwind.example/", { agent: "mira" }), t("t2", "pr", "Pull request", "github.com/northwind/site/pull/212", { agent: "otto" })], terms: [x("x1", "build", { agent: "mira", running: true, min: 2 })] },
  ab: { tabs: [t("t1", "site", "Pricing page", "northwind.co/pricing", { agent: "mira" })], terms: [x("x1", "price check", { agent: "mira" })] },
  support: { asleep: true, since: "11:20", tabs: [t("t1", "site", "Help centre", "northwind.co/help", { agent: "sage" })], terms: [] },
  inv: { asleep: true, since: "09:20", tabs: [t("t1", "site", "Stripe", "dashboard.stripe.com/invoices", { agent: "mira" })], terms: [] },
};
const SHORT: Record<string, string> = { calls: "Demo calls", ads: "Meta ads", web: "New site", ab: "Pricing test", support: "Replies", inv: "Invoices" };
const WHO: Record<string, [string, string]> = { calls: ["sage", "Now"], ads: ["otto", "4 min ago"], web: ["mira", "Now"], ab: ["mira", "Now"], support: ["sage", "Asleep since 11:20"], inv: ["mira", "Asleep since 09:20"] };
const ORDER = ["calls", "ads", "web", "ab", "support", "inv"];
const CLOSED0: ClosedTab[] = [{ title: "Calendar booking link", icon: "cal", at: "13:02" }, { title: "Instantly settings", icon: "inst", at: "11:52" }, { title: "Premium Inboxes", icon: "blank", at: "02:14" }];

interface P {
  tabs: T[];
  terms: X[];
  closed: ClosedTab[];
  control: boolean;
  asleep: boolean;
  since: string;
  done: number;
  fin: boolean;
  signin: boolean;
  log: Record<string, Array<["p" | "d" | "o" | "", string]>>;
  nid: number;
  applied: Set<string>;
}

export interface SampleState {
  set: SampleSet;
  /** Stops the clock. */
  dispose(): void;
}

/** A fresh sample: its own projects, its own clock. */
export function createSample(): SampleState {
  const S: Record<string, P> = {};
  /** Milliseconds left until a woken tab is awake ("project|tab"), and the time gathered towards the next row checked. */
  const waking = new Map<string, number>();
  let acc = 0;

  const st = (id: string): P => {
    const c = CONFIG[id] ?? CONFIG["calls"]!;
    return (S[id] ??= {
      tabs: c.tabs.map((a) => ({ ...a })),
      terms: c.terms.map((a) => ({ ...a })),
      closed: CLOSED0.map((a) => ({ ...a })),
      control: false,
      asleep: !!c.asleep,
      since: c.since ?? "12:40",
      done: 61,
      fin: false,
      signin: false,
      log: {},
      nid: 10,
      applied: new Set(),
    });
  };
  const finished = (p: P): boolean => p.fin || p.done >= TOTAL;
  const isCheck = (p: P, id: string): boolean => id === "x1" && p.terms.some((z) => z.id === "x1" && z.name === "check list");

  const tabLine = (p: T, s: P): Line | null => {
    switch (p.kind) {
      case "findy":
        return { agent: "sage", text: `Sage is checking ${TOTAL} new emails, ${s.done} done`, tone: "working" };
      case "inst":
        return { agent: "mira", text: "Mira waits for your OK to send version 3", tone: "needs" };
      case "apollo":
        return { agent: "sage", text: "Sage found 1,240 dental clinics here", tone: "done" };
      case "cal":
        return { agent: "rook", text: "Rook checks the booking link every night at 02:00", tone: "resting" };
      case "meta":
        return s.signin ? { agent: "otto", text: "Otto is waiting for your sign-in", tone: "needs" } : { agent: "otto", text: "Otto checked yesterday’s spend: $212", tone: "done" };
      case "site":
        return { agent: "mira", text: "Mira is testing the pricing page", tone: "working" };
      case "pr":
        return { agent: "otto", text: "Otto is reading the pull request", tone: "working" };
      default:
        return null;
    }
  };
  const termLine = (z: X, s: P): Line | null =>
    isCheck(s, z.id) && z.name === "check list"
      ? finished(s)
        ? { agent: "sage", text: "Sage finished checking the list", tone: "done" }
        : { agent: "sage", text: `Sage is checking the list, ${s.done} of ${TOTAL} done`, tone: "working" }
      : { agent: "mira", text: "Mira built the site in 38 s", tone: "done" };

  const tabOut = (p: T, s: P): TabInfo => {
    const working = !s.asleep && !p.asleep && !!p.work && s.done < TOTAL;
    const page: PageView = { kind: "stand-in", page: s.signin && p.kind === "meta" ? "meta" : p.kind, done: s.done, total: TOTAL };
    const o: TabInfo = { id: p.id, title: p.title, url: p.url, icon: p.kind, line: tabLine(p, s), page, working };
    if (p.agent) o.agent = p.agent;
    if (p.asleep) o.asleep = p.asleep;
    if (s.signin && p.kind === "meta") o.signin = true;
    if (p.kind === "findy") o.pointer = { agent: "sage", target: "check" };
    return o;
  };
  const termOut = (z: X, s: P): TermInfo => {
    const check = isCheck(s, z.id) && z.name === "check list";
    const running = check ? !finished(s) && !s.asleep : !!z.running && !s.asleep;
    const o: TermInfo = { id: z.id, name: z.name, running, line: termLine(z, s) };
    if (z.agent) o.agent = z.agent;
    if (running && z.min != null) o.minutes = z.min;
    if (check && finished(s)) o.finished = "Finished at 13:02, exit 0. This tab leaves the strip at 13:07.";
    return o;
  };

  const apply = (id: string, start: string[]): void => {
    const s = st(id);
    const key = start.join("|");
    if (s.applied.has(key)) return;
    s.applied.add(key);
    const tk = (k: string): string | true | null => {
      const a = start.find((q) => q === k || q.startsWith(k + "="));
      return a == null ? null : a.includes("=") ? a.slice(k.length + 1) : true;
    };
    if (tk("control") || tk("ctl") === "me") s.control = true;
    if (tk("ctl") === "agent") s.control = false;
    if (tk("sleeptab")) {
      const z = s.tabs.find((a) => a.id === "t3") ?? s.tabs[s.tabs.length - 1];
      if (z) z.asleep = "12:40";
    }
    if (tk("asleep")) {
      s.asleep = true;
      s.since = "13:20";
    }
    if (tk("done")) {
      s.fin = true;
      s.done = TOTAL;
    }
    if (tk("signin")) {
      s.tabs.push({ id: "t9", kind: "meta", title: "Meta Ads Manager", url: "adsmanager.facebook.com/login", agent: "otto" });
      s.signin = true;
    }
  };

  const summary = (id: string): string => {
    const s = st(id);
    if (s.asleep) return "Asleep. Wakes when someone needs it.";
    const tabs = s.tabs.length,
      terms = s.terms.length,
      zz = s.tabs.filter((a) => a.asleep).length;
    return `Chrome with ${tabs} ${tabs === 1 ? "tab" : "tabs"}` + (terms ? `, ${terms} ${terms === 1 ? "terminal" : "terminals"}` : "") + (zz ? `, ${zz} asleep` : "");
  };

  const state = (id: string): WorkState => {
    const s = st(id);
    return { project: id, asleep: s.asleep, since: s.since, tabs: s.tabs.map((a) => tabOut(a, s)), terms: s.terms.map((a) => termOut(a, s)), closed: s.closed.map((a) => ({ ...a })), control: s.control, me: { name: "Jordan" } };
  };

  const termView = (id: string, term: string): TermView => {
    const s = st(id),
      z = s.terms.find((a) => a.id === term);
    const out: Array<["p" | "d" | "o" | "", string]> = [];
    if (!z) return { lines: out, running: false };
    if (isCheck(s, term) && z.name === "check list") {
      const d = s.done;
      out.push(["p", "node check-list.js --list dental-clinics-3"], ["d", "Reading the 318 verified emails already on the list"], ["d", "Comparing with the Do not contact list, 212 names"], ["", `Checking the ${TOTAL} new emails with Findymail`]);
      for (let i = Math.max(0, d - 6); i < Math.min(d, TOTAL); i++) {
        const v = verdict(i);
        out.push(["o", `${String(i + 1).padStart(2, " ")}  ${v === "Risky" ? "risky  " : v === "Invalid" ? "invalid" : "valid  "}  ${lead(i).e}`]);
      }
      out.push(["", finished(s) ? `${TOTAL} of ${TOTAL} checked. 83 valid, 7 risky, 4 invalid.` : `${d} of ${TOTAL} checked`]);
    } else if (z.name === "zsh") out.push(["d", "Last login 13:46 on ttys001"]);
    else out.push(["p", "npm run build"], ["d", "> northwind-site@1.4.0 build"], ["d", "> vite build"], ["", "vite v5.4.2 building for production"], ["o", "42 modules transformed."], ["o", "dist/index.html            3.1 kB"], ["o", "dist/assets/index.css     14.8 kB"], ["o", "dist/assets/index.js     118.4 kB"], ["", "Built in 38.2 s"]);
    return { lines: out.concat(s.log[term] ?? []), running: termOut(z, s).running };
  };

  /** The sample's clock, driven from outside (the harness calls `work.sample.tick`): the sample reads no clock itself. */
  const advance = (ms: number): void => {
    const s = st("calls");
    for (const [key, left] of [...waking]) {
      const rest = left - ms;
      const [proj, tabId] = key.split("|") as [string, string];
      if (rest > 0) waking.set(key, rest);
      else {
        waking.delete(key);
        const z = st(proj).tabs.find((a) => a.id === tabId);
        if (z) delete z.asleep;
      }
    }
    acc += ms;
    while (acc >= 1700) {
      acc -= 1700;
      if (s.control || s.asleep || s.done >= TOTAL) continue;
      s.done++;
      if (s.done >= TOTAL) s.fin = true;
    }
  };

  const set: SampleSet = {
    "work.state": (i: unknown) => {
      const { project, start = [] } = i as { project: string; start?: string[] };
      apply(project, start);
      return state(project);
    },
    /** the live picture has no frames in the sample: the stand-in pages are drawn instead */
    "stream:work.frames": [],
    "work.sample.tick": (i: unknown) => {
      advance((i as { ms?: number } | undefined)?.ms ?? 100);
      return { ok: true };
    },
    "work.term": (i: unknown) => {
      const { project, term } = i as { project: string; term: string };
      return termView(project, term);
    },
    "work.list": () => {
      const awake = ORDER.filter((k) => !st(k).asleep).length;
      const rows: ListRow[] = ORDER.map((k) => ({ id: k, name: SHORT[k]!, summary: summary(k), asleep: st(k).asleep, agent: WHO[k]![0], when: WHO[k]![1] }));
      return { line: `${awake} awake, ${ORDER.length - awake} asleep. 9 things were closed today when their work ended.`, rows };
    },
    "work.control": (i: unknown) => {
      const { project, on, tab } = i as { project: string; on: boolean; tab?: string };
      const s = st(project);
      s.control = on;
      if (on) return {};
      const a = s.tabs.find((z) => z.id === tab)?.agent ?? "sage";
      return { note: `${AG[a] ?? "Sage"} continues from row ${s.done + 1}` };
    },
    "work.wake": (i: unknown) => {
      const { project, tab } = i as { project: string; tab?: string };
      const s = st(project);
      if (!tab) {
        s.asleep = false;
        return { ok: true };
      }
      // a tab takes 0.9 s to wake, as the prototype's did: it is awake after that much sample time
      if (s.tabs.find((a) => a.id === tab)?.asleep) waking.set(project + "|" + tab, 900);
      return { ok: true };
    },
    "work.close": (i: unknown) => {
      const { project, tab } = i as { project: string; tab: string };
      const s = st(project);
      const z = s.tabs.find((a) => a.id === tab);
      if (z) {
        s.tabs = s.tabs.filter((a) => a.id !== tab);
        s.closed.unshift({ title: z.title, icon: z.kind, at: "13:46" });
      } else s.terms = s.terms.filter((a) => a.id !== tab);
      return { ok: true };
    },
    "work.new": (i: unknown) => {
      const { project, kind } = i as { project: string; kind: "tab" | "term" };
      const s = st(project),
        id = "n" + s.nid++;
      if (kind === "tab") s.tabs.push({ id, kind: "blank", title: "New tab", url: "newtab" });
      else {
        s.terms.push({ id, name: "zsh" });
        s.control = true;
      }
      return { id };
    },
    "work.restore": (i: unknown) => {
      const { project, index } = i as { project: string; index: number };
      const s = st(project),
        c = s.closed.splice(index, 1)[0],
        id = "n" + s.nid++;
      if (c) s.tabs.push({ id, kind: c.icon, title: c.title, url: "restored" });
      return { id };
    },
    "work.reload": () => ({ ok: true }),
    "work.term.input": (i: unknown) => {
      const { project, term, line } = i as { project: string; term: string; line: string };
      const s = st(project),
        L = (s.log[term] ??= []),
        v = line.trim();
      if (!v) return { ok: true };
      L.push(["p", v]);
      if (v === "ls") L.push(["", "dist  node_modules  package.json  src"]);
      else if (v === "pwd") L.push(["", "/Users/jordan/northwind-site"]);
      else if (v === "clear") L.length = 0;
      else L.push(["d", "zsh: command not found: " + v.split(" ")[0]]);
      return { ok: true };
    },
    "work.signin": (i: unknown) => {
      const { project, how } = i as { project: string; how: "here" | "mychrome" };
      const s = st(project);
      s.signin = false;
      if (how === "here") {
        s.control = true;
        return {};
      }
      return { note: "Otto runs it in your Chrome" };
    },
  };
  return {
    set,
    dispose() {
      waking.clear();
    },
  };
}

/** The sample set the provider reads by default. It moves only when something calls `work.sample.tick`. */
export const sample: SampleSet = createSample().set;
