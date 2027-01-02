// Which address the daemon may open its line to browserd on (docker.ts).

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const ipNumber = (ip: string): number | null => {
  const m = IPV4.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.some((x) => x > 255) ? null : ((p[0]! << 24) | (p[1]! << 16) | (p[2]! << 8) | p[3]!) >>> 0;
};
/**
 * Is this the address of the browser service's own container? browserd names its address in its answer, and what a container says is never taken as it is: the server would post a key to it.
 * With the service's subnet known (read from the Engine), the address must be in it. Without it, it must at least be a private IPv4 address that is not this computer's loopback.
 */
export function channelAddressOk(address: unknown, port: unknown, subnet: string | null): boolean {
  if (typeof address !== "string" || typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
    return false;
  const ip = ipNumber(address);
  if (ip === null) return false;
  if (subnet !== null) {
    const [net, bitsText] = subnet.split("/");
    const base = ipNumber(net ?? "");
    const bits = Number(bitsText);
    if (base === null || !Number.isInteger(bits) || bits < 8 || bits > 32) return false;
    const mask = bits === 32 ? 0xffffffff : ~(0xffffffff >>> bits) >>> 0;
    return (ip & mask) >>> 0 === (base & mask) >>> 0;
  }
  const a = ip >>> 24;
  const b = (ip >>> 16) & 0xff;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
