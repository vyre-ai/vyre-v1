// A server in a container has no vyre-server: the machine it runs on updates it. These stand in front of the usual handlers, leave a wish for that machine
// (host/src/seams/updates-wish.ts) and report what it answers. While the machine is not listening, everything is the usual handler.

import * as usual from "./channels.ts";
import type { Machine, MachineAnswer, UpdateCtx, WishChannel } from "./channels.ts";

export interface OnMachine {
  machine: Machine;
  answer: MachineAnswer;
  /** the daemon's own version */
  current: string;
}

/** The largest number the wish can carry (12 digits). */
const MAX_NUMBER = 999_999_999_999;
/** A number the machine has not seen: above ours and above what it last wrote back, so a restored backup does not leave the button dead. */
const above = (own: number, back: number): number => {
  const next = Math.max(own, back) + 1;
  return next > MAX_NUMBER ? back + 1 : next;
};

const isWishChannel = (c: string): c is WishChannel => c === "stable" || c === "beta";

/**
 * The machine, when it is what updates this server: there is no vyre-server here and the machine answered lately. A channel somebody changed by hand on the
 * machine (it has followed our latest choice and follows something else) becomes ours first, so the screen says what is true.
 */
export async function onMachine(ctx: UpdateCtx): Promise<OnMachine | null> {
  const d = usual.need(ctx);
  const machine = d.machine;
  const answer = machine?.answer(ctx.now());
  if (!machine || !answer || answer.state === "off") return null;
  try {
    await d.installer.current();
    return null;
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code !== "ENOENT") throw e;
  }
  const current = d.installer.running?.();
  if (current === undefined || !usual.parseVersion(current)) return null;
  const wish = machine.wish();
  const mine = usual.channelOf(usual.readState(ctx));
  const followed = (wish?.chosen ?? 0) <= answer.chosen;
  if (followed && isWishChannel(mine) && isWishChannel(answer.channel) && answer.channel !== mine) {
    await usual.channel_set(ctx, { channel: answer.channel });
    machine.ask({ channel: answer.channel, chosen: answer.chosen, press: Math.max(wish?.press ?? 0, answer.press) });
  }
  return { machine, answer, current };
}

/** Ask the machine to update now: a press number it has not seen. */
export function press(ctx: UpdateCtx, on: OnMachine, channel: string): void {
  if (!isWishChannel(channel))
    return usual.failWith(
      ctx.trace.traceId,
      "validation.precondition_failed",
      "The server machine updates from stable or beta only. Choose one of those first.",
    );
  const wish = on.machine.wish();
  on.machine.ask({
    channel,
    chosen: wish?.chosen ?? on.answer.chosen,
    press: above(wish?.press ?? 0, on.answer.press),
  });
}

export async function status(ctx: UpdateCtx, input: Record<string, unknown>) {
  const on = await onMachine(ctx);
  if (!on) {
    const out = await usual.status(ctx, input);
    // switched off is not listening, but the person is told why nothing can be updated from here
    const off = out.managedElsewhere && usual.need(ctx).machine?.answer(ctx.now())?.state === "off";
    return off ? { ...out, server: "off" as const } : out;
  }
  const state = usual.readState(ctx);
  const waiting = usual.waiting(state, on.current);
  return {
    current: on.current,
    channel: usual.channelOf(state),
    ...(waiting ? { available: waiting.version } : {}),
    server: on.answer.state,
  };
}

export async function channel_set(ctx: UpdateCtx, input: { channel: string }) {
  const out = await usual.channel_set(ctx, input);
  const machine = usual.need(ctx).machine;
  if (machine && isWishChannel(input.channel)) {
    const wish = machine.wish();
    const back = machine.answer(ctx.now());
    machine.ask({
      channel: input.channel,
      chosen: above(wish?.chosen ?? 0, back?.chosen ?? 0),
      press: Math.max(wish?.press ?? 0, back?.press ?? 0),
    });
  }
  return out;
}

export async function check(ctx: UpdateCtx, input: Record<string, unknown>) {
  const on = await onMachine(ctx);
  return usual.check(ctx, input, on?.current);
}
