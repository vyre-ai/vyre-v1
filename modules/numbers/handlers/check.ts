// A rule is refused unless the list and fields it names are really there, so no meaning can point at something made up.
import { raise } from "../projections.ts";
import type { NumbersCtx, Rule } from "../projections.ts";

interface TypeDetail {
  type?: { fields?: Array<{ key: string; type: string }> };
}

export async function checkRule(ctx: NumbersCtx, rule: Rule): Promise<Rule> {
  const bad = (why: string): never => raise(ctx, "validation.precondition_failed", why);
  if (rule.kind !== "records") return { kind: rule.kind };
  if (!rule.type) return bad("Say which list this number is counted from.");
  const detail = (await ctx.call("schema.types.get", { type: rule.type })) as TypeDetail;
  const fields = new Map((detail.type?.fields ?? []).map((f) => [f.key, f.type]));
  if (rule.by !== undefined && !["date", "datetime"].includes(fields.get(rule.by) ?? ""))
    return bad(`"${rule.by}" is not a date on that list.`);
  if (rule.sum !== undefined && !["number", "money"].includes(fields.get(rule.sum) ?? ""))
    return bad(`"${rule.sum}" is not a number or an amount on that list.`);
  // counting it once proves the filter can be read
  await ctx.call("records.counts", { type: rule.type, ...(rule.filter !== undefined ? { filter: rule.filter } : {}) });
  return rule;
}
