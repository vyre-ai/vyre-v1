// Commands sent to a person's own computer over its link (routes/compute-stream.ts holds the socket): sent, their output and end taken back.

/** A command sent to a person's own computer, until it says how it ended. */
interface ShState {
  nodeId: string;
  out(data: string): void;
  exit(code: number | null): void;
  failed(reason: string): void;
}

/** What a command on a person's own computer is given (ComputeStream.shell). */
export interface ShellSpec {
  person: string;
  command: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  clean?: boolean;
  /** The person asked for this themselves just now (lib/owner-asked.ts justAsked). */
  justAsked?: boolean;
  onData(text: string): void;
  signal: AbortSignal;
}

/** What the relay needs of a connected node. */
interface ShellNode {
  secure: boolean;
  peer: { open: boolean; send(data: string): void };
  device?: { person: string; home?: string };
}

export function createShellRelay(nodes: ReadonlyMap<string, ShellNode>, newId: () => string) {
  const shells = new Map<string, ShState>();
  return {
    /** The node went away: each of its commands fails and says so. */
    drop(nodeId: string): void {
      for (const [id, c] of [...shells]) {
        if (c.nodeId !== nodeId) continue;
        shells.delete(id);
        c.failed("The computer went to sleep or lost its connection, so the command was stopped there.");
      }
    },
    /** A frame from a node. True when it was about a command, whether or not it was one of that node's. */
    answer(nodeId: string, m: { t?: unknown }): boolean {
      if (m.t !== "sh_out" && m.t !== "sh_exit" && m.t !== "sh_no") return false;
      const r = m as unknown as { id?: unknown; data?: unknown; exitCode?: unknown; reason?: unknown };
      const id = typeof r.id === "string" ? r.id : "";
      const c = shells.get(id);
      if (!c || c.nodeId !== nodeId) return true; // not this socket's command: ignored
      if (m.t === "sh_out") {
        if (typeof r.data === "string") c.out(r.data);
        return true;
      }
      shells.delete(id);
      if (m.t === "sh_exit") c.exit(typeof r.exitCode === "number" ? r.exitCode : null);
      else c.failed(typeof r.reason === "string" ? r.reason.slice(0, 300) : "The computer refused the command.");
      return true;
    },
    run(nodeId: string, spec: ShellSpec): Promise<{ exitCode: number | null }> {
      return new Promise((ok, no) => {
        const n = nodes.get(nodeId);
        if (!n?.peer.open || !n.device)
          return no(new Error("That computer is not connected: it is off, asleep or Vyre is closed on it."));
        if (spec.person !== n.device.person) return no(new Error("That computer runs only its own person's commands."));
        // a command can carry a Vault value: the same rule as an engine process
        if (!n.secure)
          return no(new Error("This workspace needs a secure link (https) before it can run commands on your computer."));
        if (n.device.home === undefined) return no(new Error("That computer can not run commands yet: update Vyre on it."));
        const id = newId();
        const stop = (): void => {
          if (n.peer.open) n.peer.send(JSON.stringify({ t: "sh_stop", id }));
        };
        const done = (): void => spec.signal.removeEventListener("abort", stop);
        shells.set(id, {
          nodeId,
          out: (data) => spec.onData(data),
          exit: (exitCode) => (done(), ok({ exitCode })),
          failed: (reason) => (done(), no(new Error(reason))),
        });
        const { command, cwd, env, person, clean, justAsked } = spec;
        n.peer.send(JSON.stringify({ t: "sh_run", id, person, command, cwd, env, ...(clean ? { clean: true } : {}), ...(justAsked ? { justAsked: true } : {}) }));
        if (spec.signal.aborted) stop();
        else spec.signal.addEventListener("abort", stop, { once: true });
      });
    },
  };
}
