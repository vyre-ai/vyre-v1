// Do two statements go against each other? Plain code, no AI. It must be seldom and right: it speaks only when exactly one thing changed (a number or date, a yes into a no,
// or one named choice) and everything else they talk about is the same. Anything else, it says nothing.
import { subjectWords } from "./place.ts";

const MONTHS = "january february march april may june july august september october november december".split(" ");
const DAYS = "monday tuesday wednesday thursday friday saturday sunday".split(" ");
const COUNTS = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(" ");
const EVERY = ["daily", "weekly", "fortnightly", "monthly", "quarterly", "yearly", "annually"];
const PARTS = ["morning", "afternoon", "evening", "midnight", "noon"];
/** Words that say a value changed without being part of what it is about. */
const FILLER = new Set(["mov", "push", "currently", "still", "set", "from", "next", "com"]);
/** A number right after one of these says which thing is meant: invoice 1041 and invoice 1042 are two things, not one that changed. */
const NUMBERED = /\b(invoice|order|room|step|week|phase|floor|unit|ticket|version|chapter|item|table|building|gate|flight|batch|lot|sprint|page|lab|cohort|site|milestone|round|stage|part|level|section|zone|desk|case|job|quote|contract|issue|bug|task|project|suite|apartment|flat|house|line)s?(?: number| no\.?)? ?#? ?(\d+)(?![\d:]|[.,]\d| ?%| ?(?:am|pm)\b)/g;
/** A name is the thing chosen when one of these stands right before it. A name that is what the sentence is about (the Berlin office, Atlas uses) is not. */
const CHOOSING = new Set("use uses using used choose chose chosen pick picked with in at on to is are be via onto".split(" "));
/** Phrases with "no" or "not" in them that turn nothing around. */
const NOT_A_NO: Array<[RegExp, string]> = [[/\bno later than\b/g, "by"], [/\b(?:do not|don't) forget to\b/g, " "], [/\bno question\b/g, " "]];
const SHORT_MONTH = /\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b(?=\.? ?\d)/g;

interface Read {
  topics: Set<string>;
  /** "kind:value", so "March fifth" and "5 March" are the same two values */
  values: Set<string>;
  no: boolean;
  /** topic words written with a capital somewhere other than the start, standing where a choice stands */
  names: Set<string>;
  /** "invoice 1041", "in 2025": which thing or year is meant */
  which: string;
  instead: boolean;
}

function read(statement: string): Read {
  const values = new Set<string>();
  const names = new Set<string>();
  statement.split(/\s+/).forEach((w, i, all) => {
    if (i >= 2 && /^[("']*[A-Z]/.test(w) && CHOOSING.has(all[i - 1]!.toLowerCase())) for (const n of subjectWords(w)) names.add(n);
  });
  let t = ` ${statement.toLowerCase().replace(/’/g, "'")} `
    .replace(/\bwon't\b/g, "will not")
    .replace(/\bcan't\b|\bcannot\b/g, "can not")
    .replace(/n't\b/g, " not");
  for (const [re, to] of NOT_A_NO) t = t.replace(re, to);
  // 2027-03-05 is the same day as "March 5 2027"; a date written 5/3/2027 is one value, since nobody can say which half is the month
  t = t.replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (_, y, m, d) => `${MONTHS[Number(m) - 1] ?? m} ${Number(d)} ${y}`).replace(/-/g, " ");
  let no = false;
  const which: string[] = [];
  t = t.replace(/\b(not|never|no)\b/g, () => ((no = true), " "));
  const value = (kind: string, v: string | number): string => (values.add(`${kind}:${v}`), " ");
  t = t.replace(/\b(\d{1,2})(?::(\d\d))? ?(am|pm)\b/g, (_, h, m, half) =>
    value("time", `${(Number(h) % 12) + (half === "pm" ? 12 : 0)}:${m ?? "00"}`),
  );
  t = t.replace(/\b(\d{1,2}):(\d\d)\b/g, (_, h, m) => value("time", `${Number(h)}:${m}`));
  t = t.replace(/\b(\d{1,2}\/\d{1,2}\/(?:20)?\d\d)\b/g, (_, d) => value("date", d));
  t = t.replace(NUMBERED, (_, thing, n) => (which.push(`${thing} ${n}`), `${thing} `));
  t = t.replace(/\b(in|for) (20\d\d)\b/g, (_, word, y) => (which.push(`year ${y}`), `${word} `));
  t = t.replace(SHORT_MONTH, (m) => value("month", MONTHS.findIndex((x) => x.startsWith(m.slice(0, 3))) + 1));
  // "may" is a month only beside a day
  t = t.replace(/\bmay\b(?= ?\d)|(?<=\d(?:st|nd|rd|th)? )may\b/g, () => value("month", 5));
  t = t.replace(/(?<![a-z\d])(\d+(?:,\d{3})*(?:\.\d+)?)(k|m)?(?:st|nd|rd|th)?( ?%)?(?![a-z\d])/g, (_, n, size, pct) =>
    value(pct ? "percent" : "number", Number(n.replace(/,/g, "")) * (size === "k" ? 1e3 : size === "m" ? 1e6 : 1)),
  );
  t = t.replace(/\b(twenty|thirty) (\w+)\b/g, (all, tens, unit) => {
    const i = ORDINALS.indexOf(unit) >= 0 ? ORDINALS.indexOf(unit) + 1 : COUNTS.indexOf(unit);
    return i > 0 && i < 10 ? value("number", (tens === "twenty" ? 20 : 30) + i) : all;
  });
  t = t.replace(/[a-z]+/g, (w) => {
    if (w !== "may" && MONTHS.includes(w)) return value("month", MONTHS.indexOf(w) + 1);
    const day = DAYS.indexOf(w.replace(/s$/, ""));
    if (day >= 0) return value("day", day);
    if (ORDINALS.includes(w)) return value("number", ORDINALS.indexOf(w) + 1);
    if (COUNTS.indexOf(w) > 1) return value("number", COUNTS.indexOf(w));
    if (EVERY.includes(w)) return value("every", w === "annually" ? "yearly" : w);
    if (PARTS.includes(w)) return value("part", w);
    return w;
  });
  const instead = /\binstead\b/.test(t);
  const topics = new Set([...subjectWords(t)].filter((w) => !FILLER.has(w)));
  // short codes such as q1 or v2 say which thing is meant
  for (const code of t.match(/\b[a-z]+\d+\b/g) ?? []) topics.add(code);
  return { topics, values, no, names, instead, which: which.sort().join() };
}

const lacking = (a: Set<string>, b: Set<string>): string[] => [...a].filter((x) => !b.has(x));
const kind = (v: string): string => v.slice(0, v.indexOf(":"));

/** Two numbered things (invoice 1041, invoice 1042) are never the same subject, however alike the words. */
export function otherThing(a: string, b: string): boolean {
  const x = read(a).which,
    y = read(b).which;
  return x !== "" && y !== "" && x !== y;
}

export function disagree(a: string, b: string): boolean {
  const x = read(a),
    y = read(b);
  if (x.topics.size === 0 || y.topics.size === 0 || x.which !== y.which) return false;
  const onlyX = lacking(x.topics, y.topics),
    onlyY = lacking(y.topics, x.topics);
  const valuesX = lacking(x.values, y.values),
    valuesY = lacking(y.values, x.values);
  const sameTopics = onlyX.length === 0 && onlyY.length === 0;
  const sameValues = valuesX.length === 0 && valuesY.length === 0;
  if (x.no !== y.no) return sameTopics && sameValues;
  // each side says a value of one kind that the other does not
  if (!sameValues) return sameTopics && valuesX.some((v) => valuesY.some((w) => kind(v) === kind(w)));
  // one choice for another: both are names, or one side says it replaces
  if (onlyX.length !== 1 || onlyY.length !== 1 || x.topics.size < 3) return false;
  return (x.instead || y.instead) || (x.names.has(onlyX[0]!) && y.names.has(onlyY[0]!));
}
