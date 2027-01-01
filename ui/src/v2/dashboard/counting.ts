// Exactly what a meaning counts, in words a person can check before saying yes to it.
import type { Filter, Meaning } from "./queries.ts";

const plain = (key: string): string => key.replace(/_/g, " ");
const shown = (x: unknown): string => (Array.isArray(x) ? x.map(shown).join(" or ") : x === true ? "yes" : x === false ? "no" : typeof x === "object" && x !== null ? JSON.stringify(x) : String(x));
const OPS: Record<string, string> = { eq: "is", ne: "is not", lt: "is under", lte: "is at most", gt: "is over", gte: "is at least", in: "is", contains: "contains", starts: "starts with" };

function where(f: Filter, inside = false): string {
  if ("and" in f || "or" in f) {
    const parts = "and" in f ? f.and : f.or;
    const said = parts.map((p) => where(p, true)).join("and" in f ? " and " : " or ");
    return inside && parts.length > 1 ? `(${said})` : said;
  }
  if ("not" in f) return `not ${where(f.not, true)}`;
  const name = plain(f.field);
  if (f.op === "empty" || f.op === "is_null") return `${name} is empty`;
  if (f.op === "notempty") return `${name} is filled in`;
  if (f.op === "between" && Array.isArray(f.value)) return `${name} is from ${shown(f.value[0])} to ${shown(f.value[1])}`;
  return `${name} ${OPS[f.op] ?? f.op} ${shown(f.value)}`;
}

/** "Counts customers where status is active." */
export function counting(rule: Meaning["rule"], many: string): string {
  const things = many.toLowerCase();
  const what = rule.sum ? `Adds up ${plain(rule.sum)} over ${things}` : `Counts ${things}`;
  const which = rule.filter ? ` where ${where(rule.filter)}` : rule.sum ? "" : ", all of them";
  return `${what}${which}${rule.by ? `, by ${plain(rule.by)}` : ""}.`;
}
