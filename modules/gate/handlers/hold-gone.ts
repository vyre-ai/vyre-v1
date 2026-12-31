// The name of the one thing a held delete is about, looked up by the server. A person may say yes to it on a slim bar only when this found it (lib/gone-words.ts).
import { GONE, goneId } from "../../../lib/gone-words.ts";
import { thingName } from "../../../lib/thing-name.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import type { GateCtx } from "../projections.ts";
import { readAsOne } from "./hold-rows.ts";

/** A name longer than this is not said at all: a name cut short could be another thing's. */
const LONGEST = 200;

/** Undefined when anybody in `readers` may not read it, or they do not all read the same: the card then says that the name is not known. */
export async function goneName(ctx: GateCtx, cap: string, input: unknown, readers: readonly { kind: string; id: string }[]): Promise<string | undefined> {
  const call = (input ?? {}) as Record<string, unknown>;
  const id = goneId(cap, call);
  if (!id || !ctx.readAs || readers.length === 0 || readers.some((r) => r.kind !== "person")) return undefined;
  const nameFor = (person: string): Promise<string | undefined> => {
    const read = (of: string, i: Record<string, unknown>) => readAsOne(ctx, person, of, i);
    return GONE[cap]!.type === "vault_item" ? read("vault.item.get", { itemId: id }).then((r) => (r["item"] as { name?: string } | undefined)?.name) : thingName(read, { type: GONE[cap]!.type, id });
  };
  const names = await Promise.all([...new Set(readers.map((r) => r.id))].map(nameFor));
  const name = names[0];
  return name && name.length <= LONGEST && names.every((n) => n === name) ? visibleText(name.trim(), LONGEST) : undefined;
}
