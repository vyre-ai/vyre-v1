// What the Share window knows about one thing: who can open it now, what can be taken back here, and the one line that says it.
import { whoName } from "../../../../lib/who.ts";
export interface Subject {
  kind: string;
  id: string;
}
/** One share made on the thing itself, so it can be taken back here. */
export interface Direct {
  grantId: string;
  subject: Subject;
  level: string;
}
export type Mode = "only" | "people" | "everyone";
export interface Shares {
  mode: Mode;
  direct: readonly Direct[];
  everyone: boolean;
  /** Who can open it besides the person looking, by name. */
  others: readonly string[];
  /** Somebody gets in through its folder; that is changed on the folder. */
  fromFolder: boolean;
  canShare: boolean;
}
export const EVERYONE: Subject = { kind: "group", id: "grp_everyone" };

interface Answer {
  shares?: { grant: { id: string; subject: Subject; level: string }; through: string }[];
  can?: { share?: boolean };
}

/** `own` is the person's own assistant: it comes into their folders with them, so it is not somebody to take out there. */
export function readShares(answer: unknown, me: string, names: ReadonlyMap<string, string>, own: ReadonlySet<string> = new Set()): Shares {
  const a = (answer ?? {}) as Answer;
  const all = a.shares ?? [];
  const direct = all.filter((x) => x.through === "direct" || x.through === "group").map((x) => ({ grantId: x.grant.id, subject: x.grant.subject, level: x.grant.level }));
  const isEveryone = (s: Subject): boolean => s.kind === EVERYONE.kind && s.id === EVERYONE.id;
  const everyone = all.some((x) => isEveryone(x.grant.subject));
  const others = new Map<string, string>();
  for (const x of all) {
    const s = x.grant.subject;
    if (s.id === me || isEveryone(s)) continue;
    others.set(s.id, names.get(s.id) ?? (s.kind === "group" ? "a group" : s.kind === "role" ? "a role" : whoName(s.id)));
  }
  const picked = direct.filter((d) => d.subject.id !== me);
  // another person's thing is never "only you", even when the one share there is to see is your own
  const theirs = all.some((x) => x.through === "owner" && x.grant.subject.id !== me);
  return {
    mode: direct.some((d) => isEveryone(d.subject)) ? "everyone" : picked.length || theirs ? "people" : "only",
    direct: picked,
    everyone,
    others: [...others.values()],
    fromFolder: all.some((x) => x.through === "folder" && x.grant.subject.id !== me && !own.has(x.grant.subject.id)),
    canShare: a.can?.share !== false,
  };
}

const joined = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function line(s: Shares, space: string): string {
  if (s.everyone) return `Everyone in ${space} can see it.`;
  if (!s.others.length) return "Only you can see it now.";
  const shown = s.others.length > 3 ? [...s.others.slice(0, 2), `${s.others.length - 2} others`] : s.others;
  return `${joined(["You", ...shown])} can see it.`;
}

/** What to say once the window closes, about a thing called `name`. */
export function outcome(s: Shares, name: string, space: string): string {
  if (s.mode === "everyone") return `${name} is open to everyone in ${space}.`;
  if (s.mode === "only") return s.others.length ? `${joined(["You", ...s.others])} can see ${name}.` : `Only you can see ${name} now.`;
  return `${name} is shared with ${s.others.length > 3 ? `${s.others.length} people` : joined(s.others)}.`;
}
