// What a sentence typed to the TV asks for. Anything that is not about the slides is left for an agent.
import { keyOf, title as cap } from "../dashboard/model.ts";
import { MONTHS } from "../../../../lib/period.ts";
import { nameOf } from "./slides.ts";
import type { Fields, Slide } from "./queries.ts";

export type Ask =
  | { do: "add"; slide: Fields }
  | { do: "change"; show: string; changes: { id: string; slide: Fields }[]; note: string }
  | { do: "remove"; ids: string[] }
  | { do: "move"; id: string; to: number; note: string }
  | { do: "show"; id: string; note: string }
  | { do: "tell"; note: string }
  | { do: "ask" }
  | { do: "undo" };

export interface On {
  slides: Slide[];
  /** the names of every number there is */
  numbers: string[];
  /** the id of the slide that is up */
  at: string | null;
  /** the company's day, YYYY-MM-DD */
  today: string;
  /** the page is asking what a new slide should show */
  adding?: boolean;
}

/** A slide as it is saved: without what the server added to it. */
export function fieldsOf(s: Slide): Fields {
  const { id: _id, figure: _figure, ...fields } = s;
  return fields;
}

const HELP = 'Try "make it green" or "goal of 15".';
const NO_NAMES = "The TV never fills in a customer's name yet.";
const SECONDS = 12;
// the colours a slide may have, then the other words people use for them
const HUES = ["coral", "tangerine", "honey", "peach", "moss", "lagoon", "sky", "rose", "cocoa", "berry", "stone"];
const COL: Record<string, string> = { red: "coral", orange: "tangerine", yellow: "honey", gold: "honey", beige: "peach", green: "moss", teal: "lagoon", turquoise: "lagoon", blue: "sky", pink: "rose", brown: "cocoa", purple: "berry", violet: "berry", gray: "stone", grey: "stone", silver: "stone", white: "stone", black: "stone" };
const FAR = /purple|violet|white|black|silver/;
const HUE = new RegExp(`\\b(?:(?:in|to) )?(${[...HUES, ...Object.keys(COL)].join("|")})\\b`);
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const M = MONTHS.map((m) => m.slice(0, 3).toLowerCase());
const DATES = `\\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:${M.join("|")})[a-z]*|\\b(?:${M.join("|")})[a-z]* \\d{1,2}(?:st|nd|rd|th)?`;
const DAY = 86_400_000;

/** The next day the words name, or null. */
function dateIn(q: string, today: string): string | null {
  const now = Date.parse(`${today}T00:00:00Z`);
  const year = new Date(now).getUTCFullYear();
  const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);
  const next = (month: number, day: number): string | null => {
    let t = Date.UTC(year, month, day);
    if (t < now) t = Date.UTC(year + 1, month, day);
    return new Date(t).getUTCDate() === day ? iso(t) : null;
  };
  if (/\bchristmas\b/.test(q)) return next(11, 25);
  if (/\bnew year\b/.test(q)) return next(0, 1);
  const a = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${M.join("|")})[a-z]*`).exec(q);
  const b = new RegExp(`\\b(${M.join("|")})[a-z]* (\\d{1,2})`).exec(q);
  if (a) return next(M.indexOf(a[2]!), Number(a[1]));
  if (b) return next(M.indexOf(b[1]!), Number(b[2]));
  const w = WEEKDAYS.findIndex((d) => q.includes(d));
  return w < 0 ? null : iso(now + (((w - new Date(now).getUTCDay() + 7) % 7) || 7) * DAY);
}

const long = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const amount = (digits: string, k: string | undefined): number => Number(digits.replace(/,/g, "")) * (k ? 1000 : 1);
const same = (name: string, want: string): boolean => {
  const n = keyOf(name);
  return n === want || n === `${want}s` || `${n}s` === want;
};
const bare = (s: string): string => s.replace(/^(?:(?:a|an|the|our|my|one|another|more|new)\s+)+/, "").replace(/^(?:slides?|numbers?)\s+(?:for|with|of|about|showing)\s+/, "").replace(/\s+(?:slide|number)$/, "");
const numberNamed = (on: On, s: string): string | undefined => on.numbers.find((n) => same(n, s)) ?? on.numbers.find((n) => same(n, bare(s)));

/** The slides some words point at. */
function refer(on: On, words: string): Slide[] {
  const s = words.trim();
  const here = on.slides.filter((x) => x.id === on.at);
  if (/^(?:it|this|that|this one|that one|this slide|that slide|the slide)$/.test(s)) return here;
  const n = /^(?:the )?slide (\d+)$/.exec(s);
  if (n) return on.slides.slice(Number(n[1]) - 1, Number(n[1])).filter(() => Number(n[1]) > 0);
  if (/^(?:the )?(?:first|last) (?:slide|one)$/.test(s)) return /first/.test(s) ? on.slides.slice(0, 1) : on.slides.slice(-1);
  const want = [keyOf(s), bare(keyOf(s))];
  return on.slides.filter((x) => {
    const names = [nameOf(x), x.title ?? "", x.number ?? "", x.text ?? ""];
    if (x.kind === "countdown") names.push("countdown");
    if (x.kind === "clock") names.push("time");
    if (x.kind === "text") names.push("message", (x.text ?? "").split(/[\s,]+/)[0] ?? "");
    return names.some((name) => name !== "" && want.some((w) => same(name, w)));
  });
}

/** The one slide some words point at: the one that is up, when it is among them. */
function one(on: On, words: string): Slide | undefined {
  const found = words.trim() ? refer(on, words) : refer(on, "it");
  return found.find((x) => x.id === on.at) ?? found[0];
}

const change = (s: Slide, patch: Partial<Fields>, note: (name: string) => string): Ask => {
  const slide = { ...fieldsOf(s), ...patch };
  return { do: "change", show: s.id, changes: [{ id: s.id, slide }], note: note(nameOf(slide)) };
};

const fits = (as: Fields["as"], goal: number | undefined): string | null =>
  as === "places" && !(goal !== undefined && Number.isInteger(goal) && goal <= 20)
    ? "Circles need a goal of 20 or less."
    : as === "bar" && goal === undefined
      ? 'A bar needs a goal. Type one, like "goal of 50".'
      : null;

// A greeting is a slide only when it is all that was typed. A longer sentence, or one that goes on, is for an agent.
const GREETING = /^(?:welcome|happy(?! to\b)|congratulations?|congrats|thank you)\b[^?.,;:!\n]*[.!]*$/i;
const greeting = (s: string): RegExpExecArray | null => (s.split(/\s+/).length <= 6 && GREETING.test(s) ? /^(.+)$/.exec(s) : null);

/** A message: its words are taken as they were typed. */
function message(on: On, t: string): Ask | null {
  const up = one(on, "it");
  const again = /^(?:make it say|change (?:it|the (?:text|words|message)) to)\s+["']?(.+?)["']?(?:\s+instead)?$/i.exec(t) ?? /^(?:say|write)\s+["']?(.+?)["']?\s+instead$/i.exec(t);
  if (again) return up?.kind === "text" ? change(up, { text: cap(again[1]!) }, () => "Changed.") : null;
  const rest = t.replace(/^(?:also\s+)?(?:add|show|put|make|create|display|include|insert)\s+(?:me\s+|us\s+)?/i, "");
  const m =
    /^(?:that\s+)?(?:says?(?!\s+to\b)|(?:a|new)\s+message(?:\s+slide)?(?:\s+saying|\s+that says)?|message(?=:| saying| that says)(?:\s+saying|\s+that says)?)(?=[\s:,])[\s:,]*["']?(.+?)["']?$/i.exec(rest) ??
    /^(?:(?:write|text)\s+)?["'](.+)["']$/i.exec(rest) ??
    greeting(rest);
  return m ? { do: "add", slide: { kind: "text", text: cap(m[1]!) } } : null;
}

function countdown(on: On, q: string, t: string): Ask {
  const date = dateIn(q, on.today);
  if (!date) return { do: "tell", note: "Which day should it count to?" };
  const hue = HUE.exec(q)?.[1];
  const label = t
    .replace(/^.*?\b(?:count ?down|days (?:until|to|till|left))\b/i, "")
    .replace(new RegExp(`(?:${DATES}|\\b(?:${WEEKDAYS.join("|")})\\b)`, "gi"), " ")
    .replace(HUE, " ")
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:to|for|until|till|on)\b\s*)+/i, "")
    .replace(/(?:\s*\b(?:on|to|for|in))+$/i, "");
  return { do: "add", slide: { kind: "countdown", date, ...(label ? { text: label } : {}), ...(hue ? { colour: COL[hue] ?? hue } : {}) } };
}

function seconds(on: On, q: string): Ask | null {
  const speed = /^(?:(?:make )?(?:it|them|the slides) |go )?(slower|faster)$/.exec(q)?.[1];
  const m = /^(?:(?:show|keep|hold|make|put|leave) )?(?:(.*?) )??(?:(?:stays?|last) )?(?:(?:up )?for )?(\d+) ?(s|secs?|seconds?|m|mins?|minutes?)(?: (?:each|a slide|per slide))?$/.exec(q);
  if (!speed && !m) return null;
  const words = m?.[1] ?? "";
  const every = words === "" || /^(?:each|every|all)(?: (?:one|slide|slides|of them))?$|^(?:them|the slides)$/.test(words);
  const targets = every ? on.slides : refer(on, words);
  const first = one(on, every ? "it" : words) ?? targets[0];
  if (!first) return null;
  const was = first.seconds ?? SECONDS;
  const raw = m ? Number(m[2]) * (m[3]!.startsWith("m") ? 60 : 1) : speed === "slower" ? was * 2 : Math.round(was / 2);
  const n = Math.max(5, Math.min(600, raw));
  const changes = (every ? targets : [first]).map((s) => ({ id: s.id, slide: { ...fieldsOf(s), seconds: n } }));
  return { do: "change", show: first.id, changes, note: `${every ? "Each slide" : nameOf(first)} stays for ${n} seconds.` };
}

function order(on: On, q: string): Ask | null {
  const moved = (s: Slide, to: number, note: string): Ask => ({ do: "move", id: s.id, to, note });
  const near = /^(?:put|move) (.+?) (before|after) (.+)$/.exec(q);
  if (near) {
    const a = one(on, near[1]!);
    const b = refer(on, near[3]!).find((x) => x.id !== a?.id);
    if (!a || !b) return null;
    const to = on.slides.filter((x) => x.id !== a.id).indexOf(b) + (near[2] === "after" ? 1 : 0);
    const other = nameOf(b);
    return moved(a, to, `${nameOf(a)} comes ${near[2]} ${other.charAt(0).toLowerCase()}${other.slice(1)}.`);
  }
  const end = /^(?:put|move|make|show) (.+?) (?:(?:to|at) (?:the )?)?(first|last|start|end|beginning|front|top|bottom|earlier|later)$/.exec(q);
  const lead = /^(start|end) with (.+)$/.exec(q);
  const s = end ? one(on, end[1]!) : lead ? one(on, lead[2]!) : undefined;
  if (!s) return null;
  const where = end ? end[2]! : lead![1]!;
  const from = on.slides.indexOf(s);
  const last = on.slides.length - 1;
  const to = /first|start|beginning|front|top/.test(where) ? 0 : where === "earlier" ? Math.max(0, from - 1) : where === "later" ? Math.min(last, from + 1) : last;
  return moved(s, to, `${nameOf(s)} is slide ${to + 1} now.`);
}

function rename(on: On, t: string): Ask | null {
  const m =
    /^(?:rename|call|title|name)\s+(it|this slide|this one|this|that)\s+(?:to\s+)?["']?(.+?)["']?$/i.exec(t) ??
    /^(?:rename|call|title|name)\s+(.+?)\s+to\s+["']?(.+?)["']?$/i.exec(t) ??
    /^(?:rename|title)\s+(?:the\s+)?(\S+)\s+["']?(.+?)["']?$/i.exec(t);
  const s = m ? one(on, keyOf(m[1]!)) : undefined;
  if (!m || !s) return null;
  if (s.kind === "clock") return { do: "tell", note: HELP };
  const name = cap(m[2]!).slice(0, 40);
  return change(s, s.kind === "number" ? { title: name } : { text: name }, () => `It says "${name}" now.`);
}

function goal(on: On, q: string): Ask | null {
  const m = /^(?:(?:set|change|make|give|add|put) )?(.*?)\s*\b(?:goal|target)\b(?:(?: (?:for|on)) (.+?))?(?: (?:of|to|is|at))?:? ?[$€£]? ?(\d[\d,]*(?:\.\d+)?) ?(k)?(?: by (.+))?$/.exec(q);
  if (!m) return null;
  const words = (m[2] ?? m[1]!).replace(/(?:^| )(?:a|an|the|our|my|new)$/g, "").replace(/'s$/, "");
  const s = one(on, words);
  if (!s) return null;
  const n = amount(m[3]!, m[4]);
  const by = m[5] ? dateIn(m[5], on.today) : (s.by ?? null);
  if (s.kind !== "number" || n < 1 || (m[5] && !by)) return { do: "tell", note: HELP };
  const as = s.as === "places" && fits("places", n) ? "bar" : s.as === "number" ? undefined : s.as;
  const patch: Partial<Fields> = { goal: n, ...(as ? { as } : {}), ...(by ? { by } : {}) };
  const next = change(s, patch, () => `The goal on this slide is ${n.toLocaleString("en-US")}${by ? `, by ${long(by)}` : ""}.`);
  if (!as && next.do === "change") delete next.changes[0]!.slide.as;
  return next;
}

/** Takes the look a sentence asks for out of it, and gives back what is left. */
function looks(on: On, q: string): { rest: string; patch: Partial<Fields>; hue: string | undefined } {
  const patch: Partial<Fields> = {};
  let rest = q;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (m) rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
    return m;
  };
  const by = take(new RegExp(`\\bby (?:${DATES}|christmas|new year|${WEEKDAYS.join("|")})`));
  const day = by ? dateIn(by[0], on.today) : null;
  if (day) patch.by = day;
  const g = take(/\b(?:with |and )?(?:a |the )?(?:goal|target)(?: of)? [$€£]? ?(\d[\d,]*(?:\.\d+)?) ?(k)?\b/);
  if (g) patch.goal = amount(g[1]!, g[2]);
  const p = take(/\b(?:(?:for|in) )?(today|this (?:week|month|quarter|year))\b/);
  if (p) patch.period = p[1]!.replace("this ", "") as NonNullable<Fields["period"]>;
  if (take(/\b(?:as|just|only) (?:a |the )?(?:plain |big )?numbers?\b/)) patch.as = "number";
  const shape = take(/\b(?:(?:as|in) )?(?:a |the )?(?:progress )?(bar|progress|places|circles|dots|faces row)\b/);
  if (shape) patch.as = /bar|progress/.test(shape[1]!) ? "bar" : "places";
  const hue = take(HUE)?.[1];
  if (hue) patch.colour = COL[hue] ?? hue;
  return { rest, patch, hue };
}

/** A slide that is there gets another look, or a new one is made. */
function slide(on: On, q: string): Ask | null {
  const m = /^(?:also )?(?:(add|create|new|include|insert|show|put|make|give|display|colour|color|change|turn|set|i want(?: to see)?|let'?s (?:see|add))\b ?(?:me |us )?)?(.*)$/.exec(q)!;
  const verb = m[1] ?? "";
  const fresh = /^(add|create|new|include|insert)$|add$/.test(verb);
  const adds = fresh || /^(show|display|put|i want|i want to see|let's see)$/.test(verb) || on.adding === true;
  if ((fresh || on.adding) && /^(?:(?:a |another |new |one more )?slides?)?$/.test(m[2]!)) return { do: "ask" };

  // a number whose own name has a colour or a period in it is taken whole
  const whole = numberNamed(on, m[2]!);
  const { rest, patch, hue } = whole ? { rest: m[2]!, patch: {} as Partial<Fields>, hue: undefined } : looks(on, m[2]!);
  const words = rest.replace(/^(?:to |of )+|(?: (?:to|in|as|for|a|on the tv|on the screen))+$/g, "");
  const looked = Object.keys(patch).length > 0;
  const named = words ? numberNamed(on, words) : undefined;

  if (words === "" || !fresh) {
    const s = looked || words ? one(on, words) : undefined;
    if (s && looked) {
      if ((patch.as || patch.goal !== undefined || patch.period) && s.kind !== "number") return { do: "tell", note: HELP };
      const no = patch.as && fits(patch.as, patch.goal ?? s.goal);
      if (no) return { do: "tell", note: no };
      return change(s, patch, (name) => {
        if (patch.as) return `${name} ${patch.as === "number" ? "as a number" : patch.as === "places" ? "as circles" : "as a bar"}.`;
        if (hue) return FAR.test(hue) ? `${cap(patch.colour!)} is the closest to ${hue}.` : `${name} is ${hue} now.`;
        if (patch.period) return `${name}, ${patch.period === "today" ? "today" : `this ${patch.period}`}.`;
        return "Changed.";
      });
    }
    if (s && words) return { do: "show", id: s.id, note: `${nameOf(s)} is slide ${on.slides.indexOf(s) + 1} already.` };
  }
  if (!words) return null;

  const clock = /^(?:a |the )?(?:clock|time)(?: slide)?$/.test(words);
  if (named || clock) {
    const made: Fields = clock ? { kind: "clock", ...(patch.colour ? { colour: patch.colour } : {}) } : { kind: "number", number: named!, ...patch };
    const have = on.slides.find((x) => x.kind === made.kind && x.number === made.number && (patch.period === undefined || x.period === patch.period));
    const no = fits(made.as, made.goal ?? have?.goal);
    if (no) return { do: "tell", note: no };
    if (!have) return { do: "add", slide: made };
    const differs = (["as", "goal", "by", "colour"] as const).some((k) => made[k] !== undefined && made[k] !== have[k]);
    if (differs) return change(have, made, (name) => `${name}: changed.`);
    return { do: "show", id: have.id, note: `${nameOf(have)} is slide ${on.slides.indexOf(have) + 1} already.` };
  }
  // a few plain words after "add" or "show" are the name of a number there is not
  const name = bare(words);
  const plain = name !== "" && name.split(" ").length <= 3 && !/\b(open|all|and|tasks?|chats?|files?|records?|projects?|agents?|notes?|lists?|automations?|apps?|page|settings|the|why|how|what|who|which|when|where|to|for|with|from|on|in|of|me|my|is|are|it|this|that)\b/.test(name);
  return adds && plain ? { do: "tell", note: `No number is called "${name}".` } : null;
}

/** What the sentence asks of the slides, or null when it is not about them. */
export function read(text: string, on: On): Ask | null {
  const t = text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .trim()
    .replace(/^(?:(?:please|can you|could you|can we|i'd like you to)\s+)+/i, "");
  const plain = t.replace(/[.!]+$/, "");
  const q = keyOf(plain).replace(/^what about /, "add ");
  if (!q) return null;
  if (/^(?:undo(?: that| it)?|go back|put it back)$/.test(q)) return { do: "undo" };
  const said = message(on, t);
  if (said) return said;
  if (/^(?:(?:show|add|put|display|include|turn on|fill in|list)\b.*\b(?:customers?'?s?'? names?|names? of (?:the |our )?customers?)\b|customers?'?s?'? names?(?: on)?$|show (?:the )?names$)/.test(q) && !/\b(task|file|chat|note|email|record|project|report|sheet)\b/.test(q))
    return { do: "tell", note: NO_NAMES };
  if (/^(?:why|how|what|who|which|when|where|did|does|do|is|are)\b/.test(q) || (q.endsWith("?") && !/^(?:add|show|make|put)\b/.test(q))) return null;
  const s = q.replace(/\?+$/, "");

  const off = /^(?:(?:hide|remove|delete|drop|lose|take (?:off|away|out)|get rid of|stop showing|don'?t show|no|without) (.+?)|take (.+?) off)(?: (?:from|off) (?:the )?(?:tv|screen|slides))?$/.exec(s);
  if (off) {
    const words = off[1] ?? off[2]!;
    const found = refer(on, words);
    if (!found.length) return /^(?:the )?slide \d+$/.test(words) || numberNamed(on, words) ? { do: "tell", note: "No slide shows that." } : null;
    if (found.length >= on.slides.length) return { do: "tell", note: "The TV needs at least one slide." };
    return { do: "remove", ids: found.map((x) => x.id) };
  }

  const start = bare(s.replace(/^(?:also )?(?:add|show|put|make|create|give|display|include|insert|new) (?:me |us )?/, ""));
  if (/^(?:count ?down|days (?:until|to|till|left))\b/.test(start)) return countdown(on, s, plain);
  return seconds(on, s) ?? order(on, s) ?? rename(on, plain) ?? goal(on, s) ?? slide(on, s);
}
