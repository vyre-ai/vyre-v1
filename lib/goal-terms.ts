// What a person says yes to when an agent asks to start a drafted goal. The Gate writes these terms into the held call, the card shows them, and the goal checks that they still are its terms when the yes arrives.
import { canonical } from "./canonical.ts";
import { allowsWords } from "./goal-allows.ts";

export interface GoalTerms {
  title: string;
  line: string;
  outcome?: string;
  deadline: number;
  spendMicros?: number;
  turns?: number;
  steps: string[];
  /** What it may do once it runs again, in words. Only the Gate adds it, to the question to start a paused goal. */
  may?: string[];
  /** a hash of everything an edit of the goal can change, also what the card does not show */
  print: string;
}
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});

/** Every field goals.update may change. What an owner granted is left out: a draft has granted nothing. */
const FIELDS = [
  "id",
  "title",
  "outcome",
  "finish",
  "deadline",
  "owner",
  "leadAgentId",
  "helpers",
  "projectId",
  "recordIds",
  "budget",
  "rhythm",
  "zone",
  "quiet",
  "permissions",
  "stuckAfter",
] as const;

/** The terms of a goal as goals.get answers it; null when the answer holds no goal. */
export async function goalTerms(got: unknown): Promise<GoalTerms | null> {
  const goal = obj(obj(got)["goal"]);
  const line = obj(goal["finish"])["line"];
  if (typeof goal["id"] !== "string" || typeof goal["title"] !== "string") return null;
  if (typeof line !== "string" || typeof goal["deadline"] !== "number") return null;
  const plan = Array.isArray(obj(got)["draftPlan"]) ? (obj(got)["draftPlan"] as unknown[]) : [];
  const all: Obj = { plan };
  for (const f of FIELDS) all[f] = goal[f];
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(all)));
  const budget = obj(goal["budget"]);
  return {
    title: goal["title"],
    line,
    ...(typeof goal["outcome"] === "string" ? { outcome: goal["outcome"] } : {}),
    deadline: goal["deadline"],
    ...(typeof budget["spendMicros"] === "number" ? { spendMicros: budget["spendMicros"] } : {}),
    ...(typeof budget["turns"] === "number" ? { turns: budget["turns"] } : {}),
    steps: plan.map((s) => String(obj(s)["title"] ?? "")),
    print: Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

export const sameTerms = (a: unknown, b: GoalTerms): boolean =>
  typeof a === "object" && a !== null && canonical(a) === canonical(b);

const byWords = (at: number): string =>
  new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const dollars = (micros: number): string => `$${(micros / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** "$5, at most 10 turns"; nothing when it holds anything else, so the card then shows it as it was sent. */
function budgetWords(budget: unknown): string {
  const b = obj(budget);
  const known = Object.entries(b).every(([k, v]) => (k === "spendMicros" || k === "turns") && typeof v === "number");
  if (!known) return "";
  return [typeof b["spendMicros"] === "number" ? dollars(b["spendMicros"]) : "", typeof b["turns"] === "number" ? `at most ${b["turns"]} turns` : ""].filter(Boolean).join(", ");
}

/** The fields of a goal an agent wants to set that a card can not show as they were sent: what it would allow, its deadline, its budget, and that it waits for Start. */
export function goalDraftLines(input: Obj): Record<string, { label: string; text: string }> {
  const { permissions, deadline, budget, start } = input;
  const money = budgetWords(budget);
  return {
    ...(money ? { budget: { label: "Budget", text: money } } : {}),
    ...(start === false ? { start: { label: "Starts", text: "Only when Start is pressed" } } : {}),
    ...(Array.isArray(permissions) && permissions.length ? { permissions: { label: "Allowed once it starts", text: permissions.map((p) => allowsWords(obj(p))).join("\n") } } : {}),
    ...(typeof deadline === "number" ? { deadline: { label: "By", text: byWords(deadline) } } : {}),
  };
}

/** The terms as a card shows them to the person who is asked. Empty when the held call carries none. */
export function goalTermLines(shown: unknown): { label: string; text: string }[] {
  const t = obj(shown);
  if (typeof t["title"] !== "string" || typeof t["deadline"] !== "number") return [];
  const steps = Array.isArray(t["steps"]) ? t["steps"].map(String).filter(Boolean) : [];
  const by = byWords(t["deadline"]);
  const spend = t["spendMicros"];
  const rows: [string, unknown][] = [
    ["Goal", t["title"]],
    ["Outcome", t["outcome"]],
    ["Done when", t["line"]],
    ["By", by],
    ["Budget", typeof spend === "number" ? dollars(spend) : ""],
    ["Turns", typeof t["turns"] === "number" ? `At most ${t["turns"]}` : ""],
    ["Steps", steps.join(", ")],
  ];
  const may = Array.isArray(t["may"]) ? t["may"].map(String).filter(Boolean) : [];
  const lines = rows.flatMap(([label, v]) =>
    typeof v === "string" && v !== "" ? [{ label, text: v.length > 240 ? `${v.slice(0, 239).trimEnd()}…` : v }] : [],
  );
  // what the yes gives is never cut
  return may.length ? [...lines, { label: "It may then", text: may.join("\n") }] : lines;
}
