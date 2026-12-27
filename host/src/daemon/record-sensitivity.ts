import type { Store, TypeDef } from "../../../kernel/src/store/types.ts";
import { fail } from "../routes/errors.ts";
const LABELS: Readonly<Record<string, number>> = { public: 0, internal: 1, confidential: 2, restricted: 3 };
/** The label each field of this type has in its schema; one that can not be read counts as the highest. */
export const sensitivityOf = (definition: TypeDef): Readonly<Record<string, number>> =>
  Object.fromEntries(
    definition.fields.map((field) => [
      field.name,
      field["sensitivity"] === undefined ? 0 : typeof field["sensitivity"] === "string" ? (LABELS[field["sensitivity"]] ?? 3) : 3,
    ]),
  );
/** Read classification from the canonical typed schema, not its display label. */
export async function recordSensitivity(
  store: Store,
  type: string,
  trace = "",
): Promise<Readonly<Record<string, number>>> {
  const definition = (await store.types()).find((definition) => definition.name === type);
  if (!definition) throw fail("permission.no_grant", trace, { message: "This record type is no longer available." });
  return sensitivityOf(definition);
}
