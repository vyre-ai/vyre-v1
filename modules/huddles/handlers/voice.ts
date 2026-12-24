// An agent speaks in a huddle: the floor, the budget, a sentence at a time, and the cut when a person talks over it.
import { priceMicros } from "../../../lib/tool-prices.ts";
import { SPEECH_MAX_CHARS, frames, fromBase64, pcmMs, sentences, speakable, toBase64, voiceFor, voicesFor } from "../../../lib/speech.ts";
import { addSpoken, huddleById, huddleOut, liveOfThread, markSaid, needLive, partyBy, refuse, setFloor, upsertParty } from "../projections.ts";
import type { HuddleRec, HuddlesCtx, PartyRec } from "../projections.ts";
import { who, subject, live, tell, tellPeople, unseatLost, changed, seat, stopSpeaking, HUDDLE_SPEECH_CAP } from "./shared.ts";
import { speaking } from "./rooms.ts";


/** The Space's budget door answers whether the voice may be made: over the month's limit, or past what one huddle may say, it is refused with the reason. A budget that cannot be read refuses too: the voice costs real money. */
export async function voiceBudget(ctx: HuddlesCtx, h: HuddleRec, chars: number): Promise<void> {
  if ((huddleById(ctx.db, h.id)?.spokenChars ?? 0) + chars > HUDDLE_SPEECH_CAP)
    refuse(ctx, "validation.precondition_failed", "This huddle has used all the speech it may. Put the rest on the screen.", "speech_cap");
  try {
    const at = ctx.now();
    const limit = (await ctx.call("engine.spend.limit", { scope: "space", atMs: at })) as { micros: number | null } | null;
    if (limit?.micros != null) {
      const used = (await ctx.call("engine.spend.used", { scope: "space", atMs: at })) as { micros: number } | null;
      if ((used?.micros ?? 0) + priceMicros("elevenlabs_tts", chars) > limit.micros)
        refuse(ctx, "validation.precondition_failed", "The Space has used its AI budget for this month, so agents cannot speak now.", "over_budget");
    }
  } catch (e) {
    if ((e as { error?: { details?: { reason?: string } } })?.error?.details?.reason === "over_budget") throw e;
    // a budget that cannot be read is not a budget that has room: no voice is made until it can be
    ctx.log.warn("huddles.say.budget_unreadable", { why: e instanceof Error ? e.message : "failed" });
    refuse(ctx, "validation.precondition_failed", "The Space's AI budget could not be read, so agents cannot speak now.", "budget_unreadable");
  }
}


// ---- an agent speaks
/** An agent says a few sentences aloud in the huddle of the chat it is working in (or the one named, for a caller outside a chat). */
export async function say(ctx: HuddlesCtx, input: { text: string; idempotencyKey: string }) {
  needLive(ctx);
  const huddleId = ctx.thread ? liveOfThread(ctx.db, ctx.thread)?.id : undefined;
  if (!huddleId) refuse(ctx, "validation.precondition_failed", "There is no huddle in this chat.", "no_huddle");
  const h = await live(ctx, huddleId);
  const me = seat(ctx, h);
  if (me.kind !== "agent") refuse(ctx, "validation.precondition_failed", "Only an agent speaks from text. A person speaks into the microphone.", "not_agent");
  if (me.muted) refuse(ctx, "validation.precondition_failed", "You are muted.", "muted");
  const out = await utter(ctx, h, me, input.text, input.idempotencyKey);
  markSaid(ctx.db, h.id, me.who, ctx.now());
  return out;
}

/** The voice an agent has here: the one set on the agent, else one no other agent has. Worked out over every agent, so it does not change with who asks. A list that cannot be read falls back to the pick from its id. */
async function voiceOf(ctx: HuddlesCtx, agentId: string): Promise<string> {
  try {
    return voicesFor(await needLive(ctx).agents()).get(agentId) ?? voiceFor(agentId);
  } catch (e) {
    ctx.log.warn("huddles.say.voices_unreadable", { why: e instanceof Error ? e.message : "failed" });
    return voiceFor(agentId);
  }
}

/** One agent's turn aloud, from a seat already checked: length, budget, floor, then a sentence at a time, cut the moment a person talks over it. */
export async function utter(ctx: HuddlesCtx, h: HuddleRec, me: PartyRec, text: string, requestId: string) {
  const spoken = sentences(text);
  const total = speakable(text).length;
  if (spoken.length === 0) refuse(ctx, "validation.precondition_failed", "There is nothing to say aloud.", "nothing_to_say");
  if (total > SPEECH_MAX_CHARS)
    refuse(ctx, "validation.precondition_failed", "That is too long to say. Say the headline aloud and put the detail on the screen.", "too_long");
  // what the Space has said it will spend, and what one huddle may: checked before a voice is made, not after it has been paid for
  await voiceBudget(ctx, h, total);
  // who may hear is asked now, not remembered from when they joined
  await unseatLost(ctx, h);
  if (huddleById(ctx.db, h.id)!.state !== "live") refuse(ctx, "validation.precondition_failed", "That huddle is over.", "ended");
  const voice = await voiceOf(ctx, me.who);
  // the floor: an agent never takes it from anyone. Someone else speaking, or another agent's voice still playing, refuses.
  const cur = huddleById(ctx.db, h.id)!;
  if (cur.floor !== undefined && cur.floor !== me.who) refuse(ctx, "validation.precondition_failed", "Someone else is speaking.", "floor_held");
  upsertParty(ctx.db, h.id, { ...me, speaking: true });
  setFloor(ctx.db, h.id, me.who);
  ctx.emit("huddle.speaking", subject(h), { huddleId: h.id, who: me.who, kind: me.kind, on: true, floor: me.who }, { vis: "participants" });

  changed(ctx, h);
  const stillMine = (): boolean => {
    const c = huddleById(ctx.db, h.id);
    return c !== undefined && c.state === "live" && c.floor === me.who;
  };
  tellPeople(ctx, h, { t: "hstart", who: me.who, requestId, sentences: spoken.length });
  let ms = 0;
  let characters = 0;
  let seq = 0;
  let cut = false;
  let startedAt: number | undefined;
  try {
    for (const [i, line] of spoken.entries()) {
      if (!stillMine()) {
        cut = true;
        break;
      }
      const r = (await ctx.call("talk.speak", { text: line, voice, requestId: `${requestId}:${i}`, idempotencyKey: `${requestId}:${i}`, threadId: h.thread })) as {
        audio?: string;
        characters: number;
      };
      // a repeat of a sentence under its key was spoken and metered the first time: nothing is played or counted again
      if (r.audio === undefined) continue;
      characters += r.characters;
      addSpoken(ctx.db, h.id, r.characters);
      // talked over while this sentence was being made: it is thrown away, never played
      if (!stillMine()) {
        cut = true;
        break;
      }
      const pcm = fromBase64(r.audio);
      startedAt ??= ctx.now();
      for (const f of frames(pcm)) tellPeople(ctx, h, { t: "haudio", who: me.who, requestId, seq: seq++, pcm: toBase64(f) });
      ms += pcmMs(pcm.length);
    }
  } catch (e) {
    // the voice failed: the floor goes back, devices drop what they hold, and the caller is told why
    if (stillMine()) stopSpeaking(ctx, h, partyBy(ctx.db, h.id, me.who)!, false);
    throw e;
  }
  if (!cut) {
    // held until the audio has played: the next call to look at the floor after that frees it
    setFloor(ctx.db, h.id, me.who, (startedAt ?? ctx.now()) + ms);
    tellPeople(ctx, h, { t: "hend", who: me.who, requestId, ms });
  }
  changed(ctx, h);
  return {
    huddle: huddleOut(ctx.db, huddleById(ctx.db, h.id)!, ctx.now()),
    requestId,
    sentences: spoken.length,
    characters,
    ms,
    cut,
  };
}


