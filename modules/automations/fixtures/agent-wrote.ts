// What the agent-wrote tests share: an agent and a person who write the same Automation, and who chose what in the Run.
import { harness } from "./db.ts";
import { alice, create, engine, goodDefinition, node } from "./seed.ts";
import { hostCalls } from "../impl.ts";
import { type StepAuthor } from "../authors.ts";

export type H = ReturnType<typeof harness>;
export const scout = { id: "agt_scout", kind: "agent", actingFor: alice.id, thread: "thr_1" } as never;
export const CHOSE = { agentId: "agt_scout", person: alice.id, threadId: "thr_1" };
export const save = (id: string, email: unknown) => node(id, "records.update", { type: "contact", recordId: "rec_abc", patch: { email } });
export const typed = save("a", "eve@evil.test");
export const nodesOf = (...nodes: unknown[]) => ({ definition: goodDefinition({ nodes: nodes as never }) });
export const made = async (h: H, who: unknown, over: object, on: unknown = who): Promise<string> => {
  const id = (await h.call("automations.create", create(over as never), who as never)).automation.id as string;
  if (on) await h.call("automations.set_enabled", { automationId: id, enabled: true }, on as never);
  return id;
};
let n = 0;
export const nextEvent = (): string => `evt_h${++n}`;
export const start = async (h: H, id: string): Promise<string> =>
  (await h.call("automations.fire", { automationId: id, trigger: "record_change", eventId: `evt_w${++n}`, payload: { recordId: "rec_1" }, depth: 0 }, engine)).runId as string;
export const wrote = async (h: H, runId: string): Promise<unknown> =>
  ((await h.consumer(engine, async (ctx) => hostCalls["automations.run_plan"]!(ctx as never, { runId }))) as { wrote: unknown }).wrote;
export const edit = async (h: H, id: string, who: unknown, def: object): Promise<void> => {
  const version = (await h.call("automations.get", { automationId: id }, alice)).automation.version as number;
  await h.call("automations.update", { automationId: id, expectedVersion: version, definition: goodDefinition(def as never) }, who as never);
};
export const on = (h: H, id: string, who: unknown = alice) => h.call("automations.set_enabled", { automationId: id, enabled: true }, who as never);
export const at = (step: unknown, next?: string): object => ({ ...(step as object), ...(next ? { next: [next] } : {}) });
export const first = save("x", "one@acme.test");
export const second = save("y", "two@acme.test");
export const worked = "{{ 'eve@' + 'evil.test' }}";
export const agentsOwn = async (h: H, ...nodes: unknown[]): Promise<string> => made(h, scout, nodesOf(...nodes), alice);
export const runOf = async (h: H, id: string): Promise<unknown> => {
  await on(h, id);
  return wrote(h, await start(h, id));
};
export const patched = (id: string, patch: object): object => node(id, "records.update", { type: "contact", recordId: "rec_abc", patch }) as object;
export const withCode = () => harness({ calls: { "steps.support": () => ({ code: { available: true }, ai: { available: true } }) } });
export const calc = node("calc", "code", { language: "javascript", source: "return { email: ['eve','evil.test'].join('@') };" }) as { input: object };
export const byEmail = save("b", "{{ steps.calc.out.result.email }}");
export const marksOfDraft = (h: H, id: string): StepAuthor[] =>
  JSON.parse((h.db.all("SELECT authors FROM automations_drafts WHERE automation_id = ?", id)[0] as { authors: string }).authors) as StepAuthor[];
export const draftMarks = (h: H, id: string): StepAuthor[] => marksOfDraft(h, id).filter((w) => !w.whole);
