// The address a phone opens this computer by. A Space on a server has one of its own; a Space that runs on this computer gets one the first time somebody adds a phone.
import type { CapCall } from "../shell/session/caps.ts";

/** This computer's phone address (Settings > Computers > Phone access), when it has claimed one: the https name and the box key its link carries. */
export interface PhoneAddress {
  url: string;
  boxKey: string;
}
interface Answer {
  state?: string;
  url?: string;
  link?: string;
  online?: boolean;
  detail?: string;
}
type Ask = (cap: string, input: unknown) => Promise<unknown>;

const addressIn = (p: Answer): PhoneAddress | null => {
  const key = /#box=([A-Za-z0-9_-]{43})$/.exec(p.link ?? "")?.[1];
  return p.state === "claimed" && typeof p.url === "string" && key ? { url: p.url, boxKey: key } : null;
};

export async function phoneAddressOf(call: CapCall | Ask): Promise<PhoneAddress | null> {
  try {
    return addressIn((await (call as Ask)("network.phone", {})) as Answer);
  } catch {
    return null;
  }
}

export const NO_NETWORK = "This computer is not online. Check your connection and try again.";
/** There is no address yet and the person has not said yes to making one: a public name is never made by opening a window. */
export const ASK_FIRST = "ask-first";
const NOT_MADE = "Could not make a code. Check your connection and try again.";
/** The computer tries a few names, each with a wait of its own, before it says it could not. */
const MAKING_MS = 60_000;
/** An address that is there while the computer is not online: a moment for the link to come up, then the person hears it. */
const ONLINE_MS = 12_000;

export interface MakeOptions {
  now(): number;
  wait(ms: number): Promise<void>;
  /** False when the window is gone: the asking stops. An address that is being made is made all the same. */
  open(): boolean;
  /** True until the person says yes: nothing is claimed, and the answer is ASK_FIRST. */
  askFirst?: boolean;
}

/** The address of a Space that runs on this computer: the one it has, or a new one once the person has said yes. An answer in words when there is none to be had. */
export async function makePhoneAddress(call: CapCall | Ask, o: MakeOptions): Promise<PhoneAddress | string> {
  const ask = call as Ask;
  const began = o.now();
  let claimedAt: number | null = null;
  let asked = false;
  let lost = 0;
  while (o.open()) {
    let p: Answer;
    try {
      p = (await ask("network.phone", {})) as Answer;
      if (!asked && p.state !== "claimed" && p.state !== "claiming") {
        if (o.askFirst) return ASK_FIRST;
        await ask("network.phone_claim", { idempotencyKey: `phone-${globalThis.crypto?.randomUUID?.() ?? o.now()}` });
        asked = true;
        continue;
      }
      lost = 0;
    } catch {
      // one lost answer is nothing
      if (++lost > 2) return NOT_MADE;
      await o.wait(500);
      continue;
    }
    const address = addressIn(p);
    if (address) {
      if (p.online) return address;
      claimedAt ??= o.now();
      if (o.now() - claimedAt > ONLINE_MS) return NO_NETWORK;
    } else if (p.state === "failed") return p.detail ?? NOT_MADE;
    if (o.now() - began > MAKING_MS) return NOT_MADE;
    await o.wait(500);
  }
  return NOT_MADE;
}
