// The things the business is made of. Nothing is stored here: every list is a thing, its relation fields are how things connect, and an approved meaning that counts rows names a kind of it.
import { listNumbers } from "./meanings.ts";
import { insider } from "../projections.ts";
import type { NumbersCtx } from "../projections.ts";

interface Listed {
  key: string;
  title: string;
  plural: string;
  system?: boolean;
  fields: Array<{ type: string; title: string; options?: { target?: string } }>;
}

/** What can be done to a thing, asked for the caller: a yes that is still needed counts as can. */
const ACTIONS = [
  ["add", "records.create", "records.create"],
  ["change", "records.edit", "records.update"],
  ["remove", "records.delete", "records.delete"],
] as const;

export async function things(ctx: NumbersCtx) {
  // who is not in the company is shown no picture of it
  if (!insider(ctx)) return { things: [] };
  // both reads run as the caller, so a list or meaning they may not see is not there
  const { types } = (await ctx.call("schema.describe", {})) as { types: Listed[] };
  const { numbers } = await listNumbers(ctx);
  const kinds = numbers.flatMap((n) =>
    n.meaning && n.meaning.rule.kind === "records" && n.meaning.rule.sum === undefined
      ? [{ list: n.meaning.rule.type, name: n.name, sentence: n.meaning.sentence, version: n.version }]
      : [],
  );
  return {
    things: types
      .map((d) => ({
        list: d.key,
        one: d.title,
        many: d.plural,
        kinds: kinds.filter((k) => k.list === d.key).map(({ list: _, ...kind }) => kind),
        links: d.fields.flatMap((f) =>
          f.type === "relation" && f.options?.target ? [{ to: f.options.target, via: f.title }] : [],
        ),
        can: ACTIONS.filter(
          ([, perm, cap]) =>
            ctx.authorize({ perm, level: "edit", cap }, { type: "record_type", id: d.key }).effect !== "deny",
        ).map(([word]) => word),
        system: d.system === true,
      }))
      // Vyre's own lists are not the business's things, until the company gives one a meaning
      .filter((t) => !t.system || t.kinds.length > 0)
      .map(({ system: _, ...thing }) => thing),
  };
}
