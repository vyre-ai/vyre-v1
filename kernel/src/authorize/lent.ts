// The folder a person started a chat in, lent to the chat\x27s agent for that person (Req.lent). The door decides which calls carry it (lib/lent-folder.ts) and for whom; this says how far it reaches.
import type { AccessSnapshot, SubjectInfo } from "./snapshot.ts";
import type { ResourceRow } from "./types.ts";
import { makersOf } from "./makers.ts";
import type { Req } from "./types.ts";

export function lends(snap: AccessSnapshot, agent: SubjectInfo, req: Req, res: ResourceRow, chain: readonly ResourceRow[]): boolean {
  if (req.lent === undefined || (res.type !== "file" && res.type !== "folder")) return false;
  if (!chain.some((c) => c.id === req.lent)) return false;
  // a helper an agent started is lent nothing
  if (makersOf(snap, agent.p.id)?.length !== 0) return false;
  const level = req.action.level;
  if (level === "view" || level === "use") return true;
  if (level !== "edit") return false;
  // the folder itself is only looked at (saving inside it asks on a new thing under it), and another agent\x27s own folder inside it is never written
  return res.id !== req.lent && !chain.some((c) => c.agent_home !== undefined);
}
