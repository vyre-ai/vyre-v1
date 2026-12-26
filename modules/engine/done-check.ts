// "Done" is checked by Vyre: what an answer says was made (done-claims.ts), when this turn gives a reason to doubt it (done-doubt.ts), is looked up as the person it is for, by plain code. When it is not there the agent hears it before the answer is saved; when it still is not there in
// the answer that goes out, the person gets one line under it. Not sure (a list that can not be read, a name nobody has, an answer that takes too long) says nothing.
import { realClock } from "../../kernel/src/clock/index.ts";
import type { TurnDid } from "../../agent/src/tools/turn-start.ts";
import { claimsIn } from "./done-claims.ts";
import type { Claim } from "./done-claims.ts";
import { alike, bare, doubted } from "./done-doubt.ts";
import { lineToPerson, noteToAgent } from "./done-words.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;
type Named = { id: string; title: string };
const PAGES = 40;
const LONGEST_MS = 4000;
/** What was made a moment ago may not be in the list yet. */
const AGAIN_MS = 300;

/** The whole list, or null when its end was not reached. */
async function whole(call: Call, cap: string, input: object, rows: (page: unknown) => Named[]): Promise<Named[] | null> {
  const all: Named[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const r = await call(cap, { ...input, limit: 500, ...(cursor === undefined ? {} : { cursor }) });
    all.push(...rows(r));
    cursor = (r as { next?: string } | null)?.next;
    if (cursor === undefined) return all;
  }
  return null;
}
const projectsOf = (r: unknown): Named[] => (r as { projects: { projectId: string; title: string }[] }).projects.map((p) => ({ id: p.projectId, title: p.title }));
const peopleOf = (r: unknown): Named[] => (r as { people: { id: string; name: string }[] }).people.map((p) => ({ id: p.id, title: p.name }));
const agentsOf = (r: unknown): Named[] => (r as { agents: { agentId: string; name: string }[] }).agents.map((a) => ({ id: a.agentId, title: a.name }));

async function missingOf(call: Call, claims: readonly Claim[]): Promise<Claim[]> {
  const needs = (k: "project" | "agent"): boolean => claims.some((c) => c.kind === k || c.kind === "member");
  const [open, archived, agents] = await Promise.all([
    needs("project") ? whole(call, "projects.list", {}, projectsOf) : [],
    needs("project") ? whole(call, "projects.list", { archived: true }, projectsOf) : [],
    needs("agent") ? whole(call, "agents.list", { teammates: "include" }, agentsOf) : [],
  ]);
  const projects = open === null || archived === null ? null : [...open, ...archived];
  /** Null: the list was not read whole, or holds one whose name this person may not see. */
  const find = (list: Named[] | null, name: string): Named[] | null =>
    list === null || bare(name) === "" || list.some((x) => bare(x.title) === "") ? null : list.filter((x) => alike(x.title, name));
  const out: Claim[] = [];
  for (const c of claims) {
    if (c.kind !== "member") {
      if (find(c.kind === "project" ? projects : agents, c.name)?.length === 0) out.push(c);
      continue;
    }
    // the whole name: "Scout notes" is no agent called Scout
    const who = (find(agents, c.name) ?? []).filter((a) => bare(a.title) === bare(c.name));
    const where = find(projects, c.project) ?? [];
    // a person, or a name nobody has: not ours to judge. A project that is not there is a claim of its own
    if (who.length === 0 || where.length === 0) continue;
    const on = await Promise.all(where.map(async (p) => ((await call("projects.members.list", { projectId: p.id })) as { members: { principal: string }[] }).members));
    if (on.flat().some((m) => who.some((a) => m.principal === a.id))) continue;
    // a person on it may have the same name as the agent: then the answer can be about them
    const persons = on.flat().filter((m) => m.principal.startsWith("usr_"));
    const named = persons.length === 0 ? [] : await whole(call, "members.list", {}, peopleOf);
    if (named === null || named.some((p) => bare(p.title) === bare(c.name) && persons.some((m) => m.principal === p.id))) continue;
    out.push(c);
  }
  return out;
}

/** What `look` finds, or nothing when it takes too long. */
async function inTime(look: Promise<Claim[]>, ms: number): Promise<Claim[]> {
  let giveUp = (): void => {};
  const late = new Promise<Claim[]>((r) => (giveUp = () => r([])));
  const timer = realClock.setTimer(ms, () => giveUp());
  try {
    return await Promise.race([look, late]);
  } finally {
    timer.cancel();
  }
}

export async function checkDone(
  d: { call: Call; /** one line of Vyre's own under the answer */ line: (text: string) => void; pause?: (ms: number) => Promise<void>; longestMs?: number },
  q: { reply: string; last: boolean; /** what the person just wrote */ asked: string; /** what the agent did in this turn */ did: readonly TurnDid[] },
): Promise<string | null> {
  const claims = doubted(claimsIn(q.reply), q.asked, q.did);
  if (claims.length === 0) return null;
  const pause = d.pause ?? realClock.sleep;
  const look = async (): Promise<Claim[]> => {
    const first = await missingOf(d.call, claims);
    if (first.length === 0) return first;
    await pause(AGAIN_MS);
    return missingOf(d.call, first);
  };
  // standard-ok: a list that can not be read is "not sure", and that says nothing by design
  const missing = await inTime(look().catch(() => []), d.longestMs ?? LONGEST_MS);
  if (missing.length === 0) return null;
  if (!q.last) return noteToAgent(missing);
  d.line(lineToPerson(missing));
  return null;
}
