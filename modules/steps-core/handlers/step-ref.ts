// Which step makes a call, who chose its words and what they had read: it travels with the call, so the Gate, a chat and a task can each hold the step to it.
import { asksFirst } from "../../../lib/ask-first.ts";
import { readsOf, textsIn } from "../../../lib/flow-reads.ts";
import { filledByRun } from "../../../lib/step-fields.ts";
import { registry } from "../../../generated/registry.ts";
import type { StepEnv, StepNode } from "./control.ts";

const STEPS = new Map(registry.steps.map((s) => [s.key, s] as const));

/** The step goes along with its call, so the Gate can match the grants the automation holds: a Run acts as a person or a service, and neither says who wrote this step. */
export const stepRef = (env: StepEnv, node: StepNode, yesOf?: string) => {
  const chosen = env.run.chosenBy && filledIn(node) ? env.run.chosenBy : undefined;
  // what each agent behind the step had read goes beside them, not in them: the Gate keeps who they are and never what they read. A yes of the person an agent works for covers what it read for them.
  // What the Run read goes along whatever the words are: a fixed word behind a rule still answers a question about a closed file. The host leaves it out when a person wrote every step: they decided that themselves.
  const all = [...[chosen, env.run.wrote].flatMap((by) => by?.reads ?? []), ...(env.run.read ?? [])].filter((r) => r.person !== yesOf);
  const read = [...new Set(all.map((r) => r.person))].map((person) => ({ person, reads: all.filter((r) => r.person === person).map(({ person: _person, ...r }) => r) }));
  const who = ({ reads: _reads, ...by }: NonNullable<StepEnv["run"]["chosenBy"]>) => by;
  return env.run.automation && env.run.defHash
    ? {
        automationId: env.run.automation,
        nodeId: node.id,
        defHash: env.run.defHash,
        ...(asks(node) ? { ask: true } : {}),
        ...(env.run.byPerson === true ? { byPerson: true } : {}),
        ...(env.run.unkept === true ? { unkept: true } : {}),
        ...(filledByRun(node.key, node.input) ? { filled: true } : {}),
        ...(chosen ? { chosen: who(chosen) } : {}),
        ...(env.run.wrote ? { wrote: who(env.run.wrote) } : {}),
        ...(env.run.typedBy ? { typedBy: env.run.typedBy } : {}),
        ...(env.run.word ? { word: env.run.word } : {}),
        // there, also when empty: an agent had a hand in this Run, so the door notes what the step is shown (host/src/invoke.ts)
        ...(read.length > 0 || env.run.read ? { read } : {}),
      }
    : undefined;
};

/** Does this step take anything from the Run (what started it, an earlier step, the record it is about)? Then who started the Run chose it, not the author of the step. */
export const filledIn = (node: StepNode): boolean =>
  textsIn([node.input, node.ai]).some((t) => readsOf(t).some((r) => r.root !== "run" && r.root !== "now"));

/** Does this step wait for a yes before it goes out? What the step says, else the rule for its act: a signature request asks unless its author turned asking off (lib/ask-first.ts). */
export const asks = (node: StepNode): boolean =>
  asksFirst(node.askBeforeSending, (STEPS.get(node.key) as { gateAct?: string } | undefined)?.gateAct);

/** The same as options for a call the step makes itself. */
export const withStep = (env: StepEnv, node: StepNode): { step?: NonNullable<ReturnType<typeof stepRef>> } => {
  const step = stepRef(env, node);
  return step ? { step } : {};
};
