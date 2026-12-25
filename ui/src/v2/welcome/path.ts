// Which step comes next, which came before, and what is remembered. No page here, only the rules.
import type { Facts, Fix, How, Saved, StepKey } from "./types.ts";

const ORDER: Record<How, readonly StepKey[]> = {
  new: ["door", "you", "key", "license", "face", "ai", "chats", "knows"],
  invited: ["door", "you", "key", "face", "ai", "chats", "knows"],
  have: ["door", "you", "face", "ai"],
};
/** The step that ends with an account. Nobody goes back past it. */
const ACCOUNT: Record<How, StepKey> = { new: "key", invited: "key", have: "you" };

export interface World {
  /** The step is part of this page. */
  has(k: StepKey): boolean;
  needsLicense: boolean;
  /** There is an account. */
  claimed: boolean;
}

const past = (k: StepKey, how: How): boolean => ORDER[how].indexOf(k) > ORDER[how].indexOf(ACCOUNT[how]);
const open = (k: StepKey, w: World): boolean => w.has(k) && (k !== "license" || w.needsLicense);

/** The step after `at`, or home. A step with nothing left to ask is passed over. */
export function next(at: StepKey, f: Facts, w: World): StepKey | "home" {
  const order = ORDER[f.how];
  const settled = (k: StepKey): boolean => (k === "face" && Boolean(f.agent?.id)) || (k === "ai" && f.awake === true) || (k === "knows" && !f.known && !f.apps?.length && !f.about?.trim());
  return order.slice(order.indexOf(at) + 1).find((k) => open(k, w) && !settled(k)) ?? "home";
}

/** "Later" on the AI or the chats leaves nothing for the steps that follow, so it ends at home. */
export const skip = (at: StepKey, f: Facts, w: World): StepKey | "home" => (at === "ai" || at === "chats" ? "home" : next(at, f, w));

/** The step before `at`, or null where there is no way back. A license that was given is not asked for again. */
export function before(at: StepKey, f: Facts, w: World): StepKey | null {
  const order = ORDER[f.how];
  return (
    order
      .slice(0, Math.max(0, order.indexOf(at)))
      .reverse()
      .find((k) => k !== "license" && open(k, w) && !(k === "ai" && f.awake === true) && !(w.claimed && !past(k, f.how))) ?? null
  );
}

/** Where a person who saved nothing begins. */
export function first(f: Facts, w: World): StepKey | "home" {
  return ORDER[f.how].find((k) => open(k, w) && !(w.claimed && !past(k, f.how))) ?? "home";
}

/** Only these facts are kept: no photo, and nothing a step added by mistake. */
export function keep(at: StepKey | "home", f: Facts): Saved {
  const { how, name, company, about, agent, awake, apps, work, saving, known, fixes, left } = f;
  return {
    // the recovery key is made in its step and never kept, so a person who closed the app there chooses a password again
    at: at === "key" ? "you" : at,
    facts: {
      how,
      name,
      ...(company !== undefined ? { company } : {}),
      ...(about !== undefined ? { about } : {}),
      ...(agent ? { agent: { id: agent.id, name: agent.name, face: agent.face } } : {}),
      ...(awake !== undefined ? { awake } : {}),
      ...(apps ? { apps: [...apps] } : {}),
      ...(work ? { work: [...work] } : {}),
      ...(saving?.length ? { saving: [...saving] } : {}),
      ...(known ? { known } : {}),
      ...(fixes?.length ? { fixes: fixes.map(({ line, parts }) => ({ line, parts: [...parts] })) } : {}),
      ...(left?.length ? { left: [...left] } : {}),
    },
  };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const fixesOf = (v: unknown): Fix[] => (Array.isArray(v) ? v.map(rec).map((x) => ({ line: str(x["line"]), parts: strings(x["parts"]) })).filter((x) => x.line) : []);

function factsOf(v: unknown): Facts {
  const r = rec(v);
  const how = str(r["how"]);
  const a = rec(r["agent"]);
  return {
    how: how === "invited" || how === "have" ? how : "new",
    name: str(r["name"]),
    ...(str(r["company"]) ? { company: str(r["company"]) } : {}),
    ...(str(r["about"]) ? { about: str(r["about"]) } : {}),
    ...(str(a["face"]) ? { agent: { id: str(a["id"]), name: str(a["name"]), face: str(a["face"]) } } : {}),
    ...(typeof r["awake"] === "boolean" ? { awake: r["awake"] } : {}),
    ...(Array.isArray(r["apps"]) ? { apps: r["apps"].filter((x): x is string => typeof x === "string") } : {}),
    ...(Array.isArray(r["work"]) ? { work: r["work"].filter((x): x is string => typeof x === "string") } : {}),
    ...(Array.isArray(r["saving"]) ? { saving: strings(r["saving"]) } : {}),
    ...(r["known"] === true ? { known: true } : {}),
    ...(Array.isArray(r["fixes"]) ? { fixes: fixesOf(r["fixes"]) } : {}),
    ...(Array.isArray(r["left"]) ? { left: strings(r["left"]) } : {}),
  };
}

/** Where the person was. A place that no longer fits (the account came since, or is gone) becomes the nearest one that does. */
export function resume(saved: unknown, w: World): { at: StepKey | "home"; facts: Facts } {
  const facts = factsOf(rec(saved)["facts"]);
  const at = str(rec(saved)["at"]);
  if (at === "home" && w.claimed) return { at, facts };
  const known = ORDER[facts.how].find((k) => k === at);
  if (known && open(known, w) && past(known, facts.how) === w.claimed) return { at: known, facts };
  return { at: first(facts, w), facts };
}
