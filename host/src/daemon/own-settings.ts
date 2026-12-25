// A person's own setting that an agent may ask to change ("set my time zone to Bangkok"). The question goes to that person alone, and their yes makes the change as them (host/src/invoke.ts).
// Only what is about the person and how Vyre looks to them. A setting that decides what agents may do, or where questions and messages go, stays the person's own to open and change.
import type { CtxSeed } from "../invoke.ts";

const MAY_ASK: ReadonlySet<string> = new Set([
  "appearance.look",
  "appearance.skin",
  "profile.display_name",
  "profile.pronouns",
  "profile.timezone",
  "profile.title",
]);

/** The agent's own call in a chat, for the person it works for, and not one a yes already covers. */
export const asksForItself = (seed: CtxSeed, depth: number): boolean =>
  depth === 0 && seed.approval === undefined && seed.step === undefined && seed.principal.kind === "agent" && seed.thread !== undefined && seed.actingFor?.startsWith("usr_") === true;

/** The agent's own call in a chat, for the person it works for, with a value the question can show whole. */
export function asksOwnSetting(cap: string, input: unknown, seed: CtxSeed, depth: number): boolean {
  if (cap !== "settings.set" || !asksForItself(seed, depth)) return false;
  const i = (input ?? {}) as { key?: unknown; value?: unknown };
  return typeof i.key === "string" && MAY_ASK.has(i.key) && typeof i.value === "string" && i.value.length <= 60;
}
