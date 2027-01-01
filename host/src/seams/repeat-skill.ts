// Keep as skill was pressed on the card for work asked for three times (modules/automations/repeats.ts): the request goes into that chat as the person who pressed, because only a person's own message may ask their agent to do it.
import { ifLive } from "../../../lib/host-call.ts";
import type { ConsumerDef } from "../daemon/consumers.ts";
import { HostError } from "../routes/errors.ts";
import type { PeopleDeps } from "./people.ts";

export interface RepeatSkillDeps extends Pick<PeopleDeps, "call"> {
  asPerson: NonNullable<PeopleDeps["asPerson"]>;
  warn(msg: string, attrs: Record<string, unknown>): void;
}

export const KEEP_WORDS = "Keep what you just did for me as a skill, so I can ask for it again by name.";

export async function askToKeep(d: RepeatSkillDeps, taskId: string, person: string): Promise<void> {
  const kept = await ifLive<{ threadId: string; agentId: string } | null>(d.call("automations.repeat_yes", { taskId, person }), null);
  if (!kept) return;
  try {
    await d.asPerson("chat.post", { threadId: kept.threadId, body: KEEP_WORDS, mentions: [{ kind: "agent", id: kept.agentId }], idempotencyKey: `repeat-skill:${taskId}` }, person);
  } catch (e) {
    // refused is an answer (the chat is gone, or they are out of it); anything else is tried again
    const code = e instanceof HostError ? e.error.code : "";
    if (!/^(permission|validation)\./.test(code)) throw e;
    d.warn("a skill could not be asked for in its chat", { taskId, code });
  }
}

export const repeatSkill = (d: RepeatSkillDeps): ConsumerDef => ({
  name: "automations.skill_yes",
  module: "automations",
  on: ["task.completed"],
  async run(_ctx, event) {
    const { taskId, movedBy } = event.payload as { taskId?: unknown; movedBy?: { kind?: unknown; id?: unknown } };
    if (typeof taskId === "string" && movedBy?.kind === "person" && typeof movedBy.id === "string") await askToKeep(d, taskId, movedBy.id);
  },
});
