// The job cards of a chat against the product: whether each job is on is read now, never taken from the card, which was written when the job was new.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import type { Message } from "./queries.ts";

const id = (i: unknown): string => String((i as { job?: unknown }).job ?? "");

export async function withJobs(call: LiveCall, messages: Message[]): Promise<Message[]> {
  return Promise.all(
    messages.map(async (m) => {
      if (m.k !== "job") return m;
      try {
        const { automation } = (await call("automations.get", { automationId: m.job })) as CapMap["automations.get"]["out"];
        return { ...m, name: automation.name, status: automation.status };
      } catch {
        return m; // not theirs to see, or no answer now: the card keeps its name and Open, and claims nothing
      }
    }),
  );
}

export const jobActs: Record<string, LiveMap> = {
  "room.job.on": { cap: "automations.set_enabled", input: (i) => ({ automationId: id(i), enabled: true }), out: () => ({ ok: true }) },
  "room.job.test": { cap: "automations.test", input: (i) => ({ automationId: id(i) }), out: () => ({ ok: true }) },
};
