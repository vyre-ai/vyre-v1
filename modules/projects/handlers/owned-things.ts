// What the host asks when somebody is removed who made or led projects the admin can not open (host/src/seams/closed-projects.ts).
import type { OwnedProject } from "../../../host/src/seams/closed-projects.ts";
import { ensure } from "../projections.ts";
import type { ProjectsCtx } from "../projections.ts";

export function ownedThings(ctx: ProjectsCtx, person: string): { projects: OwnedProject[]; halfMade: string[] } {
  ensure(ctx.db);
  const rows = ctx.db.all("SELECT projectId, recordId, folderId, channelId, createdBy FROM projects_project ORDER BY createdAt, projectId") as Array<Record<string, string | null>>;
  const members = ctx.db.all("SELECT projectId, principal, role FROM projects_member WHERE kind = 'person' AND role <> 'guest' ORDER BY since, rowid") as Array<Record<string, string>>;
  const byProject = new Map<string, Array<Record<string, string>>>();
  for (const m of members) byProject.set(m["projectId"]!, [...(byProject.get(m["projectId"]!) ?? []), m]);
  const half = ctx.db.all("SELECT channelId FROM projects_from_channel WHERE who = ? AND done = 0", person) as Array<{ channelId: string }>;
  const making = new Map((ctx.db.all("SELECT channelId, who FROM projects_from_channel WHERE done = 0") as Array<{ channelId: string; who: string }>).map((m) => [m.channelId, m.who]));
  return {
    projects: rows.map((r) => {
      const inIt = byProject.get(r["projectId"]!) ?? [];
      const leads = inIt.filter((m) => m["role"] === "lead").map((m) => m["principal"]!);
      return {
        projectId: r["projectId"]!,
        recordId: r["recordId"]!,
        ...(r["folderId"] ? { folderId: r["folderId"] } : {}),
        ...(r["channelId"] ? { channelId: r["channelId"] } : {}),
        theirs: r["createdBy"] === person || leads.includes(person),
        led: leads.includes(person),
        ...(r["channelId"] && making.has(r["channelId"]) ? { making: making.get(r["channelId"]) } : {}),
        leads: leads.filter((l) => l !== person),
        people: inIt.map((m) => m["principal"]!).filter((p) => p !== person),
      };
    }),
    halfMade: half.map((h) => h.channelId),
  };
}

/** The last step: from now on the project counts as made by `to`, and the one who goes is not found with it any more. */
export function madeByNow(ctx: ProjectsCtx, projectId: string, from: string, to: string): number {
  return Number(ctx.db.run("UPDATE projects_project SET createdBy = ? WHERE projectId = ? AND createdBy = ?", to, projectId, from).changes ?? 0);
}
