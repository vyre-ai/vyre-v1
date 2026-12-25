// The private Assistant that Spaces made for every person before 2.0. Nothing makes one now, but they live on in real Spaces (with their chats, name and face),
// so the tests of how one behaves make one here, the way it was made then.
import { assistantNames, make } from "../handlers/crud.ts";
import { allAgents, agentByName, ensure, isAssistant, isChief } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

export async function oldAssistant(ctx: AgentsCtx, event: { payload: { principalId?: string; kind?: string; name?: string } }): Promise<string[]> {
  ensure(ctx.db);
  const person = event.payload.principalId;
  if (event.payload.kind !== "person" || typeof person !== "string" || !person.startsWith("usr_")) return [];
  const have =
    allAgents(ctx.db).find((a) => a.ownerId === person && isChief(a)) ??
    allAgents(ctx.db).find((a) => a.ownerId === person && isAssistant(a));
  if (have) return [have.id];
  const name = assistantNames(person, event.payload.name).find((n) => !agentByName(ctx.db, n));
  if (!name) return [];
  const made = await make(
    { ...ctx, actingFor: person },
    { name, role: "assistant", ownerId: person, idempotencyKey: `assistant-${person}` },
    "assistant",
  );
  return [made.agent.agentId];
}
