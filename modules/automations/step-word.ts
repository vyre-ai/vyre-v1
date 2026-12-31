// Whose word a message step is, so the agent it names can go on with that person's work. Everything that leads to the step must be theirs: they wrote it, or they turned it on as it stands. Nothing an agent sends is read here.
import { agentChoices, poolOf, WHOLE, poolWithStep, withWhole, writerOf, wroteWhole, type StepAuthor } from "./authors.ts";
import { readsIn } from "./pieces.ts";
import type { Db, Definition, Node, RunLink } from "./projections.ts";

/** `look`: something from outside may have had a hand in it, so each serious step is looked at first. */
export interface StepWord {
  person: string;
  root: string;
  look?: true;
}

const saysIt = (n: Node): boolean => n.key === "post_message" && typeof n.input["text"] === "string";
const fromRun = (n: Node): boolean => (n.branches ?? []).length > 0 || readsIn(n).some((r) => r.root !== "run" && r.root !== "now");
/** They wrote this part, or an agent did and they pressed it as it stands. */
const theirs = (w: StepAuthor | undefined, person: string): boolean =>
  w !== undefined && (w.person ? w.by === person : w.pressed === true && w.seen?.includes(person) === true);
/** Words an agent brought in, unless it is known that it had read nothing from outside. */
const maybeOutside = (w: StepAuthor | undefined): boolean => w?.answer !== undefined || (w?.person === false && w.outside !== false);

/** The origin of a Run the timer started (host/src/seams/automation-schedule.ts). */
const TIMER = "schedule";
const ROOT = /^(run_[^/]+)\/(.+)$/;
/** The message steps of a Run that are this person's word. A step that is not here is nobody's. A Run with any origin but the timer's was set off by an agent, a journey, a program on the server or another automation: an agent may stand behind it. */
export function messageStepWords(db: Db, link: RunLink, def: Definition): Record<string, StepWord> {
  const says = def.nodes.filter(saysIt);
  const person = link.principal.id;
  if (says.length === 0 || link.principal.kind !== "person" || link.chosenBy || (link.origin ?? TIMER) !== TIMER || link.depth > 0) return {};
  const pool = poolOf(db, link);
  const writers = [
    ...def.nodes.map((n) => writerOf(poolWithStep(pool, n)?.authors, n.id)),
    ...WHOLE.map((part) => wroteWhole(withWhole(pool, def, part), part)),
  ];
  if (!writers.every((w) => theirs(w, person)) || agentChoices(db, link, def).any) return {};
  const look = link.trigger !== "schedule" || link.test || writers.some(maybeOutside) || def.nodes.some(fromRun);
  return Object.fromEntries(says.map((n) => [n.id, { person, root: `${link.runId}/${n.id}`, ...(look ? { look: true as const } : {}) }]));
}

/** The words of that step as they were saved, with its blanks still open: what a mail or a form filled in is never told as the person's words. Told to that person only. */
export function savedWords(root: string, person: string | undefined, plan: (runId: string) => { link: RunLink; definition: Definition } | undefined): { text?: string } {
  const [, runId, nodeId] = ROOT.exec(root) ?? [];
  const p = runId === undefined ? undefined : plan(runId);
  if (!p || person === undefined || p.link.principal.kind !== "person" || p.link.principal.id !== person) return {};
  const n = p.definition.nodes.find((x) => x.id === nodeId && saysIt(x));
  return n ? { text: n.input["text"] as string } : {};
}
