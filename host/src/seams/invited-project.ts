// The projects an invite names (modules/members/handlers/invite.ts). A project refuses the host, and rightly: who is in it is for its own people to say. So the person is added by the one who invited them,
// through the door, with the rights that person holds when the step runs: the same answer as adding somebody by hand. The accept, the periodic retry and an admin's Retry all come here.
import type { PeopleDeps } from "./people.ts";

export interface InvitedProject {
  give(a: { inviter: string; projectId: string; person: string; role: "member" | "guest" }): Promise<void>;
  roleOf(projectId: string, person: string): string;
}

export function invitedProjectFor(d: PeopleDeps): InvitedProject {
  return {
    async give({ inviter, projectId, person, role }) {
      if (!d.asPerson) throw new Error("projects cannot be reached");
      const input = { projectId, principal: person, role, idempotencyKey: `join:${person}:project:${projectId}` };
      await d.asPerson("projects.members.set", input, inviter);
    },
    // read from the table: a retry must know the role even when the inviter no longer sees the project
    roleOf(projectId, person) {
      const rows = d.db.all("SELECT role FROM projects_member WHERE projectId = ? AND principal = ?", projectId, person);
      return (rows[0] as { role: string } | undefined)?.role ?? "none";
    },
  };
}
