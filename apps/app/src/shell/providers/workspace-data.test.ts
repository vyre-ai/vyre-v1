// The Terminal section's data in the shell: the workspace's state and the attach rule from terminal.workspace (one source), the sessions from the agent's terminal rows, and Attach and Wake as terminal calls.
import test from "node:test";
import assert from "node:assert/strict";
import { workspaceData, workspaceView } from "./workspace-data.ts";
import { terminalsHead } from "../../places/chats/rightpane/work-model.ts";
import type { TerminalRowLike, WorkspaceRead } from "./workspace-data.ts";

const row = (o: Partial<TerminalRowLike> & { terminalId: string; name: string }): TerminalRowLike => ({
  host: "agent_computer",
  agentId: "agt_dex",
  state: "running",
  ...o,
});
const LINE = "Waiting for room on the Space server. Add a compute server in Console > Computers to run more.";
const read = (o: Partial<WorkspaceRead> = {}): WorkspaceRead => ({ state: "running", canAttach: true, ...o });

test("the workspace view takes its state, line and attach rule from terminal.workspace, and its sessions from the agent's live rows", () => {
  const rows = [
    row({ terminalId: "t1", name: "main", by: { kind: "agent" } }),
    row({ terminalId: "t2", name: "tests", by: { kind: "helper", name: "Tess" } }),
    row({ terminalId: "t3", name: "old", state: "exited" }),
    row({ terminalId: "t4", name: "other", agentId: "agt_other" }),
    row({ terminalId: "t5", name: "mine", host: "device" }),
    row({ terminalId: "t6", name: "plain" }),
  ];
  const v = workspaceView("agt_dex", read(), rows, ["Client portal launch"]);
  assert.equal(v.state, "running");
  assert.deepEqual(
    v.sessions.map((s) => [s.name, s.owner]),
    [
      ["main", { kind: "agent" }],
      ["tests", { kind: "helper", name: "Tess" }],
      ["plain", { kind: "agent" }],
    ],
  );
  assert.deepEqual(v.projects, ["Client portal launch"]);
  assert.equal(v.canAttach, true);
});

test("asleep, waiting (with the line), not made yet (asleep: Attach makes it) and no machine to run it (a line to act on, nothing to press)", () => {
  assert.equal(workspaceView("agt_dex", read({ state: "asleep" }), []).state, "asleep");
  assert.deepEqual(workspaceView("agt_dex", read({ state: "waiting", line: LINE }), []), {
    state: "waiting",
    sessions: [],
    canAttach: true,
    line: LINE,
  });
  assert.equal(workspaceView("agt_dex", read({ state: "none" }), []).state, "asleep");
  const gone = workspaceView(
    "agt_dex",
    read({ state: "unavailable", line: "No machine here can run workspaces. Install Docker, or add a server." }),
    [],
  );
  // owner walk, 12 Nov: not a red "Needs attention" but its own quiet state, with the line and nothing to press
  assert.equal(gone.state, "unavailable");
  assert.equal(gone.canAttach, false);
  assert.match(gone.line ?? "", /Install Docker/);
});

test("one rule for every word: a computer is never Asleep while one of its terminals runs a command or a person holds its keyboard", () => {
  // the read is the host's; a host that keeps no container, or a read that lags a terminal that just opened, says asleep beside a terminal that is running
  const runningRow = row({ terminalId: "t1", name: "agent", state: "running", by: { kind: "agent" } });
  const asleepRead = read({ state: "asleep" });
  const v = workspaceView("agt_dex", asleepRead, [runningRow]);
  assert.equal(v.state, "running");
  assert.equal(terminalsHead(v).word, "Running");
  const held = workspaceView("agt_dex", asleepRead, [
    row({ terminalId: "t2", name: "agent", state: "idle", heldBy: "usr_me", by: { kind: "agent" } }),
  ]);
  assert.equal(terminalsHead(held).word, "Ready");
  // an idle terminal in a computer that sleeps is Asleep, as the server says; a terminal that ended is not a running computer
  assert.equal(
    workspaceView("agt_dex", asleepRead, [row({ terminalId: "t3", name: "agent", state: "idle" })]).state,
    "asleep",
  );
  assert.equal(
    workspaceView("agt_dex", asleepRead, [row({ terminalId: "t4", name: "x", state: "exited" })]).state,
    "asleep",
  );
  // someone else's terminal is not drawn and does not wake the words of this person's computer view
  assert.equal(
    workspaceView("agt_dex", asleepRead, [row({ terminalId: "t5", name: "o", state: "running", elsewhere: true })])
      .state,
    "asleep",
  );
});

test("who may attach is the server's answer, with its sentence", () => {
  const v = workspaceView(
    "agt_dex",
    read({ canAttach: false, cannotAttach: "Only Maya can attach to their Assistant's terminal." }),
    [],
  );
  assert.deepEqual([v.canAttach, v.cannotAttach], [false, "Only Maya can attach to their Assistant's terminal."]);
});

function wire(
  rows: TerminalRowLike[],
  o: {
    fail?: string;
    ws?: WorkspaceRead;
    projects?: Record<string, string>;
    list?: () => readonly TerminalRowLike[];
    status?: Array<{ terminalId: string; lastCommand?: string }>;
  } = {},
) {
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const opened: string[] = [];
  let listener: () => void = () => undefined;
  const ticks: Array<() => void> = [];
  const queries: Array<{ id: string; name: string; state: unknown }> = [];
  let workspace = o.ws ?? read({ projects: ["prj_a", "prj_gone"] });
  const screens = {
    query: (id: string, name: string, state: unknown) => {
      queries.push({ id, name, state });
      return {
        subscribe: (l: () => void) => {
          listener = l;
          return () => {
            listener = () => undefined;
          };
        },
        getSnapshot: () => ({ status: "ready", data: { terminals: rows } }),
      };
    },
  };
  const data = workspaceData({
    screens: screens as never,
    newKey: () => "k1",
    openTerminal: (id) => opened.push(id),
    every: (f) => {
      ticks.push(f);
      return () => {
        ticks.splice(ticks.indexOf(f), 1);
      };
    },
    call: async (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      if (cap === "terminal.workspace") return workspace;
      if (cap === "projects.get") {
        const t = (o.projects ?? { prj_a: "Client portal launch" })[String((input as { projectId: string }).projectId)];
        if (!t) throw new Error("no such project");
        return { project: { title: t } };
      }
      if (cap === "terminal.status") return { rows: o.status ?? [] };
      if (cap === "terminal.list") {
        if (!o.list) throw new Error("down");
        return { terminals: o.list() };
      }
      if (o.fail) throw new Error(o.fail);
      return { terminal: { terminalId: "t_new" } };
    },
  });
  return {
    data,
    calls,
    opened,
    queries,
    ticks,
    fire: () => listener(),
    rows,
    set: (w: WorkspaceRead) => {
      workspace = w;
    },
  };
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

test("watch reads terminal.workspace and the agent's rows now, on a change of the rows and on each tick; project names, never raw ids; stopping ends it", async () => {
  const w = wire([row({ terminalId: "t1", name: "main" })]);
  const seen: string[] = [];
  const off = w.data.watch("agt_dex", (v) =>
    seen.push(`${v.state}:${v.sessions.length}:${(v.projects ?? []).join("|")}`),
  );
  await flush();
  assert.deepEqual(w.queries, [{ id: "chats.terminal-list", name: "terminals", state: { host: "agent_computer" } }]);
  assert.deepEqual(seen, ["running:1:Client portal launch"], "the project that cannot be read is left out");
  w.rows.length = 0;
  w.set(read({ state: "asleep" }));
  w.fire();
  await flush();
  assert.equal(seen.at(-1), "asleep:0:");
  w.ticks[0]!();
  await flush();
  assert.equal(seen.length, 3);
  off();
  assert.equal(w.ticks.length, 0);
});

test("refresh reads the workspace again at once, for the agent whose terminal drew, and for no other", async () => {
  const w = wire([row({ terminalId: "t1", name: "main", state: "idle" })], {});
  const seen: string[] = [];
  const off = w.data.watch("agt_dex", (v) => seen.push(v.state));
  await flush();
  assert.deepEqual(seen, ["running"]);
  // the computer woke (a terminal drew): the next read is now, not at the next poll
  w.set(read({ state: "asleep" }));
  w.data.refresh?.("agt_dex");
  await flush();
  assert.deepEqual(seen, ["running", "asleep"]);
  w.data.refresh?.("agt_other");
  await flush();
  assert.equal(seen.length, 2);
  off();
  w.data.refresh?.("agt_dex");
  await flush();
  assert.equal(seen.length, 2, "a stopped watch is not read");
});

test("attach opens the agent's own live session in the terminal tab, and opens one first (waking the workspace) when there is none", async () => {
  const a = wire([
    row({ terminalId: "t_helper", name: "tests", by: { kind: "helper", name: "Tess" } }),
    row({ terminalId: "t_own", name: "main", by: { kind: "agent" } }),
  ]);
  await a.data.attach("agt_dex");
  assert.deepEqual(a.opened, ["t_own"]);
  assert.deepEqual(a.calls, []);
  const b = wire([]);
  await b.data.attach("agt_dex");
  assert.deepEqual(b.calls, [
    { cap: "terminal.open", input: { host: "agent_computer", agentId: "agt_dex", own: true, idempotencyKey: "k1" } },
  ]);
  assert.deepEqual(b.opened, ["t_new"]);
});

test("wake opens a session without showing it; a refusal comes back as the server's sentence", async () => {
  const a = wire([]);
  await a.data.wake("agt_dex");
  assert.equal(a.calls[0]?.cap, "terminal.open");
  assert.deepEqual(a.opened, []);
  const b = wire([], { fail: LINE });
  await assert.rejects(() => b.data.attach("agt_dex"), /Waiting for room on the Space server/);
  assert.deepEqual(b.opened, []);
});

test("a workspace kept awake by running work shows what runs in its line (12 Nov, review 6)", () => {
  const v = workspaceView(
    "agt_dex",
    { state: "running", canAttach: true, line: "running: tail -f app.log" } as never,
    [],
  );
  assert.equal(v.line, "running: tail -f app.log");
  assert.deepEqual(terminalsHead(v), { word: "Running", dot: "run" });
});

test("owner walk: a workspace nothing can run is 'Not running' with the line, and nothing to open", async () => {
  const v = workspaceView(
    "agt_dex",
    {
      state: "unavailable",
      canAttach: false,
      line: "No computer is set up for agents yet. An admin of this Space can add one in Console > Computers.",
      cannotAttach: "There is no workspace to attach to.",
    } as never,
    [],
  );
  assert.equal(v.state, "unavailable");
  assert.deepEqual(terminalsHead(v), { word: "Not running", dot: "dead" });
  assert.equal(v.canAttach, false, "nothing to open");
});

test("the agent's terminal is opened in the background once when it has none, never twice at the same time, never when it already has one", async () => {
  const a = wire([]);
  await Promise.all([a.data.ensure!("agt_dex"), a.data.ensure!("agt_dex")]);
  assert.equal(a.calls.filter((c) => c.cap === "terminal.open").length, 1, "two panes, one terminal");
  assert.deepEqual(a.opened, [], "no layer opens over the chat");
  const b = wire([row({ terminalId: "t_own", name: "main", by: { kind: "agent" } })]);
  await b.data.ensure!("agt_dex");
  assert.deepEqual(b.calls, [], "it has one");
  const c = wire([], { fail: LINE });
  await assert.rejects(() => c.data.ensure!("agt_dex"), /Waiting for room/);
});

test("a terminal row opens that terminal, and the view carries each row's id, state and folder", () => {
  const a = wire([row({ terminalId: "t_1", name: "main", cwd: "~/portal", state: "idle", by: { kind: "agent" } })]);
  a.data.open!("t_1");
  assert.deepEqual(a.opened, ["t_1"]);
  const v = workspaceView("agt_dex", read(), [
    row({ terminalId: "t_1", name: "main", cwd: "~/portal", state: "idle" }),
  ]);
  assert.deepEqual(
    v.sessions.map((s) => [s.terminalId, s.state, s.cwd]),
    [["t_1", "idle", "~/portal"]],
  );
});

test("a row carries who has the keyboard and what it last printed", () => {
  const v = workspaceView(
    "agt_dex",
    read(),
    [row({ terminalId: "t_1", name: "main", heldBy: "usr_sara" }), row({ terminalId: "t_2", name: "build" })],
    [],
    new Map([["t_1", "npm test"]]),
  );
  assert.deepEqual(
    v.sessions.map((s) => [s.terminalId, s.heldBy, s.lastCommand]),
    [
      ["t_1", "usr_sara", "npm test"],
      ["t_2", undefined, undefined],
    ],
  );
});

test("the last line of each terminal comes from terminal.status after the first paint; the same lines do not paint again", async () => {
  const w = wire([row({ terminalId: "t1", name: "main", cwd: "~/portal" })], {
    status: [{ terminalId: "t1", lastCommand: "  npm test  " }],
  });
  const seen: Array<string | undefined> = [];
  const off = w.data.watch("agt_dex", (v) => seen.push(v.sessions[0]?.lastCommand));
  await flush();
  await flush();
  assert.deepEqual(seen, [undefined, "npm test"], "first paint without it, then the line, trimmed");
  w.ticks[0]!();
  await flush();
  await flush();
  assert.equal(seen.length, 3, "a tick repaints from the workspace read, but the status answer was the same");
  assert.ok(w.calls.some((c) => c.cap === "terminal.status"));
  off();
});

test("a row shows the state terminal.status last said: a terminal the list still calls idle is Running, and one that ended drops out of the pane", async () => {
  const w = wire([row({ terminalId: "t1", name: "main" }), row({ terminalId: "t2", name: "build" })], {
    status: [
      { terminalId: "t1", state: "running" },
      { terminalId: "t2", state: "exited" },
    ] as never,
  });
  const seen: Array<Array<[string, string]>> = [];
  const off = w.data.watch("agt_dex", (v) => seen.push(v.sessions.map((s) => [s.name, s.state ?? ""])));
  await flush();
  await flush();
  off();
  assert.deepEqual(seen.at(-1), [["main", "running"]]);
});

test("a row that only says someone else's terminal is there is counted and never drawn, and the person's own place is said", async () => {
  const { workspaceView } = await import("./workspace-data.ts");
  const AG = "agt_nova";
  const rows = [
    {
      terminalId: "trm_mine",
      name: "bea",
      host: "agent_computer",
      agentId: AG,
      state: "idle" as const,
      cwd: "/people/u20000",
      by: { kind: "person" as const },
      ownerId: "usr_bea",
    },
    {
      terminalId: "trm_ada",
      name: "Someone else's terminal",
      host: "agent_computer",
      agentId: AG,
      state: "idle" as const,
      cwd: "",
      elsewhere: true,
    },
    {
      terminalId: "trm_ada2",
      name: "Someone else's terminal",
      host: "agent_computer",
      agentId: AG,
      state: "running" as const,
      cwd: "",
      elsewhere: true,
    },
  ];
  const v = workspaceView(AG, { state: "running", canAttach: true, ownPlace: true }, rows);
  assert.deepEqual(
    v.sessions.map((s) => s.terminalId),
    ["trm_mine"],
  );
  assert.equal(v.others, 2);
  assert.equal(v.ownPlace, true);
  const owner = workspaceView(AG, { state: "running", canAttach: true }, rows.slice(1));
  assert.equal(owner.sessions.length, 0);
  assert.equal(owner.ownPlace, undefined);
});

test("a keyboard nobody used for 15 minutes goes back with no event: the kept list still names the person, so the server is asked while someone holds it, and only then", async () => {
  const kept = row({ terminalId: "t1", name: "main", state: "idle", heldBy: "usr_me" });
  let server: TerminalRowLike[] = [kept];
  let down = false;
  const w = wire([kept], {
    list: () => {
      if (down) throw new Error("down");
      return server;
    },
  });
  // the question to the server is a few steps more than the other reads
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await flush();
  };
  const seen: Array<string | undefined> = [];
  const off = w.data.watch("agt_dex", (v) => seen.push(v.sessions[0]?.heldBy));
  await settle();
  assert.equal(seen.at(-1), "usr_me");
  down = true;
  w.ticks[0]!();
  await settle();
  assert.equal(seen.at(-1), "usr_me", "a server that cannot be asked takes nobody's keyboard away");
  down = false;
  server = [row({ terminalId: "t1", name: "main", state: "idle" })];
  w.ticks[0]!();
  await settle();
  assert.equal(seen.at(-1), undefined, "the server says it ended");
  w.rows[0] = row({ terminalId: "t1", name: "main", state: "idle" });
  const asked = w.calls.filter((c) => c.cap === "terminal.list").length;
  w.ticks[0]!();
  await settle();
  assert.equal(w.calls.filter((c) => c.cap === "terminal.list").length, asked, "nobody holds it: not asked");
  off();
});
