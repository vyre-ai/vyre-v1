// The backup model, and which of a person's own accounts waits for when the others are full.
import type { CapMap } from "../../../../../generated/types.ts";
import { brandOf } from "../../../../../ui/src/Composer/parts.tsx";

type Fallback = CapMap["engine.defaults.get"]["out"]["fallback"];
type Account = Pick<
  CapMap["engine.accounts.list"]["out"]["accounts"][number],
  "ref" | "driver" | "provider" | "title" | "name" | "mine" | "spaceKey" | "aliases"
>;

const family = (p: string): string => brandOf(p.replace(/-/g, "_")) ?? p;

/** The picker beside the backup model; null when there is nothing to choose. */
export function backupAccountChoice(
  fallback: Fallback,
  accounts: readonly Account[],
): { value: string; options: { value: string; label: string }[] } | null {
  const first = fallback[0];
  if (!first) return null;
  const own = accounts.filter(
    (a) => a.mine && a.spaceKey !== true && family(a.provider ?? a.driver) === family(first.provider),
  );
  const named = first.accountRef;
  const chosen = named ? own.find((a) => a.ref === named || a.aliases?.includes(named)) : undefined;
  if (own.length < 2 && !chosen) return null;
  return {
    value: chosen?.ref ?? "",
    options: [{ value: "", label: "Any" }, ...own.map((a) => ({ value: a.ref as string, label: a.name ?? a.title }))],
  };
}

/** The order to save after picking an account for the backup model; an empty ref means any of them. */
export function fallbackWithAccount(fallback: Fallback, ref: string): Fallback {
  const [first, ...rest] = fallback;
  if (!first) return fallback;
  const { provider, model } = first;
  return [{ provider, model, ...(ref ? { accountRef: ref as NonNullable<Fallback[number]["accountRef"]> } : {}) }, ...rest];
}

/** The order to save after picking another backup model. A named account stays only with its own provider. */
export function fallbackWithModel(fallback: Fallback, provider: string, model: string): Fallback {
  const [first, ...rest] = fallback;
  const ref = first && first.provider === provider ? first.accountRef : undefined;
  return [{ provider, model, ...(ref ? { accountRef: ref } : {}) }, ...rest];
}
