// A rule in plain words becomes a check that code does. The whole sentence has to be understood: a word left over ("spending on Rook", "unless") would make the check a different rule than the one the
// person wrote, so then there is no check and the person is told what Vyre can check today. No model is asked.
export type Scope = "space" | "project" | "thread";
export type Period = "day" | "week" | "month";
export type Check =
  | { what: "spend"; micros: number; orMore: boolean; period: Period }
  | { what: "tasks"; which: "open" | "late"; count: number; orMore: boolean };

const ASK = /^(?:(?:tell|warn|alert|notify) me|let me know) (?:if|when|as soon as|once) /;
const PASSES = "passes|goes over|goes above|goes past|is over|is above|is more than|exceeds";
const REACHES = "reaches|hits|is at least";
const MONEY = "\\$ ?(\\d+|\\d{1,3}(?:,\\d{3})+)(\\.\\d{1,2})?";
const PER = "(?:per|a|each|every|in a|in one|in any|within a|in a single) (day|week|month)";
const HERE = "(?: (?:in|on|for) (?:this|the) (project|space|chat|thread))?";
const SPEND = new RegExp(`^(?:the |our |total |ai )*(?:spending|spend|cost)${HERE} (?:(${PASSES})|(${REACHES})) ${MONEY} ${PER}$`);
const NEVER_SPEND = new RegExp(`^(?:never|do not|don't) spend (?:more than|over) ${MONEY} ${PER}$`);
const TASKS = /^(?:there are |we have )?(more than|over|at least) (\d{1,4}) (?:(open|late|overdue) tasks|tasks are (open|late|overdue))$/;
const ANY_LATE = /^(?:a|any) task (?:is|gets|becomes) (?:late|overdue)$/;

const PLACE: Record<string, Scope> = { project: "project", space: "space", chat: "thread", thread: "thread" };
const micros = (whole: string, cents: string | undefined): number => Math.round(Number(`${whole.replaceAll(",", "")}${cents ?? ""}`) * 1_000_000);
/** Larger than any real budget, and still an exact number of millionths. */
const MOST = 1_000_000_000 * 1_000_000;

function spend(amount: number, orMore: boolean, period: string): Check | null {
  return amount > 0 && amount <= MOST ? { what: "spend", micros: amount, orMore, period: period as Period } : null;
}

/** What code checks for this rule, or null when the sentence is not one it understands whole. */
export function checkOf(text: string, scope: Scope): Check | null {
  const plain = text.toLowerCase().replaceAll("\u2019", "'").replace(/\s+/g, " ").trim().replace(/[.!]$/, "");
  const said = plain.replace(/^(?:hey |hi )?watchdog[,:]? /, "").replace(/^please /, "");
  const never = NEVER_SPEND.exec(said);
  if (never) return spend(micros(never[1]!, never[2]), false, never[3]!);
  if (!ASK.test(said)) return null;
  const rest = said.replace(ASK, "");
  const s = SPEND.exec(rest);
  if (s) return s[1] !== undefined && PLACE[s[1]] !== scope ? null : spend(micros(s[4]!, s[5]), s[3] !== undefined, s[6]!);
  if (scope !== "project") return null; // tasks are counted for a project
  if (ANY_LATE.test(rest)) return { what: "tasks", which: "late", count: 1, orMore: true };
  const t = TASKS.exec(rest);
  if (!t) return null;
  const count = Number(t[2]);
  const orMore = t[1] === "at least";
  return orMore && count === 0 ? null : { what: "tasks", which: (t[3] ?? t[4]) === "open" ? "open" : "late", count, orMore };
}

const HERE_WORDS: Record<Scope, string> = { space: "this space", project: "this project", thread: "this chat" };
export const dollars = (m: number): string =>
  `$${(m / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: m % 1_000_000 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;

/** The check in words, shown beside the rule, so its writer sees what Vyre really looks at. */
export function checkWords(c: Check, scope: Scope): string {
  const than = c.orMore ? "at least" : "more than";
  if (c.what === "spend") return `Spending in ${HERE_WORDS[scope]} is ${than} ${dollars(c.micros)} in one ${c.period}`;
  if (c.which === "late" && c.count === 1 && c.orMore) return `A task in ${HERE_WORDS[scope]} is late`;
  return `${than === "at least" ? "At least" : "More than"} ${c.count} ${c.count === 1 ? "task" : "tasks"} in ${HERE_WORDS[scope]} ${c.count === 1 ? "is" : "are"} ${c.which}`;
}

export const CAN_CHECK =
  'Vyre cannot check that rule yet, so it was not saved. It can watch spending and tasks, for example "tell me if spending passes $300 in a day" or "tell me if more than 5 tasks are late".';
