// What the relay may send to, beyond the package's own peer policy (which refuses every private, loopback and reserved address). The relay\x27s own address is let through that policy on purpose, so that two relayed
// devices can meet there, but only on a port one of the relay\x27s own allocations holds: never another service of the machine, on a Space whose advertised address is one the machine does not see as its own (a
// cloud machine behind a public address), where the package would otherwise send the packet out over the network and back in.
export function relayMayReach(own: ReadonlySet<string>, held: ReadonlySet<number>, peer: { ip?: string | undefined; port?: number | undefined } | undefined): boolean {
  if (!peer?.ip) return false;
  if (!own.has(peer.ip)) return true; // any other address is the package\x27s policy to judge
  return peer.port !== undefined && held.has(Number(peer.port));
}
