// Which of an answer's claims are worth a look. The words of an answer alone do not tell a false "I made it" from a true story about last week, so a claim is only doubted when this turn gives a reason: the person just asked to
// make that thing by its name, or the agent tried to and it failed. What the agent renamed, removed or left waiting for a yes in the same turn explains a name that is not in the lists.
import type { TurnDid } from "../../agent/src/tools/turn-start.ts";
import { ELSEWHERE } from "./done-claims.ts";
import type { Claim } from "./done-claims.ts";

export const bare = (s: string): string =>
  s
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** The same name, or one inside the other: "Garden" and "Garden 2027". */
export const alike = (a: string, b: string): boolean => {
  const [x, y] = [` ${bare(a)} `, ` ${bare(b)} `];
  return x.trim() !== "" && y.trim() !== "" && (x.includes(y) || y.includes(x));
};

/** Calls that make a thing of this kind, and calls after which its name may be another or gone. */
const MAKES = {
  project: /^projects\.(?:create|from_channel)$/,
  agent: /^(?:agents|projects\.teammates)\.create$/,
  member: /^projects\.(?:members\.set|teammates\.create)$/,
} as const;
const CHANGES = {
  project: /^(?:projects\.(?:archive|unarchive|set)$|records\.)/,
  agent: /^(?:agents\.(?:update|delete|delete_for_good|restore|restore_version)|projects\.teammates\.remove)$/,
  member: /^(?:projects\.(?:members|teammates)\.remove|agents\.(?:update|delete))$/,
} as const;

const MAKE = /\b(?:create|make|set up|setup|start|open|add|build|hire|put|invite|assign|new|need|want)\b/;
/** Asked about, asked not to, or asked for words about it: no request to make it. */
const NO_ASK = /\b(?:did|didn|have|has|had|was|were|who|when|why|what|which|how|not|don|never|without|write|draft|mail|email|message|note|post|report|summary|update|list|say|saying|says|tell|that)\b/;

/** "slides for the project", "a page in": what was asked for is something else, and the name only says where or about what. */
const ABOUT = /\b(?:for|about|of|in|on|from|with|to|into|under|inside|at|by|like|using)(?: (?:the|a|an|our|my|your|this|that|new|project|agent|teammate|assistant))* $/;
const KIND = /\b(?:projects?|agents?|teammates?|assistants?|called|named|titled) $/;
/** After a name with no "project" or "agent" before it: the name ends here. "The Pier slides" are slides. */
const ENDS = /^(?:$|(?:project|agent|teammate|assistant|and|or|with|for|to|on|in|as|please|now|too|then|by|so)\b)/;

/** The person asked, in these words, to make the thing with this name. */
export function askedFor(asked: string, name: string): boolean {
  if (bare(name) === "" || ELSEWHERE.test(asked)) return false;
  return asked.split(/(?<=[.!?])\s+|\n/).some((s) => {
    const said = ` ${bare(s)} `;
    const at = said.indexOf(` ${bare(name)} `);
    const before = said.slice(0, at + 1);
    const after = said.slice(at + bare(name).length + 2);
    return at >= 0 && MAKE.test(before) && !NO_ASK.test(before) && !ABOUT.test(before) && (KIND.test(before) || ENDS.test(after));
  });
}

export function doubted(claims: readonly Claim[], asked: string, did: readonly TurnDid[]): Claim[] {
  return claims.filter((c) => {
    const made = did.filter((d) => MAKES[c.kind].test(d.cap));
    // a call that puts someone on a project names them by an id, so it may be about whoever the answer names
    const own = made.filter((d) => (d.name === undefined ? c.kind === "member" : alike(d.name, c.name)));
    if (own.some((d) => d.how === "held")) return false;
    // made, and then given another name or taken away: only a change to that same thing explains it
    const done = own.filter((d) => d.how === "ok");
    if (did.some((d) => d.how !== "failed" && CHANGES[c.kind].test(d.cap) && done.some((m) => sameThing(m, d, c.kind)))) return false;
    if (own.some((d) => d.how === "failed")) return true;
    // something else was made: that explains the name, unless it was asked for as well ("make Pier and Quay", and only Pier is there)
    return askedFor(asked, c.name) && made.every((d) => d.how === "failed" || (d.name !== undefined && askedFor(asked, d.name)));
  });
}

/** Two calls about one thing. Not known is taken as yes: it only keeps the check silent. Two people on one project share the project, so for a member that does not count. */
function sameThing(a: TurnDid, b: TurnDid, kind: Claim["kind"]): boolean {
  const of = (d: TurnDid): string[] => (d.ids ?? []).filter((id) => kind !== "member" || !id.startsWith("prj_"));
  const [x, y] = [of(a), of(b)];
  return x.length === 0 || y.length === 0 || x.some((id) => y.includes(id));
}
