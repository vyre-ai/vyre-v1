// huddles module entry: the room of a thread that is being spoken in (manifests/huddles.ts). Rows, and the host's live socket for the ephemeral frames (an agent's voice, a cut, the peers' offers).
import type { Handler } from "../../host/src/invoke.ts";
import type { SeamSetters } from "../../host/src/seams/index.ts";
import * as h from "./handlers/index.ts";
import { setHuddlesHost } from "./projections.ts";

export { setHuddlesHost };
export type { HuddlesHost } from "./projections.ts";

export const handlers: Record<string, Handler> = {
  "huddles.start": (ctx, i) => h.start(ctx as never, i as never),
  "huddles.bring": (ctx, i) => h.bring(ctx as never, i as never),
  "huddles.mute": (ctx, i) => h.mute(ctx as never, i as never),
  "huddles.leave": (ctx, i) => h.leave(ctx as never, i as never),
  "huddles.signal": (ctx, i) => h.signal(ctx as never, i as never),
  "huddles.guest_view": (ctx, i) => h.guestView(ctx as never, i as never),
  "huddles.guest_act": async (ctx, i) => ({ result: await h.guestAct(ctx as never, i as never) }),
  "huddles.ice": (ctx, i) => h.ice(ctx as never, i as never),
  "huddles.relay_check": async (ctx, i) => h.relayCheck(ctx as never, i as never),
  "huddles.relay_secret": async (ctx, i) => h.relaySecret(ctx as never),
  "huddles.heard": (ctx, i) => h.heard(ctx as never, i as never),
  "huddles.read_reply": (ctx, i) => h.readReply(ctx as never, i as never),
  "huddles.say": (ctx, i) => h.say(ctx as never, i as never),
  "huddles.speaking": (ctx, i) => h.speaking(ctx as never, i as never),
  "huddles.get": (ctx, i) => h.get(ctx as never, i as never),
  "huddles.beat": (ctx, i) => h.beat(ctx as never, i as never),
};

/** People whose page went away without leaving are taken out (handlers/rooms.ts sweepGone). */
export const periodic = {
  "huddles.sweep_gone": { everyMs: 15_000, run: async (ctx: unknown): Promise<void> => h.sweepGone(ctx as never) },
};

export const projections = { inline: {}, consumers: {} };

/** Someone who loses the chat while its huddle runs is taken out of it. */
export const consumers = {
  "huddles.access_gone": {
    on: ["agent.disengaged", "grant.revoked", "grant.updated", "access.changed", "principal.suspended", "channel.member_removed"],
    run: async (ctx: unknown, event: { name: string; payload: Record<string, unknown> }): Promise<void> => {
      if (event.name === "agent.disengaged") h.unseatAgent(ctx as never, String(event.payload["threadId"]), String(event.payload["agentId"]));
      else await h.unseatEverywhere(ctx as never);
    },
  },
  "huddles.notes": {
    on: ["huddle.ended"],
    run: (ctx: unknown, event: { payload: Record<string, unknown> }): Promise<void> => h.askForNotes(ctx as never, String(event.payload["huddleId"])),
  },
};

/** Where the host registers its half at boot: the live socket the room speaks through. */
export const hostSeams: SeamSetters = { setHuddlesHost };
