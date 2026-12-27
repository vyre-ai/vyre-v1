// A yes on a card that warned of words not everyone can open runs as the person, so nothing on the way looks at those words again. The card was offered because the person could open all of it then;
// between the card and the press that can be taken from them, so it is asked once more here, in the one door every yes goes through.
import { outsidePlace } from "../seams/answer-reads.ts";
import type { CtxSeed, InvokeDeps } from "../invoke.ts";

export const GONE_SINCE = "You may no longer open something these words came from, so it was not done.";

/** May the person no longer open all the agent had read? `call` is the held call as it was asked: who asked, for whom, and in which chat. */
export async function lostSight(shut: InvokeDeps["taskWordsShut"], space: string, call: { principal: { kind: string; id: string }; actingFor?: string | undefined; askedBy?: string | undefined; thread?: string | undefined }): Promise<boolean> {
  const { askedBy, thread } = call;
  // a call of an app from outside is held as its person's own, with the app named as who asked
  const actingFor = call.actingFor ?? (call.principal.kind === "person" ? call.principal.id : undefined);
  if (!shut || actingFor === undefined || askedBy === undefined) return false;
  const agent = { space, principal: { kind: "agent", id: askedBy }, actingFor } as CtxSeed;
  // what an app from outside read is kept in its own place, what an agent in a chat read, in the chat
  for (const place of [{ readIn: outsidePlace(actingFor) }, ...(thread === undefined ? [] : [{ thread }])]) if ((await shut(null, { ...agent, ...place })) === "shut") return true;
  return false;
}
