// The Space's AI rules as the server holds them, shared by the two sections that change them. A save is read back: a rule the server did not keep is said, never shown as saved.
import { NOT_SAVED, read, why } from "./ai-kit.ts";
import type { Data } from "./ai-kit.ts";

export interface Policy { allowedProviders: string[]; allowedModels: string[]; labelProviders: Record<string, string[]> }

const canon = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    Array.isArray(x) ? [...x].sort() : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);

export interface PolicyStore {
  now(): Policy | null;
  load(): Promise<void>;
  /** Empty when the server kept it; otherwise what to tell the person. */
  save(change: Partial<Policy>): Promise<string>;
}

export function createPolicy(data: Data): PolicyStore {
  let policy: Policy | null = null;
  const load = async (): Promise<void> => {
    const p = await read<Policy>(data, "ai.policy");
    policy = p && Array.isArray(p.allowedProviders) && Array.isArray(p.allowedModels) ? p : null;
  };
  return {
    now: () => policy,
    load,
    async save(change) {
      try {
        await data.act("ai.policy-set", change);
      } catch (e) {
        return why(e);
      }
      await load();
      const kept = policy !== null && (Object.keys(change) as (keyof Policy)[]).every((k) => canon(policy![k]) === canon(change[k]));
      return kept ? "" : NOT_SAVED;
    },
  };
}
