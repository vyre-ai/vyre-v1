// The ports something is listening on in an agent's workspace, so a server an agent started is on the same list as its jobs. Read from the kernel's own tables; the program name is found by the socket's
// number and is left out when it cannot be told.

export interface OpenPort {
  port: number;
  program?: string;
}

/** Prints "L <hex port> <socket number>" for each listening socket, then "P <socket number> <program>" for each of those a process holds. All open files are listed in one go: with one look per file a full
 * machine took 52 seconds, now under one. 127.0.0.11 is left out: that is Docker's own name server, in every container. The program is the first word it was started with: the kernel's short name is only the
 * main thread's, which Node calls "MainThread". */
export const PORTS_CMD = [
  "sh",
  "-c",
  `l=$(awk '$4=="0A" && $2 !~ /^0B00007F:/{n=split($2,a,":"); print "L", a[n], $10}' /proc/net/tcp /proc/net/tcp6 2>/dev/null); echo "$l"
{ echo "$l"; ls -l /dev/null /proc/[0-9]*/fd 2>/dev/null; } | awk '$1=="L"{w[$3]=1; next} /^\\/proc\\//{split($1,a,"/"); p=a[3]; next}
match($0, / -> socket:\\[[0-9]+\\]$/){s=substr($0, RSTART+12, RLENGTH-13); if (s in w) print p, s}' | while read -r p s; do
n=$(tr '\\0' '\\n' 2>/dev/null < /proc/"$p"/cmdline | head -n 1); n=\${n%%: *}; n=\${n##*/}; [ -n "$n" ] || n=$(cat /proc/"$p"/comm 2>/dev/null)
echo "P $s $n"; done; true`,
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
