// The key helper as a process of its own, as a server runs it: it shares no memory with the test (or with Vyre). Arguments: the socket, the made-up world's port, the agent's gateway.
import net from "node:net";
import tls from "node:tls";
import { createKeyHelper } from "../../sandbox/src/key-helper/server.ts";

// A real helper's first secure connection is slow to set up, and the host's first bytes are waiting by the time it looks. SLOW_TLS makes that happen every time.
const slow = Number(process.env["SLOW_TLS"] ?? 0);
if (slow > 0) {
  const real = tls.connect;
  (tls as { connect: unknown }).connect = (options: tls.ConnectionOptions) => {
    const s = real(options);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slow);
    return s;
  };
}
const [listen, port, gate] = process.argv.slice(2) as [string, string, string];
tls.setDefaultCACertificates([...tls.getCACertificates("default"), process.env["WORLD_CA"] as string]);
const card = { address: gate, netmask: "", family: "IPv4" as const, mac: "", internal: false, cidr: `${gate}/8` };
const helper = createKeyHelper({
  listen,
  interfaces: () => ({ "br-0a": [card] }),
  lookup: async () => ["203.0.113.10"],
  // connected before it is handed over, as the proxy own connect does
  connect: () =>
    new Promise((resolve, reject) => {
      const s = net.connect(Number(port), "127.0.0.1", () => resolve(s));
      s.once("error", reject);
    }),
});
await helper.listening;
process.stdout.write("up\n");
