// Which addresses a connected database may be dialled on. A private network is fine; this server itself (under any of its addresses),
// the link-local range and the cloud metadata services are not. The address that was checked is the one that is dialled.
import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import type { PgAddress } from "./pg-client.ts";

const NEVER_V4: readonly [string, number][] = [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["100.100.100.200", 32], ["168.63.129.16", 32]];
// ::/96 holds ::, ::1 and the old IPv4-compatible forms. 64:ff9b:1::/48 is a local translator's own range.
const NEVER_V6: readonly [string, number][] = [["::", 96], ["fe80::", 10], ["fec0::", 10], ["fd00:ec2::254", 128], ["64:ff9b:1::", 48]];

const sixToFour = (v4: string): string => {
  const [a, b, c, d] = v4.split(".").map(Number) as [number, number, number, number];
  return `2002:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}::`;
};

/** An IPv4 rule also covers the IPv6 ways of writing it: mapped (BlockList does that itself), NAT64 and 6to4. */
function addV4(list: BlockList, address: string, bits: number): void {
  list.addSubnet(address, bits, "ipv4");
  list.addSubnet(`64:ff9b::${address}`, 96 + bits, "ipv6");
  list.addSubnet(sixToFour(address), 16 + bits, "ipv6");
}

const ownAddresses = (): string[] => Object.values(networkInterfaces()).flatMap((all) => (all ?? []).map((i) => i.address));

export function forbiddenAddress(ip: string, own: readonly string[] = ownAddresses()): boolean {
  const list = new BlockList();
  for (const [address, bits] of NEVER_V4) addV4(list, address, bits);
  for (const [address, bits] of NEVER_V6) list.addSubnet(address, bits, "ipv6");
  for (const mine of own) {
    const address = mine.split("%")[0]!;
    if (isIP(address) === 4) addV4(list, address, 32);
    else if (isIP(address) === 6) list.addAddress(address, "ipv6");
  }
  const address = ip.split("%")[0]!;
  const family = isIP(address);
  return family === 0 || list.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Where to dial for this address: the checked number, with the name kept for the certificate. "unknown" and "forbidden" say why not. */
export async function dialled(address: PgAddress): Promise<PgAddress | "unknown" | "forbidden"> {
  const named = isIP(address.host) === 0;
  const found = named ? (await lookup(address.host, { all: true }).catch(() => [])).map((a) => a.address) : [address.host];
  if (found.length === 0) return "unknown";
  if (found.some((ip) => forbiddenAddress(ip))) return "forbidden";
  return { ...address, host: found[0]!, ...(named ? { serverName: address.host } : {}) };
}
