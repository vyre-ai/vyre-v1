// What a program in the agent's container does with a door the key helper opened. Shared by the key helper's tests.
import http from "node:http";
import type net from "node:net";
import tls from "node:tls";
import { once } from "node:events";
import type { Door } from "../../sandbox/src/key-helper/client.ts";

export const GATE = "127.0.0.1";
export const AGENT = "127.0.0.2";

/** Ask the door for a way to a host. */
export async function connectVia(door: Door, target: string, from = AGENT): Promise<{ status: number; socket: net.Socket }> {
  const req = http.request({ host: GATE, port: door.port, method: "CONNECT", path: target, localAddress: from });
  req.end();
  const [res, socket] = (await once(req, "connect")) as [http.IncomingMessage, net.Socket];
  return { status: res.statusCode ?? 0, socket };
}
export async function secure(door: Door, socket: net.Socket, sni: string): Promise<tls.TLSSocket> {
  const s = tls.connect({ socket, servername: sni, ca: door.ca, checkServerIdentity: () => undefined });
  s.on("error", () => undefined);
  await once(s, "secureConnect");
  return s;
}
