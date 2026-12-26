// Somebody is out of a private chat, taken out or gone by themselves, and an agent they made in it stays there and reads on. It goes to somebody who is still in the chat, so nobody steers an agent in a room they
// can not enter. Whoever manages the chat comes first (modules/chat/handlers/next-in.ts). With nobody left it stays as it is. Somebody who leaves the company is not for here: people.ts hands on all they had.
import { ifLive } from "../../../lib/host-call.ts";
import type { ConsumerDef } from "../daemon/consumers.ts";
import { moveAccess } from "./chat-agents.ts";
import type { FolderedAgent } from "./chat-agents.ts";
import type { RoutineOn } from "./left-routines.ts";
import type { PeopleDeps } from "./people.ts";

export interface MadeInChatDeps extends Pick<PeopleDeps, "call" | "access"> {
  /** the access rules read what just moved */
  refresh(): Promise<void>;
}

export async function handOnMadeInChat(d: MadeInChatDeps, threadId: string, gone: string): Promise<void> {
  if (d.access().info(gone)?.p.status !== "active") return;
  const agents = await ifLive<FolderedAgent[]>(d.call("agents.folders_of", { person: gone }), []);
  if (!agents.some((a) => a.chatId !== undefined)) return;
  const lost = await ifLive<Record<string, string[]>>(d.call("chat.shut_to", { threadId, gone }), {});
  const owners = new Map([...d.access().allResources()].filter((r) => r.type === "agent").map((r) => [r.id, r.owner_id]));
  let moved = false;
  for (const a of agents) {
    const [first] = (a.chatId !== undefined && lost[a.chatId]) || [];
    // a try that stopped halfway may have given it to somebody already: then it goes there
    const has = owners.get(a.agentId);
    const to = has && has !== gone ? has : first;
    if (first === undefined || to === undefined) continue;
    await stopRoutines(d, a.agentId, gone);
    await moveAccess(d, a, gone, to);
    // its own row last: it is what a second try finds the agent by
    await d.call("agents.reassign_owned", { person: gone, kind: "agents", action: "reassign", to, keep: agents.filter((x) => x !== a).map((x) => x.agentId) });
    moved = true;
  }
  if (moved) await d.refresh();
}

/** What they told it to do by the clock was theirs, and only they have read it: it stops, and nobody is given it. */
async function stopRoutines(d: MadeInChatDeps, agentId: string, gone: string): Promise<void> {
  const { routines } = (await d.call("agents.owned_by", { person: gone })) as { routines: { on: RoutineOn[] } };
  if (!routines.on.some((r) => r.agentId === agentId)) return;
  await d.call("agents.reassign_owned", { person: gone, kind: "routines", action: "pause", keep: routines.on.filter((r) => r.agentId !== agentId).map((r) => r.routineId) });
}

export const madeInChat = (d: MadeInChatDeps): ConsumerDef => ({
  name: "chat.made_in_chat",
  module: "chat",
  on: ["channel.member_removed"],
  async run(_ctx, event) {
    const { personId, threadId } = event.payload as { personId?: unknown; threadId?: unknown };
    if (typeof personId === "string" && personId.startsWith("usr_") && typeof threadId === "string") await handOnMadeInChat(d, threadId, personId);
  },
});
