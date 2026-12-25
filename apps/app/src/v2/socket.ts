// The one place the v2 surfaces get a socket: the live provider calls this with an address a capability handed out (the ticket opens once).
import type { SocketLike } from "../../../../ui/src/v2/provider/types.ts";
import type { TalkSocket } from "../../../../ui/src/Composer/talk.ts";

export function openSocket(url: string): SocketLike {
  const WS = (globalThis as { WebSocket?: new (u: string) => SocketLike & { binaryType: string } }).WebSocket;
  if (!WS) throw new Error("no WebSocket here");
  const s = new WS(url);
  // a browser hands bytes out as a Blob unless asked, and the live picture reads only bytes
  s.binaryType = "arraybuffer";
  return s;
}

/** A socket to a speech service, on the short-lived address talk.session handed out: the provider's own, never a path of this Space. */
export function openSpeechSocket(url: string, protocols: string[]): TalkSocket {
  const WS = (globalThis as { WebSocket?: new (u: string, p: string[]) => TalkSocket }).WebSocket;
  if (!WS) throw new Error("no WebSocket here");
  return new WS(url, protocols);
}
