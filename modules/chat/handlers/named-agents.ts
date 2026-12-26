// Who a message may name. An agent the person may not see refuses the whole message; one in Trash that they may see is left as plain words: no mention, nothing added to the chat, no turn.
import { refuseUnseenAgents } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import type { Mention } from "./post.ts";

export async function namedInReach(
  ctx: ChatCtx,
  mentions: Mention[],
  inChat: (agentId: string) => boolean,
): Promise<Mention[]> {
  const trashed = new Set<string>();
  const agents = mentions.filter((m) => m.kind === "agent").map((m) => m.id);
  await refuseUnseenAgents(ctx, agents, inChat, (id) => trashed.add(id));
  return mentions.filter((m) => !trashed.has(m.id));
}
