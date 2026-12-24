// What a person says in a huddle becomes a line of the chat, so agents hear it and it is the transcript; what an agent writes back there is read aloud.
import { spokenMentions } from "../../../lib/huddle-talk.ts";
import type { Named } from "../../../lib/huddle-talk.ts";
import { headline } from "../../../lib/speech.ts";
import { heardCount, huddleById, liveHuddles, liveOfThread, markHeard, markVoiced, needLive, partiesOf, partyBy, refuse, spokeSinceHeard, unmarkVoiced } from "../projections.ts";
import type { HuddleRec, HuddlesCtx } from "../projections.ts";
import { leaveAs, live, mayRead, seat, stopSpeaking, unseatLost } from "./shared.ts";
import { utter } from "./voice.ts";

async function agentsIn(ctx: HuddlesCtx, h: HuddleRec): Promise<Named[]> {
  const inRoom = new Set(partiesOf(ctx.db, h.id).filter((p) => p.kind === "agent" && p.state === "in").map((p) => p.who));
  if (inRoom.size === 0) return [];
  return (await needLive(ctx).agents()).filter((a) => inRoom.has(a.id)).map((a) => ({ id: a.id, name: a.name }));
}
async function peopleIn(ctx: HuddlesCtx, h: HuddleRec, me: string): Promise<Named[]> {
  const others = new Set(partiesOf(ctx.db, h.id).filter((p) => p.kind === "person" && p.state === "in" && p.who !== me).map((p) => p.who));
  if (others.size === 0) return [];
  const r = (await ctx.call("members.list", {})) as { people?: Array<{ id: string; name: string }> } | null;
  return (r?.people ?? []).filter((m) => others.has(m.id)).map((m) => ({ id: m.id, name: m.name }));
}

/** One finished sentence from the caller's microphone. It is posted as their own message, to whoever they spoke to; the floor is theirs no longer. */
export async function heard(ctx: HuddlesCtx, input: { huddleId: string; text: string; idempotencyKey: string }) {
  const h = await live(ctx, input.huddleId);
  const me = seat(ctx, h);
  if (me.kind !== "person") refuse(ctx, "validation.precondition_failed", "Only a person is heard through a microphone.", "not_person");
  if (me.muted) refuse(ctx, "validation.precondition_failed", "You are muted.", "muted");
  const text = input.text.trim();
  if (text === "") refuse(ctx, "validation.precondition_failed", "Nothing was said.", "nothing_said");
  if (me.speaking) stopSpeaking(ctx, h, me, false);
  const mentions = spokenMentions(text, await agentsIn(ctx, h), await peopleIn(ctx, h, me.who));
  markHeard(ctx.db, h.id, ctx.now());
  const r = (await ctx.call("chat.post", { threadId: h.thread, body: text, ...(mentions.length > 0 ? { mentions } : {}), idempotencyKey: `heard:${input.idempotencyKey}` })) as {
    message: { messageId: string };
  };
  return { messageId: r.message.messageId };
}

/** An agent's written reply, read aloud once. Nothing happens for a line already read, one that is not from an agent in the room, or when that agent already spoke for itself since the person did. */
export async function readReply(ctx: HuddlesCtx, input: { huddleId: string; messageId: string }) {
  const h = await live(ctx, input.huddleId);
  if (seat(ctx, h).kind !== "person") refuse(ctx, "validation.precondition_failed", "Only a person asks for a reply to be read.", "not_person");
  const r = (await ctx.call("chat.messages.list", { threadId: h.thread, limit: 30 })) as {
    messages: Array<{ messageId: string; author: { kind: string; id: string }; body: string; createdAt: number }>;
  };
  const m = r.messages.find((x) => x.messageId === input.messageId);
  if (!m || m.author.kind !== "agent" || m.createdAt < h.startedAt) return { spoke: false };
  const agent = partyBy(ctx.db, h.id, m.author.id);
  if (!agent || agent.state !== "in" || agent.muted) return { spoke: false };
  const text = headline(m.body);
  if (text === "" || spokeSinceHeard(ctx.db, h.id, agent.who)) return { spoke: false };
  // someone else has the floor: not read now, and not marked, so the next ask can
  const floor = huddleById(ctx.db, h.id)!.floor;
  if (floor !== undefined && floor !== agent.who) return { spoke: false };
  if (!markVoiced(ctx.db, h.id, input.messageId, ctx.now())) return { spoke: false };
  try {
    // a key of its own for each try: the log holds a failed try as one that may have gone through, and would refuse to make it again
    await utter(ctx, h, agent, text, `reply:${input.messageId}:${ctx.now()}`);
  } catch (e) {
    unmarkVoiced(ctx.db, h.id, input.messageId);
    throw e;
  }
  return { spoke: true };
}

/** Access changed somewhere: every live room is checked, so someone removed from a chat is out of its huddle at once. */
export async function unseatEverywhere(ctx: HuddlesCtx): Promise<void> {
  for (const h of liveHuddles(ctx.db)) await unseatLost(ctx, h);
}


/** An agent taken out of a chat is taken out of its huddle: it is not read aloud there, and its name no longer calls it. */
export function unseatAgent(ctx: HuddlesCtx, threadId: string, agentId: string): void {
  const h = liveOfThread(ctx.db, threadId);
  const p = h ? partyBy(ctx.db, h.id, agentId) : undefined;
  if (h && p && p.kind === "agent" && p.state !== "left") leaveAs(ctx, h, p);
}

export const NOTES_LINE = "The huddle is over. Write short notes of what was decided, and make a task for each thing someone has to do, saying who.";

/** The lead writes it up, on its own model, as an ordinary turn in the chat. Asked however the room ended, in the name of the last person there who may still open the chat. */
export async function askForNotes(ctx: HuddlesCtx, huddleId: string): Promise<void> {
  const h = huddleById(ctx.db, huddleId);
  if (!h || h.state !== "ended" || heardCount(ctx.db, h.id) === 0) return;
  const were = partiesOf(ctx.db, h.id)
    .filter((p) => p.kind === "person")
    .sort((a, b) => (b.leftAt ?? 0) - (a.leftAt ?? 0));
  for (const id of [...were.map((p) => p.who), h.startedBy]) {
    if (!id.startsWith("usr_") || !(await mayRead(ctx, id, h.thread))) continue;
    await needLive(ctx).postAs(id, h.thread, NOTES_LINE, `huddle-notes:${h.id}`);
    return;
  }
  ctx.log.warn("huddles.notes_not_asked", { why: "nobody who was there may still open the chat" });
}
