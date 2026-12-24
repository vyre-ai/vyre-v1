// The ports something is listening on in an agent's workspace, so a server an agent started is on the same list as its jobs. Read from the kernel's own tables; the program name is found by the socket's
// number and is left out when it cannot be told.

export interface OpenPort {
  port: number;
  program?: string;
}

/** Prints "L <hex port> <socket number>" for each listening socket, then "P <socket number> <program>" for each socket a process holds. 127.0.0.11 is left out: that is Docker's own name server, in every
 * container. The program is the first word it was started with: the kernel's short name is only the main thread's, which Node calls "MainThread". */
export const PORTS_CMD = [
  "sh",
  "-c",
  `awk '$4=="0A" && $2 !~ /^0B00007F:/{n=split($2,a,":"); print "L", a[n], $10}' /proc/net/tcp /proc/net/tcp6 2>/dev/null
for p in /proc/[0-9]*; do n=; for f in "$p"/fd/*; do l=$(readlink "$f" 2>/dev/null); case $l in socket:*) s=\${l#socket:[}
[ -n "$n" ] || { n=$(tr '\\0' '\\n' 2>/dev/null < "$p"/cmdline | head -n 1); n=\${n%%: *}; n=\${n##*/}; [ -n "$n" ] || n=$(cat "$p"/comm 2>/dev/null); }
echo "P \${s%]} $n";; esac; done; done; true`,
] as const;

/** One row per port, lowest first: the same server on IPv4 and IPv6 is one. */
export function openPorts(stdout: string): OpenPort[] {
  const program = new Map<string, string>();
  const listening: Array<{ port: number; socket: string }> = [];
  for (const line of stdout.split("\n")) {
    const [kind, a = "", ...rest] = line.trim().split(" ");
    if (kind === "P" && rest.length > 0) program.set(a, rest.join(" "));
    else if (kind === "L" && /^[0-9A-Fa-f]{4}$/.test(a)) listening.push({ port: Number.parseInt(a, 16), socket: rest[0] ?? "" });
  }
  const out = new Map<number, OpenPort>();
  for (const l of listening) {
    const name = program.get(l.socket);
    const had = out.get(l.port);
    if (!had || (!had.program && name)) out.set(l.port, { port: l.port, ...(name ? { program: name.slice(0, 60) } : {}) });
  }
  return [...out.values()].sort((a, b) => a.port - b.port).slice(0, 100);
}
