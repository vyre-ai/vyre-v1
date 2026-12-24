// The address a phone opens this computer by, when it has claimed one.
import type { CapCall } from "../shell/session/caps.ts";

/** This computer's phone address (Settings > Computers > Phone access), when it has claimed one: the https name and the box key its link carries. */
export interface PhoneAddress {
  url: string;
  boxKey: string;
}
export async function phoneAddressOf(call: CapCall): Promise<PhoneAddress | null> {
  try {
    const p = (await call("network.phone", {})) as { state?: string; url?: string; link?: string };
    const key = /#box=([A-Za-z0-9_-]{43})$/.exec(p.link ?? "")?.[1];
    return p.state === "claimed" && typeof p.url === "string" && key ? { url: p.url, boxKey: key } : null;
  } catch {
    return null;
  }
}
