// A person's own setting as a thing that can carry a stranger's words (kernel law 6): their title, their pronouns, their name. It has no id of its own, so its label is kept under the person and the key.
import { fromOutside } from "../../../lib/text-from.ts";
import type { CtxSeed } from "../invoke.ts";

interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): unknown;
}
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v !== null && typeof v === "object" ? (v as Rec) : {});
const MINE = new Set(["settings.set", "settings.reset"]);
/** What Copy from another Space and a teammate's card call the settings they show as words. */
const COPIED: Rec = { name: "profile.display_name", handle: "profile.handle", timezone: "profile.timezone", contact: "profile.contact" };
const PUBLIC: Rec = { title: "profile.title", pronouns: "profile.pronouns", timezone: "profile.timezone", phone: "profile.public_phone" };

export const settingId = (person: string, key: string): string => `setting:${person}/${key}`;

/** An agent is behind this call, also when it runs as the person who allowed it. */
export const agentOf = (seed: CtxSeed): boolean => seed.principal.kind === "agent" || seed.askedBy !== undefined || seed.forAgent !== undefined;

const whose = (seed: CtxSeed): string | undefined => (seed.principal.kind === "person" ? seed.principal.id : seed.actingFor);

/** The person's own setting this call is about. */
export function settingAsked(cap: string, input: unknown, seed: CtxSeed): string[] {
  const person = whose(seed);
  const { key } = rec(input);
  return MINE.has(cap) && person !== undefined && typeof key === "string" ? [settingId(person, key)] : [];
}

function isZone(v: unknown): boolean {
  if (typeof v !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false; // not a zone, so it is words
  }
}
/** A time zone that exists, a switch, a number and one plain word for how Vyre looks tell an agent nothing. */
const saysNothing = (key: string, value: unknown): boolean =>
  value === null ||
  typeof value === "boolean" ||
  typeof value === "number" ||
  (key === "profile.timezone" && isZone(value)) ||
  (key.startsWith("appearance.") && typeof value === "string" && /^[a-z]{1,20}$/.test(value));

/** The people's own settings these events say were changed to something with words in it. */
export const settingsWritten = (events: readonly { type: string; payload: unknown }[]): string[] =>
  events.flatMap((e) => {
    const { key, person, after } = rec(e.payload);
    return e.type === "settings.changed" && typeof person === "string" && typeof key === "string" && !saysNothing(key, after) ? [settingId(person, key)] : [];
  });

/** The people's own settings whose words are in this answer. */
export function settingsShown(cap: string, input: unknown, output: unknown, seed: CtxSeed): string[] {
  const person = whose(seed);
  const named = (of: string, names: Rec): string[] => Object.entries(names).flatMap(([field, key]) => (rec(output)[field] === undefined ? [] : [settingId(of, String(key))]));
  if (cap === "settings.public_of") {
    // these two take the time zone and the working hours out of it, and pass on nothing else
    if (seed.callerModule === "chat" || seed.callerModule === "gate") return [];
    return named(String(rec(input)["personId"]), PUBLIC);
  }
  if (person === undefined) return [];
  if (cap === "settings.copy_source") return named(person, COPIED);
  if (cap === "settings.list") return ((rec(output)["rows"] ?? []) as unknown[]).map((r) => settingId(person, String(rec(r)["key"])));
  return cap === "settings.get" ? [settingId(person, String(rec(input)["key"]))] : settingAsked(cap, input, seed);
}

/** The person changes it themselves, on their own screen: not by a yes, a grant, an automation or another program. */
const byHand = (seed: CtxSeed): boolean =>
  seed.principal.kind === "person" &&
  (seed.origin ?? "user") === "user" &&
  [seed.askedBy, seed.approvedBy, seed.approval, seed.forAgent, seed.setupGrant, seed.run, seed.step, seed.callerCap, seed.outside].every((x) => x === undefined);

/** The labelled setting that the person now writes with their own hand. */
export const takenBack = (db: Db, cap: string, input: unknown, seed: CtxSeed): string | undefined =>
  byHand(seed) ? settingAsked(cap, input, seed).find((i) => fromOutside(db, [i]).size > 0) : undefined;

/** What is there now are the person's own words. A label saved after they began stays: those words may have come on top of theirs. */
export function clearSetting(db: Db, id: string, began: number): void {
  db.run(`DELETE FROM gate_text_source WHERE id = ? AND at < ?`, id, began);
  for (const r of db.all(`SELECT id, ids FROM gate_text_open WHERE "until" < ?`, began) as { id: string; ids: string }[]) {
    const ids = JSON.parse(r.ids) as string[];
    if (ids.includes(id)) db.run(`UPDATE gate_text_open SET ids = ? WHERE id = ?`, JSON.stringify(ids.filter((i) => i !== id)), r.id);
  }
}
