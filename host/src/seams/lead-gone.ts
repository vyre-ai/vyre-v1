// A project is never left with nobody who leads it. When the only one who led it was an agent or a group, and that one is deleted, the person who owns the project leads it again. An agent keeps its role: it can come back.
// It is looked at when an agent or a group is deleted, and every ten minutes, so a project that was missed then (its page was in the Trash, its owner was suspended) is found later.
import type { ModuleHooks } from "../daemon/consumers.ts";
import { HostError } from "../routes/errors.ts";
import type { PeopleDeps } from "./people.ts";

export interface LeadGoneDeps extends Pick<PeopleDeps, "call" | "access"> {
  asPerson: NonNullable<PeopleDeps["asPerson"]>;
  spaceOwner(): string | null;
  warn(msg: string, attrs: Record<string, unknown>): void;
}

export async function giveLeadBack(d: LeadGoneDeps): Promise<void> {
  const { projects } = (await d.call("projects.leaderless", {})) as { projects: string[] };
  const canLead = (id: string | null | undefined): id is string => id?.startsWith("usr_") === true && d.access().info(id)?.p.status === "active";
  for (const projectId of projects) {
    const to = [d.access().resource(projectId)?.owner_id, d.spaceOwner()].find(canLead);
    if (to === undefined) {
      d.warn("projects: nobody is there to lead a project whose lead is gone", { projectId });
      continue;
    }
    try {
      // with their own right, as in closed-projects.ts, so a closed chat gives nobody a seat (project-chat-people.ts, takesOver). A new key each time: an earlier answer must not stand in for it
      await d.asPerson("projects.members.set", { projectId, principal: to, role: "lead", idempotencyKey: globalThis.crypto.randomUUID() }, to);
    } catch (e) {
      // refused is an answer, and the next look asks again; anything else is a fault
      const code = e instanceof HostError ? e.error.code : "";
      if (!/^(permission|validation)\./.test(code)) throw e;
      d.warn("projects: a project whose lead is gone could not get a lead", { projectId, code });
    }
  }
}

export const leadGone = (d: LeadGoneDeps): ModuleHooks => ({
  module: "projects",
  consumers: [{ name: "projects.lead_gone", module: "projects", on: ["agent.deleted", "access.changed"], run: (_ctx, e) => (e.name === "access.changed" && (e.payload as { what?: string }).what !== "group" ? undefined : giveLeadBack(d)) }],
  periodic: [{ name: "projects.lead_gone_look", module: "projects", everyMs: 10 * 60_000, immediate: true, run: () => giveLeadBack(d) }],
});
