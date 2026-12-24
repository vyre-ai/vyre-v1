// The Computer tab in the workspace model (6 Nov design): a Terminal section (the agent's workspace) and a Browser section (the agent's profile in the Space browser). No "give it a computer"
// step: every agent and every person's Assistant has a workspace, and its browser profile opens when it first browses. This file is the logic and the two interfaces the lanes fill; the pane
// that draws them is WorkSections.tsx. Nothing here reads the replica or a capability, so the tests drive every rule directly.
//   WorkspaceData is filled by l-ws (the workspace and its tmux terminal), BrowserData by l-sbrowser (the Space browser profile, its live view and takeover). Until a lane binds its half in
//   ChatRightPaneData (`workspace`, `browser`), its section says so in one line, and a pane with neither keeps drawing the single-computer Computer tab as before.
import type { ReactElement } from "react";
import type { OpenRow } from "./open-words.ts";

// ---- Terminal: the agent's workspace

/** unavailable: nothing in this Space can run a workspace now (no Docker, no server): a plain line on what would, never an Attach that cannot work. */
export type WorkspaceState = "running" | "asleep" | "starting" | "waiting" | "error" | "unavailable";
/** Who a terminal session belongs to: the agent itself, a helper it started (by name), or a person who attached. */
export interface SessionOwner {
  kind: "agent" | "helper" | "person";
  name?: string;
}
export interface WorkspaceSession {
  name: string;
  /** the terminal's id, so a row can open it */ terminalId?: string;
  /** running a command, waiting at a prompt, or ended */ state?: "running" | "idle" | "exited";
  /** where it is, as the terminal says it: "~/portal" */ cwd?: string;
  /** the person at its keyboard now, by id */ heldBy?: string;
  /** the person whose own tab it is, by id */ ownerId?: string;
  /** the last command run in it (terminal.status), never the prompt */ lastCommand?: string;
  owner?: SessionOwner;
  /** left out when the host does not say */ windows?: number;
  /** people attached right now; left out when not known */ attached?: number;
  lastActiveAt?: number;
}
/** A background job the agent keeps running on its computer (terminal.job.list). */
export interface JobView {
  jobId: string;
  name: string;
  state: "starting" | "running" | "restarting" | "stopped" | "done" | "failed";
  restarts: number;
  exitCode?: number | null | undefined;
  lastLine?: string | undefined;
  /** It kept ending and was stopped for good. */
  loop?: boolean | undefined;
}

/** The two words of a job's row: the line under its name and the state at its right. */
export function jobWords(j: JobView): { note: string; word: string; dot: "run" | "wait" | "idle" | "dead" } {
  if (j.loop === true)
    return { note: "It kept crashing and was stopped. Its log is kept.", word: "Failed", dot: "dead" };
  const again = j.restarts > 0 ? ` Restarted ${j.restarts} ${j.restarts === 1 ? "time" : "times"}.` : "";
  switch (j.state) {
    case "running":
      return { note: `${j.lastLine ?? "Running"}${j.lastLine ? "" : "."}${again}`.trim(), word: "Running", dot: "run" };
    case "starting":
      return { note: "Starting.", word: "Starting", dot: "wait" };
    case "restarting":
      return { note: `Ended, starting again.${again}`, word: "Restarting", dot: "wait" };
    case "stopped":
      return { note: "Stopped. Its log is kept.", word: "Stopped", dot: "idle" };
    case "done":
      return { note: "Finished.", word: "Done", dot: "idle" };
    default:
      return {
        note: `Ended with an error${j.exitCode != null ? ` (code ${j.exitCode})` : ""}.`,
        word: "Failed",
        dot: "dead",
      };
  }
}

export interface WorkspaceView {
  state: WorkspaceState;
  /** Where it runs: "the Space server", or a compute server's name. */
  host?: string;
  /** Waiting: "Waiting for room on <host>. The workspace starts by itself when there is room." Error: the reason, in words. */
  line?: string;
  /** The tmux sessions the agent and attached people share. */
  sessions: readonly WorkspaceSession[];
  /** The folders it has beside its own: the projects it is on. */
  projects?: readonly string[];
  /** The background jobs it keeps running (a server, a watcher, a bot): left out when it has none or is asleep. */
  jobs?: readonly JobView[];
  /** The one list of what it has open, with when each closes (terminal.workspace_list): left out when the host does not say. */
  open?: readonly OpenRow[];
  /** May this person attach? A person for their own Assistant's workspace; an owner or admin for a team agent's. */
  canAttach: boolean;
  /** This person works in a place of their own on a shared agent's computer: the tab says it is theirs. */ ownPlace?: boolean;
  /** How many terminals of other people are open here: said as a count, never listed. */ others?: number;
  /** false when taking the keyboard is off (rc.28): the terminal sheet only watches; left out when the host does not say */ takeOver?: boolean;
  /** Why not, as one sentence, when canAttach is false. */
  cannotAttach?: string;
}
export interface WorkspaceData {
  /** Live read of the agent's workspace; calls `on` with each change and once at the start. Returns the unsubscribe. */
  watch(agentId: string, on: (v: WorkspaceView) => void): () => void;
  /** Start it when it sleeps. Resolves when it runs; rejects with a sentence. */
  wake(agentId: string): Promise<void>;
  /** Stop one of its background jobs. Rejects with a sentence. Left out where the host has no jobs. */
  stopJob?(agentId: string, jobId: string): Promise<void>;
  /** Attach the person's Terminal tab to its tmux sessions (the same sessions the agent uses). Wakes it first. Rejects with a sentence. */
  attach(agentId: string): Promise<void>;
  /** The agent's own terminal is open before anyone asks (13 Nov: nobody presses Attach). Never wakes the computer for a person who may not enter it; resolves with the terminal's id when it is there. */
  ensure?(agentId: string): Promise<string>;
  /** Open one terminal full screen. */
  open?(terminalId: string): void;
  /** Read the workspace again now, instead of at the next poll: something a person saw (a terminal drawing) says its state may have changed. */
  refresh?(agentId: string): void;
}

// ---- Browser: the agent's profile in the Space browser

export type BrowserState = "closed" | "starting" | "open" | "takeover" | "waiting" | "error";
export interface BrowserSite {
  site: string;
  signedInAs?: string;
  since: number;
}
export interface BrowserView {
  state: BrowserState;
  host?: string;
  tabs?: number;
  /** What it is doing now, while open. */
  caption?: string;
  /** Waiting: the room line. Error: the reason. */
  line?: string;
  /** Error: the Space's own sentence the line was made from ("The Space browser is not running on this host."). */
  said?: string;
  /** When it last worked, for "Last seen 2:32 PM" while it sleeps. */
  lastActiveAt?: number;
  /** Takeover: who has the controls, by name; `mine` when it is the person looking. */
  takenBy?: string;
  mine?: boolean;
  /** Open and paused by a person: the agent's next browser step waits for Resume. `pausedBy`: who, by name. */
  paused?: boolean;
  pausedBy?: string;
  /** Sends, posts or payments of the agent that wait for approval (the Gate): how many, the oldest in a line, its task, and whether this person may answer it. */
  held?: { count: number; what: string; taskId: string; mayAnswer: boolean };
  /** May this person see its live view and take over? Owner and admin for a team agent; the owner alone for a personal agent. */
  canTakeOver: boolean;
  cannotTakeOver?: string;
  /** The logins its profile keeps. */
  sites: readonly BrowserSite[];
}
/** One step the agent took in its browser, for the desk's step list. */
export interface DeskStep {
  idx: number;
  at: number;
  caption: string;
  tool: string;
  by: "agent" | "person";
  /** The picture kept after the step (a file); the desk shows it when you press the step. */
  frameFileId?: string;
}
export interface BrowserData {
  /** The browser runs on a computer of the person's own (a Personal Space): the words then name this computer, not the Space's server. */
  self?: boolean;
  /**
   * Where a computer that can run the browser is added, for THIS person: Settings > This device on a Personal Space, the Console's Computers page for a team Space's admin. Null: they may not add one, and
   * the state says to ask an admin instead of sending them to a page they cannot open. Absent: the same as null.
   */
  setup?(): Promise<{ label: string; open(): void } | null>;
  watch(agentId: string, on: (v: BrowserView) => void): () => void;
  /** Open its profile (it also opens by itself when the agent browses). */
  open(agentId: string): Promise<void>;
  takeOver(agentId: string): Promise<void>;
  giveBack(agentId: string): Promise<void>;
  /** Hold the agent's next browser step until Resume (nothing is spent while it waits). */
  pause?(agentId: string): Promise<void>;
  /** `stopped`: the agent was stopped while paused, so the step that waits does not run at all. */
  resume?(agentId: string, o?: { stopped?: boolean }): Promise<void>;
  signOut(agentId: string, site: string): Promise<void>;
  /** Where the agent last acted on its page, for the desk's cursor; null when it has not, or the browser sleeps or is held. A look that starts nothing. */
  pointer?(agentId: string): Promise<import("./desk-pointer.ts").PointerView | null>;
  /** What the agent did in its browser, newest last: one line each, for the desk's steps. */
  steps?(agentId: string): Promise<DeskStep[]>;
  /** The address of a step's picture (a Space blob, drawn with BlobImage), or null when it has none to show. */
  frame?(fileId: string): Promise<string | null>;
  /** The live view, drawn by the Space browser (Chrome's screencast and input). Absent: a picture of a browser window stands in. */
  renderLive?(agentId: string, o: { state: BrowserState; control: boolean }): ReactElement;
}

/** "Dex", "helper: Tess", "Maya": the owner of a session in words, the agent's own name when it is the agent. */
export function ownerLabel(o: SessionOwner | undefined, agentName: string): string {
  if (!o || o.kind === "agent") return agentName;
  if (o.kind === "helper") return `helper: ${o.name ?? "a helper"}`;
  return o.name ?? "a person";
}
/** The agent's own sessions first, then helpers, then people; each group keeps its order. */
export function orderSessions(list: readonly WorkspaceSession[]): WorkspaceSession[] {
  const rank = (s: WorkspaceSession): number =>
    !s.owner || s.owner.kind === "agent" ? 0 : s.owner.kind === "helper" ? 1 : 2;
  return list
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map((x) => x.s);
}
/** When both sections wait for the same reason the line is said once, above them. Null otherwise. */
export function sharedWait(
  w: { state: string; line?: string } | undefined,
  b: { state: string; line?: string } | undefined,
): string | null {
  if (!w || !b || w.state !== "waiting" || b.state !== "waiting") return null;
  const a = workspaceWordsLine(w.line),
    c = workspaceWordsLine(b.line);
  return a === c ? a : null;
}
const DEFAULT_WAIT = "Waiting for room on the Space server. Add a compute server in Console > Computers to run more.";
const workspaceWordsLine = (l: string | undefined): string => l ?? DEFAULT_WAIT;

/** The row's menu: Remove is an owner's or admin's and lives in Console > Computers, so only they, and only where the pane can open the Console, are offered it. */
export function olderDesktopMenu(a: {
  canRemove: boolean;
  open?: (() => void) | undefined;
}): Array<{ label: string; danger: true; onSelect: () => void }> {
  return a.canRemove && a.open ? [{ label: "Remove in Console > Computers", danger: true, onSelect: a.open }] : [];
}

// ---- the Computer tab as drawn (AGENT-COMPUTER-2026-11-13.md part A): a dot and a word, never a pill or a paragraph

export type Dot = "run" | "wait" | "idle" | "zz" | "dead";
/** The Terminals head: one dot and one state word. */
export function terminalsHead(v: WorkspaceView): { word: string; dot: Dot } {
  switch (v.state) {
    case "running":
      return v.line !== undefined || v.sessions.some((s) => s.state === "running")
        ? { word: "Running", dot: "run" }
        : { word: "Ready", dot: "idle" };
    case "asleep":
      return { word: "Asleep", dot: "zz" };
    case "starting":
      return { word: "Starting", dot: "wait" };
    case "waiting":
      return { word: "Waiting", dot: "wait" };
    case "error":
    case "unavailable":
      return { word: "Not running", dot: "dead" };
  }
}
/** One terminal row: its dot and the state word at the right ("running", "idle", "Ended", "Asleep"). */
export function sessionWords(
  s: WorkspaceSession,
  computerAsleep: boolean,
  keyboard?: { me?: string | undefined; nameOf?: ((id: string) => string) | undefined },
): { word: string; dot: Dot } {
  if (s.state === "exited") return { word: "Ended", dot: "dead" };
  if (s.heldBy !== undefined && !computerAsleep)
    return {
      word:
        s.heldBy === keyboard?.me
          ? "You have the keyboard"
          : `${keyboard?.nameOf?.(s.heldBy) ?? "Someone"} has the keyboard`,
      dot: "wait",
    };
  if (computerAsleep) return { word: "Asleep", dot: "zz" };
  return s.state === "running" ? { word: "Running", dot: "run" } : { word: "Idle", dot: "idle" };
}
export interface SessionGroup {
  key: string;
  /** the owner's name: the agent's own, a helper's, a person's */ name: string;
  kind: "agent" | "helper" | "person";
  /** the quiet word after the name */ tag?: string;
  rows: WorkspaceSession[];
}
/** The terminals grouped by whose they are: the agent, then each helper, then each person. */
export function groupSessions(
  list: readonly WorkspaceSession[],
  agentName: string,
  who: { me?: string | undefined; nameOf?: ((id: string) => string) | undefined; ownPlace?: boolean | undefined } = {},
): SessionGroup[] {
  // a person in their own place on a shared agent sees one group, theirs: what the agent opened for them is theirs too, and nothing sits under the agent's name
  if (who.ownPlace === true)
    return list.length === 0
      ? []
      : [{ key: "person:yours", name: "Your terminals", kind: "person", rows: orderSessions(list) }];
  const out: SessionGroup[] = [];
  for (const s of orderSessions(list)) {
    const o = s.owner;
    const kind = !o || o.kind === "agent" ? "agent" : o.kind;
    // a person's terminals are named for the person: "Your terminals" to themselves, "Sara, terminals" to everyone else, never a generic
    const mine = s.ownerId !== undefined && s.ownerId === who.me;
    const person = mine
      ? (who.nameOf?.(s.ownerId as string) ?? "You")
      : s.ownerId !== undefined
        ? (who.nameOf?.(s.ownerId) ?? o?.name ?? "Someone")
        : (o?.name ?? "Someone");
    const yours = mine && person === "You";
    const name =
      kind === "agent" ? agentName : kind === "person" ? (yours ? "Your terminals" : person) : (o?.name ?? "A helper");
    const key = `${kind}:${name}`;
    let g = out.find((x) => x.key === key);
    if (!g) {
      g = {
        key,
        name,
        kind,
        ...(kind === "helper"
          ? { tag: "helper" }
          : kind === "person"
            ? yours
              ? {}
              : mine
                ? { tag: "your terminals" }
                : { tag: "terminals" }
            : {}),
        rows: [],
      };
      out.push(g);
    }
    g.rows.push(s);
  }
  return out;
}
/** The browser head word and dot. */
export function browserHead(v: BrowserView): { word: string; dot: Dot } {
  switch (v.state) {
    case "open":
    case "takeover":
      return { word: "Live", dot: "run" };
    case "starting":
      return { word: "Starting", dot: "wait" };
    case "waiting":
      return { word: "Waiting", dot: "wait" };
    case "error":
      return { word: "Stopped", dot: "dead" };
    case "closed":
      return { word: "Asleep", dot: "zz" };
  }
}

/** A start that has taken this long is not "almost ready": the bar says it did not start, with a way on (the owner's 30 Nov complaint: "Almost ready" for hours). */
export const START_GIVE_UP_MS = 20_000;

/**
 * Why a start failed, in plain words with the way on, from the Space's own sentence ("The Space browser is not running on this host.", "The Space browser could not look at its container. It will be
 * tried again on the next call."). `self` is a computer of the person's own (a Personal Space): the words then say which computer the browser would run on.
 */
export function startReason(said: string, self = false): { title: string; note: string; stops: boolean } {
  const s = said.trim();
  if (/not running on this host|nowhere to run|no browser to run/i.test(s))
    return self
      ? {
          title: "This computer can't run a browser",
          note: "Docker isn't running here. Start Docker, or add a server in Settings > This device.",
          stops: false,
        }
      : {
          title: "This Space has nowhere to run a browser yet",
          note: "A computer that can run one has to be added.",
          stops: false,
        };
  if (/container|engine|docker|socket|network/i.test(s) && /could not|did not|unreachable|refused/i.test(s))
    return {
      title: "The browser stopped",
      note: self
        ? "Docker may not be running on this computer. Start it, then try again."
        : "The server's Docker did not start it. Try again; if it keeps failing, ask an admin to look at the server.",
      stops: true,
    };
  if (/image/i.test(s))
    return {
      title: "The browser is not installed",
      note: "Its image is missing on the server. Update the server.",
      stops: false,
    };
  return { title: "The browser could not start", note: s.slice(0, 140) || "Try again.", stops: false };
}

/** A start the Space refused for access (permission.no_grant and its kin): not a failure to start, and no try will change it. */
export const isDenied = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("permission.");
};

/** The stage words of a start, by how long it has taken against its budget. */
export function startStage(elapsedMs: number, budgetMs = 9000): string {
  return elapsedMs < budgetMs * 0.4
    ? "Making the computer"
    : elapsedMs < budgetMs * 0.8
      ? "Opening the browser"
      : "Almost ready";
}

// ---- the full-screen terminal's one bar: every state its words, each with its one action (AGENT-COMPUTER-2026-11-13.md part B and F)

export interface BarIn {
  agentName: string;
  /** the terminal is shown at all (a row for it exists) */ known: boolean;
  state?: "running" | "idle" | "exited";
  asleep: boolean;
  /** the screen has been drawn once since the sheet opened */ ready: boolean;
  online: boolean;
  mine: boolean;
  /** someone else's name, when someone else holds it */ otherHolds?: string;
  asking: boolean;
  hidden: boolean;
  /** you held it and it went back to the agent by itself (15 quiet minutes) */ lost?: boolean;
  /** taking the keyboard is off in this release: the sheet only watches, no bar and no Take over */ watchOnly?: boolean;
  said?: string | null;
  /** seconds the start has taken, for its stage words */ startedMs?: number;
}
export type BarAction = "take" | "ask" | "confirm" | "give" | "newtab" | null;
export interface TermBar {
  title: string;
  note?: string;
  action: BarAction;
  tone: "quiet" | "wait" | "bad" | "mine";
}
export function terminalBar(i: BarIn): TermBar {
  if (i.said) return { title: i.said, action: null, tone: "bad" };
  if (!i.online) return { title: "Reconnecting", note: "The last lines stay.", action: null, tone: "wait" };
  if (!i.known) return { title: "", action: null, tone: "quiet" };
  if (i.state === "exited") return { title: "This terminal ended", action: "newtab", tone: "bad" };
  // a sleeping computer wakes when its terminal is opened: its stored lines are there and the bar says it is starting
  if (i.asleep && !i.ready)
    return { title: "Starting", note: startStage(i.startedMs ?? 0, 9000), action: null, tone: "wait" };
  if (i.watchOnly) return { title: "", action: null, tone: "quiet" };
  // nothing can be typed into a screen that has not drawn yet: a host that takes whole lines swaps the first screen for another, and keys typed into it were lost
  if (!i.ready) return { title: "Opening the terminal", action: null, tone: "wait" };
  if (i.asking && i.otherHolds)
    return {
      title: `Take the keyboard from ${i.otherHolds}?`,
      note: `${i.otherHolds} is told.`,
      action: "confirm",
      tone: "wait",
    };
  if (i.mine && i.hidden)
    return {
      title: "The agent cannot see what you type here",
      note: `${i.agentName} is told only that it finished.`,
      action: "give",
      tone: "mine",
    };
  if (i.mine)
    return {
      title: "You have the keyboard",
      note: `${i.agentName} cannot type here meanwhile. Anyone watching sees what you type.`,
      action: "give",
      tone: "mine",
    };
  if (i.otherHolds) return { title: `${i.otherHolds} has the keyboard`, action: "ask", tone: "wait" };
  if (i.lost)
    return { title: `The keyboard went back to ${i.agentName} after 15 quiet minutes.`, action: "take", tone: "wait" };
  return {
    title: i.state === "running" ? `${i.agentName} is typing` : "Nobody is typing",
    note: "Press Take over, or Return, to type.",
    action: "take",
    tone: "quiet",
  };
}

/** A terminal's name as shown: the agent's own is "main" (it is stored as "agent", the name its commands find it by). */
export const sessionTitle = (s: Pick<WorkspaceSession, "name" | "owner">): string =>
  s.owner?.kind === "agent" && s.name === "agent" ? "main" : s.name;

/** The one line that says whose side of a shared agent's computer the Terminals section shows; null when it is all one person's (the agent's own, as its owner sees it). */
export function whoseSide(agentName: string, ownPlace: boolean, others: number): string | null {
  const count =
    others === 1 ? "1 terminal of another person is open here." : `${others} terminals of other people are open here.`;
  if (ownPlace)
    return others > 0
      ? `Your own space on ${agentName}'s computer. ${count}`
      : `Your own space on ${agentName}'s computer.`;
  return others > 0 ? count : null;
}

/** A folder as a person reads it: their own home is `~`, never `/people/u<number>` (an internal path and a user number) and never the agent's `/home/agent` for a person who is not its owner. */
export function folderWords(cwd: string | undefined, ownPlace: boolean): string | undefined {
  if (cwd === undefined || cwd === "") return undefined;
  const mine = /^\/people\/u\d+(\/.*)?$/.exec(cwd);
  if (mine) return `~${mine[1] ?? ""}`;
  if (ownPlace && /^\/home\/agent(\/|$)/.test(cwd)) return `~${cwd.slice("/home/agent".length)}`;
  return cwd;
}
