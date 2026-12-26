// An agent in a chat may ask to invite somebody into the Space. It never does so by itself: the person it works for presses first, and the call then runs as them (host/src/invoke.ts).
// Only what one line on a card can say whole: one address, as a Member or a Guest. Another role, a group, a place to start in or a key is more than letting somebody in, so the person does that themselves.
import type { CtxSeed } from "../invoke.ts";
import { DEFAULT_EXPIRY_DAYS, plainRole } from "../../../lib/plain-invite.ts";
import { asksForItself } from "./own-settings.ts";

const CAP = "members.invites.create";
const MORE = ["groups", "agents", "projects", "channels", "aiKeyHandle"] as const;
/** The longest address the card shows without cutting it. */
const LONGEST = 100;

/** An agent without the right to invite, in a chat with a person: may that person be asked ("ask"), or is it more than a card may say ("more")? An agent from outside Vyre has its own way to ask. */
export function asksForInvite(cap: string, input: unknown, seed: CtxSeed, depth: number): "ask" | "more" | null {
  if (cap !== CAP || seed.askPerson !== undefined || !asksForItself(seed, depth)) return null;
  const i = (input ?? {}) as Record<string, unknown>;
  const extra = MORE.some((k) => (Array.isArray(i[k]) ? (i[k] as unknown[]).length > 0 : i[k] !== undefined)) || Number(i["expiresInDays"] ?? 0) > DEFAULT_EXPIRY_DAYS; // the card does not say how long it stays open
  const email = i["email"];
  return !extra && typeof i["role"] === "string" && plainRole(i["role"]) && typeof email === "string" && email.length <= LONGEST ? "ask" : "more";
}

/** What the agent is told when it asked for more. */
export const INVITE_ASK =
  "You can ask for an invitation for one email address as a Member or a Guest, open for a week at most and with nothing else in it, and the person you work for gets a card. For another role, a group or a place to start in, they invite the person themselves under Settings, People.";
