// Which computer a terminal_run command goes to when the call names no terminal (handlers/sessions.ts).
import { boundPlace, isTeam, raise, workspacesFor } from "../projections.ts";
import type { HostKind, TermCtx, TurnPlace } from "../projections.ts";

export interface RunTarget {
  host: HostKind;
  deviceId?: string;
}

const NO_COMPUTER =
  "There is no computer for this chat to run commands on here. Use your own shell in your work folder, or ask the person to run it with terminal_request.";

const OWN_COMPUTER =
  "This chat runs on the person's own computer, where Vyre has no terminal open yet. Use your own shell in your work folder there, or ask the person to run it with terminal_request.";

async function placeFor(ctx: TermCtx, person: string, agentId: string | undefined): Promise<TurnPlace | null> {
  const place = boundPlace();
  if (!place || agentId === undefined) return null;
  try {
    return await place({
      space: ctx.space,
      ...(ctx.thread === undefined ? {} : { threadId: ctx.thread }),
      agentId,
      person,
    });
  } catch (e) {
    ctx.log.warn("terminal: could not read where the turn runs", {
      reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
    });
    return null;
  }
}

/** Which linked computer a command is for. Names are the person's own; a wrong or missing one is answered with the names there are. */
function linkedTarget(ctx: TermCtx, p: TurnPlace, named: string | undefined): RunTarget {
  const all = p.computers ?? [];
  const list = all.map((c) => `"${c.name}"`).join(", ");
  if (all.length === 0)
    raise(
      ctx,
      "provider.unavailable",
      "None of the person's computers is connected to this workspace now: it is off, asleep or Vyre is closed on it. Say that, and do it when it is back.",
      { reason: "computer_off" },
    );
  const wanted = named?.trim().toLowerCase();
  const hit =
    wanted === undefined
      ? (all.find((c) => c.deviceId === p.deviceId) ?? (all.length === 1 ? all[0] : undefined))
      : all.find((c) => c.name.toLowerCase() === wanted);
  if (!hit)
    raise(
      ctx,
      "validation.bad_input",
      wanted === undefined
        ? `The person has several computers connected: ${list}. Pick one with computer, or ask them which.`
        : `No connected computer is called "${named}". Connected now: ${list}.`,
      { reason: "which_computer" },
    );
  return { host: "device", deviceId: hit.deviceId };
}

/**
 * Where a command goes when the call names no terminal. An agent's commands go to its workspace, on the Space, whichever computer its turn runs on (owner, 6 Nov: every agent has a terminal, and a
 * person's attached Terminal tab sees the same tmux sessions). A host with no workspaces keeps the older rule (owner, 31 Oct): where the turn runs. In a Personal Space that is the person's computer the chat runs on, or the agent's own computer when the
 * turn runs there. A Team Space keeps the agent's computer first. The model is never asked for a device id, and a Space with no agent computer never falls back to one.
 */
export async function targetForRun(
  ctx: TermCtx,
  a: { host?: "agent_computer" | "device"; computer?: string },
  person: string,
  agentId: string | undefined,
): Promise<RunTarget> {
  if (a.computer !== undefined && a.host === "agent_computer") raise(ctx, "validation.bad_input", "Name one place: your own workspace, or a computer of the person's.");
  if (a.host === "agent_computer") return { host: "agent_computer" };
  const theirs = a.host === "device" || a.computer !== undefined;
  if (!theirs && agentId !== undefined && (await workspacesFor(agentId))) return { host: "agent_computer" };
  const p = await placeFor(ctx, person, agentId);
  // a chat that runs on the person's own computer has a computer to run commands on: the agent's own shell there. Vyre has no terminal open on it, and the answer says that, not that there is no computer
  const device = (): RunTarget =>
    p?.deviceId === undefined
      ? raise(ctx, "provider.unavailable", OWN_COMPUTER, { reason: "own_computer" })
      : { host: "device", deviceId: p.deviceId };
  // the person's computers linked to this Space: the one named, or the one the chat runs on, or the only one
  if (theirs && p?.computers) return linkedTarget(ctx, p, a.computer);
  // a person's own command, or an agent that said the person's computer: the computer the chat runs on
  if (theirs || agentId === undefined)
    return p?.deviceId === undefined ? { host: "device" } : { host: "device", deviceId: p.deviceId };
  if (p === null) {
    if (isTeam(ctx.space)) return { host: "agent_computer" }; // nothing says where the turn runs: a Team Space keeps its agent computer
    return raise(ctx, "provider.unavailable", NO_COMPUTER, { reason: "no_computer" });
  }
  if (p.team) {
    if (p.agentComputer) return { host: "agent_computer" };
    if (p.runsOn === "device") return device();
    return raise(
      ctx,
      "provider.unavailable",
      "You have no computer of your own in this Space. Use your own shell in your work folder, or ask the person to run it with terminal_request.",
      { reason: "no_computer" },
    );
  }
  if (p.agentComputer && (p.runsOn === "agent_computer" || p.runsOn === "server" || p.runsOn === "space"))
    return { host: "agent_computer" };
  if (p.runsOn === "server")
    return raise(
      ctx,
      "provider.unavailable",
      "This chat runs on one of the person's servers, where Vyre terminals are not open yet. Your own shell runs there: use it in your work folder.",
      { reason: "server" },
    );
  return device();
}

/** The same choice, for the line a person says "yes" under: asked of the run's own code, so the two can not differ. Undefined where the run would refuse, and then no yes is offered. */
export async function whereItRuns(
  at: { space: string; thread: string },
  a: { host?: "agent_computer" | "device"; computer?: string },
  person: string,
  agentId: string,
): Promise<HostKind | undefined> {
  const ctx = { space: at.space, thread: at.thread, trace: "", log: { info() {}, warn() {}, error() {}, debug() {} } } as unknown as TermCtx;
  try {
    return (await targetForRun(ctx, a, person, agentId)).host;
  } catch {
    return undefined;
  }
}
