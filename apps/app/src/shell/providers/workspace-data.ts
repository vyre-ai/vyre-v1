// The agent's workspace for the Computer tab's Terminal section (6 Nov design), read from the terminal replica and driven with terminal calls. Sessions are the agent's terminal rows (host
// agent_computer); `by` says whose each tab is. The workspace has no state of its own on the wire: it is Running while a session of it is alive and Asleep otherwise (it sleeps when idle and wakes on the
// next command, which is what Attach and Wake do by opening a session). A refusal on open, such as no room, comes back as the sentence the server sent.
import type { ScreenHooks } from "../../../../../client/src/index.ts";
import type {
  JobView,
  WorkspaceData,
  WorkspaceSession,
  WorkspaceView,
} from "../../places/chats/rightpane/work-model.ts";
import type { OpenRow } from "../../places/chats/rightpane/open-words.ts";

export interface TerminalRowLike {
  terminalId: string;
  name: string;
  host: string;
  agentId?: string | undefined;
  state: "running" | "idle" | "exited";
  cwd?: string | undefined;
  heldBy?: string | undefined;
  ownerId?: string | undefined;
  /** a row that only says someone else's terminal is there: counted, never drawn */
  elsewhere?: boolean | undefined;
  lastActiveAt?: number | undefined;
  by?: { kind: "agent" | "helper" | "person"; name?: string | undefined } | undefined;
}

/** What terminal.workspace says (never wakes anything): the workspace's state, where it runs, the project folders it mounts, and whether this person may attach and why not. One source for the rule. */
export interface WorkspaceRead {
  state: "running" | "asleep" | "waiting" | "none" | "unavailable";
  line?: string | undefined;
  host?: "space" | "server" | undefined;
  nodeId?: string | undefined;
  projects?: readonly string[] | undefined;
  canAttach: boolean;
  cannotAttach?: string | undefined;
  takeOver?: boolean | undefined;
  /** this person works in a place of their own on a shared agent's computer */
  ownPlace?: boolean | undefined;
}

/**
 * The workspace as the pane draws it: its state from terminal.workspace, its sessions from the agent's live terminal rows. A workspace not made yet (none) is Asleep: it is made and woken by the first
 * Attach. One with no computer to run it (unavailable) is a line the person can act on.
 */
export function workspaceView(
  agentId: string,
  read: WorkspaceRead,
  rows: readonly TerminalRowLike[],
  projectNames: readonly string[] = [],
  lastCommands: ReadonlyMap<string, string> = new Map(),
): WorkspaceView {
  const here = rows.filter((r) => r.agentId === agentId && r.host === "agent_computer" && r.state !== "exited");
  // what is someone else's is counted and never drawn: the tab shows a person their own side of the computer
  const mine = here.filter((r) => r.elsewhere !== true);
  const others = here.length - mine.length;
  const sessions: WorkspaceSession[] = mine.map((r) => ({
    name: r.name,
    terminalId: r.terminalId,
    state: r.state,
    ...(r.cwd ? { cwd: r.cwd } : {}),
    ...(r.heldBy ? { heldBy: r.heldBy } : {}),
    ...(r.ownerId ? { ownerId: r.ownerId } : {}),
    ...(lastCommands.get(r.terminalId) ? { lastCommand: lastCommands.get(r.terminalId) as string } : {}),
    owner: r.by ?? { kind: "agent" },
    ...(r.lastActiveAt !== undefined ? { lastActiveAt: r.lastActiveAt } : {}),
  }));
  // One rule for every word (the head, each row, the terminal's bar, the agent page): a computer is never Asleep while one of its terminals is running a command or a person holds its keyboard. The server's
  // read can lag a terminal that just opened (or answer from a host that keeps no container), the rows cannot: a running terminal is a running computer.
  const busy = mine.some((r) => r.state === "running" || r.heldBy !== undefined);
  const state = read.state === "none" ? "asleep" : read.state === "asleep" && busy ? "running" : read.state;
  return {
    state,
    sessions,
    canAttach: read.canAttach && read.state !== "unavailable",
    ...(read.ownPlace === true ? { ownPlace: true } : {}),
    ...(others > 0 ? { others } : {}),
    ...(read.takeOver === false ? { takeOver: false } : {}),
    // waiting and unavailable say why; running says what keeps it awake past its idle time ("running: tail -f app.log")
    ...(read.state === "waiting" || read.state === "unavailable" || read.state === "running"
      ? read.line
        ? { line: read.line }
        : {}
      : {}),
    ...(read.cannotAttach
      ? { cannotAttach: read.cannotAttach }
      : read.state === "unavailable" && read.line
        ? { cannotAttach: read.line }
        : {}),
    ...(projectNames.length > 0 ? { projects: projectNames } : {}),
  };
}

const sentence = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : "That did not work. Try again.";

const POLL_MS = 5000;

export function workspaceData(d: {
  screens: ScreenHooks;
  call(cap: string, input: unknown): Promise<unknown>;
  newKey(): string;
  openTerminal(terminalId: string): void;
  every?(f: () => void, ms: number): () => void;
}): WorkspaceData {
  const every =
    d.every ??
    ((f, ms) => {
      const t = setInterval(f, ms);
      return () => clearInterval(t);
    });
  const names = new Map<string, string>();
  // every open watch, by agent: a terminal that draws is the proof that the computer is awake, so the words are read again at once and never wait for the next poll
  const refreshers = new Map<string, Set<() => void>>();
  const ensuring = new Map<string, Promise<string>>();
  const lastSeen = new Map<string, Map<string, string>>();
  // the state each terminal last said in terminal.status (the host's own word): the list is patched by events and an exit or a command's start is none, so a row shows the newer of the two
  const lastStates = new Map<string, Map<string, TerminalRowLike["state"]>>();
  const withStates = (agentId: string, rows: readonly TerminalRowLike[]): TerminalRowLike[] => {
    const m = lastStates.get(agentId);
    return rows.map((r) =>
      m?.has(r.terminalId) ? { ...r, state: m.get(r.terminalId) as TerminalRowLike["state"] } : r,
    );
  };
  const nameOfProject = async (id: string): Promise<string | null> => {
    const known = names.get(id);
    if (known !== undefined) return known;
    try {
      const n = ((await d.call("projects.get", { projectId: id })) as { project?: { title?: string; name?: string } })
        .project;
      const v = n?.title ?? n?.name;
      if (v) {
        names.set(id, v);
        return v;
      }
    } catch {
      /* left out: never a raw id */
    }
    return null;
  };
  const open = async (agentId: string): Promise<string> => {
    try {
      return (
        (await d.call("terminal.open", { host: "agent_computer", agentId, own: true, idempotencyKey: d.newKey() })) as {
          terminal: { terminalId: string };
        }
      ).terminal.terminalId;
    } catch (e) {
      throw Object.assign(new Error(sentence(e)), { cause: e });
    }
  };
  const endedHolds = async (agentId: string, rows: readonly TerminalRowLike[]): Promise<ReadonlySet<string>> => {
    if (!rows.some((r) => r.agentId === agentId && r.heldBy !== undefined)) return new Set();
    const said = (await d.call("terminal.list", { host: "agent_computer" }).catch(() => ({}))) as {
      terminals?: readonly TerminalRowLike[];
    };
    return new Set((said.terminals ?? []).filter((r) => r.heldBy === undefined).map((r) => r.terminalId));
  };
  type Rows = {
    getSnapshot(): { status: string; data?: { terminals: readonly TerminalRowLike[] } };
    subscribe(l: () => void): () => void;
  };
  const rowsQuery = (): Rows =>
    d.screens.query("chats.terminal-list", "terminals", { host: "agent_computer" }) as unknown as Rows;
  return {
    watch(agentId, on) {
      const q = rowsQuery();
      let live = true;
      let seq = 0;
      let shown = false;
      const push = (): void => {
        const mine = ++seq;
        void (async () => {
          const read = (await d.call("terminal.workspace", { agentId })) as WorkspaceRead;
          const snap = q.getSnapshot();
          const rows = snap.status === "ready" && snap.data ? snap.data.terminals : [];
          const projects = (await Promise.all((read.projects ?? []).map(nameOfProject))).filter(
            (x): x is string => x !== null,
          );
          // the jobs it keeps running: asked only while it is awake (an asleep computer runs none, and the question never wakes it)
          const jobs: JobView[] =
            read.state === "running"
              ? (
                  (
                    (await d.call("terminal.job.list", { agentId }).catch(() => ({ jobs: [] }))) as {
                      jobs?: JobView[];
                    }
                  ).jobs ?? []
                ).filter((j) => typeof j.jobId === "string")
              : [];
          // the one list of what it has open, for when each closes: it never wakes the computer, and a host without it says nothing
          const open = (
            (await d.call("terminal.workspace_list", { agentId }).catch(() => ({}))) as { rows?: OpenRow[] }
          ).rows;
          // a hold nobody used for 15 minutes ends with no event, so the list still names its holder: while a row is held the server is asked, and its answer can only take a holder away, never add one
          const ended = await endedHolds(agentId, rows);
          const now = rows.map((r) => (ended.has(r.terminalId) ? { ...r, heldBy: undefined } : r));
          // what each terminal last printed, for the row's one live line: read for a few rows, never blocking the first paint (it comes with the next answer)
          const mineRows = rows.filter(
            (r) => r.agentId === agentId && r.host === "agent_computer" && r.state !== "exited",
          );
          if (live && mine === seq) {
            shown = true;
            on({
              ...workspaceView(agentId, read, withStates(agentId, now), projects, lastSeen.get(agentId)),
              ...(jobs.length > 0 ? { jobs } : {}),
              ...(open ? { open } : {}),
            });
          }
          if (mineRows.length > 0 && mineRows.length <= 12 && read.state === "running") {
            try {
              const st = (await d.call("terminal.status", { terminalIds: mineRows.map((r) => r.terminalId) })) as {
                rows?: Array<{ terminalId: string; state?: TerminalRowLike["state"]; lastCommand?: string }>;
              };
              const m = new Map<string, string>();
              for (const x of st.rows ?? [])
                if (x.lastCommand && x.lastCommand.trim() !== "")
                  m.set(x.terminalId, x.lastCommand.trim().slice(0, 160));
              const ss = new Map<string, TerminalRowLike["state"]>();
              for (const x of st.rows ?? []) if (x.state) ss.set(x.terminalId, x.state);
              const before = JSON.stringify([[...(lastSeen.get(agentId) ?? [])], [...(lastStates.get(agentId) ?? [])]]);
              lastSeen.set(agentId, m);
              lastStates.set(agentId, ss);
              if (live && mine === seq && JSON.stringify([[...m], [...ss]]) !== before)
                on({
                  ...workspaceView(agentId, read, withStates(agentId, now), projects, m),
                  ...(jobs.length > 0 ? { jobs } : {}),
                  ...(open ? { open } : {}),
                });
            } catch {
              /* the rows keep what they had */
            }
          }
        })().catch((e: unknown) => {
          // never a placeholder that does not fill: until a first answer comes, the refusal is the line (the next poll replaces it)
          if (live && mine === seq && !shown) on({ state: "error", sessions: [], canAttach: false, line: sentence(e) });
        });
      };
      const off = q.subscribe(push);
      const stop = every(push, POLL_MS);
      const mine = refreshers.get(agentId) ?? new Set<() => void>();
      mine.add(push);
      refreshers.set(agentId, mine);
      push();
      return () => {
        live = false;
        off();
        stop();
        mine.delete(push);
      };
    },
    refresh(agentId) {
      for (const f of refreshers.get(agentId) ?? []) f();
    },
    async wake(agentId) {
      await open(agentId);
    },
    async stopJob(agentId, jobId) {
      try {
        await d.call("terminal.job.stop", { agentId, jobId, idempotencyKey: d.newKey() });
      } catch (e) {
        throw Object.assign(new Error(sentence(e)), { cause: e });
      }
      for (const f of refreshers.get(agentId) ?? []) f();
    },
    // the agent's computer has a terminal open before anyone asks: one open at a time per agent, and only while the agent has none (a second pane or a second call finds the first one's)
    async ensure(agentId) {
      const pending = ensuring.get(agentId);
      if (pending) return pending;
      const s = rowsQuery().getSnapshot();
      const has =
        s.status === "ready" && s.data
          ? s.data.terminals.find(
              (r) =>
                r.agentId === agentId && r.host === "agent_computer" && r.state !== "exited" && r.by?.kind === "agent",
            )
          : undefined;
      if (has) return has.terminalId;
      const p = open(agentId).then(
        (id) => {
          ensuring.delete(agentId);
          return id;
        },
        (e: unknown) => {
          ensuring.delete(agentId);
          throw e;
        },
      );
      ensuring.set(agentId, p);
      return p;
    },
    open(terminalId) {
      d.openTerminal(terminalId);
    },
    async attach(agentId) {
      const s = rowsQuery().getSnapshot();
      const own =
        s.status === "ready" && s.data
          ? s.data.terminals.find(
              (r) =>
                r.agentId === agentId &&
                r.host === "agent_computer" &&
                r.state !== "exited" &&
                (!r.by || r.by.kind === "agent"),
            )
          : undefined;
      d.openTerminal(own ? own.terminalId : await open(agentId));
    },
  };
}
