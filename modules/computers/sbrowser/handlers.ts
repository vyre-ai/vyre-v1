// What a person does with an agent's browser in the Space browser: see which ones they may watch, open the live view, take over and give back. Never an agent: an agent drives its own profile through the
// chrome_* tools. Who may watch and take over a profile is policy.ts. The profile is named by the agent.
import { ToolError } from "../handlers/tools/common.ts";
import { pageOf } from "../handlers/record.ts";
import { waitingNote } from "../capacity.ts";
import { actorOf, ensure, mintTicket, raise, redeemTicket, rowsOf, stepOf, stepOut } from "../projections.ts";
import type { CompCtx } from "../projections.ts";
import { hasOwnPlace } from "../../../lib/asker-place.ts";
import { agentInfo } from "./agentinfo.ts";
import { agentOfAskerProfile, askerProfileId, mayTakeOver, profileAccess, profileIdOf } from "./policy.ts";
import type { ProfileAccess, ProfileAgent } from "./policy.ts";
import { spaceBrowser } from "./port.ts";
import type { ProfileRow, SpaceBrowser } from "./port.ts";
import { endOtherViews, takeOverCount } from "../live-views.ts";
import { currentHold, dropHold, heldBy, setHold, touchHold } from "./hold.ts";
import { needRoom, roomWaitLine, waitingForRoom, waitingProfiles } from "./room.ts";
import { profileOfTurn } from "./asker.ts";
import { signInSites } from "./sites.ts";
import { fitPngOffLoop } from "../png-fit.ts";
import { warmAnswer, warmBrowser } from "./warm.ts";
import { signinQuestion } from "../../../lib/signin-card.ts";
import { dropPause, pausedBy, setPause } from "./pause.ts";

const TICKET_MS = 5 * 60_000;

function browserOrRaise(ctx: CompCtx): SpaceBrowser {
  const sb = spaceBrowser();
  if (!sb) raise(ctx, "provider.unavailable", "The Space browser is not running on this host.");
  return sb;
}

function personOf(ctx: CompCtx): string {
  if (ctx.principal.kind === "agent")
    raise(
      ctx,
      "permission.no_grant",
      "An agent drives its own browser with its tools; watching and taking over are for people.",
    );
  return actorOf(ctx);
}

/** The agent behind a profile, as policy.ts needs it; null when the caller cannot see it (gone, or private to someone else): the same answer for both. */
async function agentOf(ctx: CompCtx, agentId: string): Promise<ProfileAgent | null> {
  try {
    const r = (await ctx.call("agents.share_class", { agentId })) as {
      class?: ProfileAgent["class"];
      ownerId?: string;
      people?: string[];
    };
    if (typeof r.ownerId !== "string" || !r.class) return null;
    return { agentId, ownerId: r.ownerId, class: r.class, people: r.people ?? [] };
  } catch {
    return null;
  }
}

/** The caller's right to this agent's browser, or a refusal in plain words. */
export async function mayWatch(
  ctx: CompCtx,
  agentId: string,
  takeOver = false,
): Promise<{ person: string; access: Exclude<ProfileAccess, "none">; agent: ProfileAgent }> {
  const person = personOf(ctx);
  if (!profileIdOf(agentId)) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  const agent = await agentOf(ctx, agentId);
  if (!agent) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  const access = profileAccess(agent, person);
  if (access === "none")
    raise(
      ctx,
      "permission.no_grant",
      agent.class === "private"
        ? "That agent's browser is its person's alone."
        : "You cannot watch this agent's browser.",
    );
  if (takeOver && !mayTakeOver(access))
    raise(ctx, "permission.no_grant", "This agent is shared with you to watch. Only its owner takes over.");
  return { person, access, agent };
}

/**
 * A person who uses a shared agent without owning it has a browser profile of their own (asker.ts): the live view, the controls, the steps and the sign-ins they are shown are that profile's, never the
 * owner's (lead, 14 Nov). `agentId` stays the name the app knows; the profile id is what the browser service and the tables are asked about. Undefined for the agent's owner, who is on the agent's own.
 * A browser service that does not answer (it is starting) is not a "no": the person is told to try again, never that they lack access, and nobody is put on the owner's browser. `silent: "own"` is for
 * looks that may not fail on that: they get the person's own profile, so only what is theirs.
 */
export async function ownProfile(
  ctx: CompCtx,
  agentId: string,
  silent: "refuse" | "own" = "refuse",
): Promise<{ person: string; profileId: string } | undefined> {
  if (ctx.principal.kind !== "person") return undefined;
  const person = personOf(ctx);
  if (!profileIdOf(agentId)) return undefined;
  const who = await agentInfo(ctx, agentId);
  if (!hasOwnPlace(who, agentId, person)) return undefined;
  // who the agent is, is remembered for everyone; whether this person may still see it is asked every time, and mayWatch gives the refusal
  if (!(await agentOf(ctx, agentId))) return undefined;
  const profileId = askerProfileId(agentId, person);
  if (!profileId) return undefined;
  // their own profile is theirs from the first call of their turn; before it exists the existing rule of who may watch the agent's browser (owner, shared people) still answers
  const used = await spaceBrowser()
    ?.profileUsed(profileId)
    .catch(() => null);
  if (used === null) {
    if (silent === "refuse") raise(ctx, "provider.unavailable", "This browser did not answer. Try again in a moment.");
    return { person, profileId };
  }
  return used ? { person, profileId } : undefined;
}
/** The row of a profile as the app knows the agent: under the agent's id. */
const asAgent = <T extends { agentId: string }>(row: T, agentId: string): T => ({ ...row, agentId });

const CODES = {
  timeout: "timeout.deadline",
  paused: "provider.unavailable",
  not_found: "validation.not_found",
  bad_input: "validation.precondition_failed",
  held: "validation.precondition_failed",
  unavailable: "provider.unavailable",
} as const;
function refuse(ctx: CompCtx, e: unknown): never {
  if (e instanceof ToolError) raise(ctx, CODES[e.code], e.message.slice(0, 300), { browserd: e.code });
  raise(ctx, "provider.unavailable", "The Space browser did not answer.", {
    reason: e instanceof Error ? e.message.slice(0, 200) : "unknown",
  });
}

const rowOut = (r: ProfileRow, access: Exclude<ProfileAccess, "none">, line?: string | null) => ({
  agentId: r.profileId,
  running: r.running,
  state: line ? ("waiting" as const) : r.running ? ("running" as const) : ("asleep" as const),
  ...(line ? { line } : {}),
  tabs: r.tabs,
  busy: r.busy,
  viewers: r.viewers,
  ...(r.lastActiveAt ? { lastActiveAt: r.lastActiveAt } : {}),
  ...(r.takeoverBy ? { takeoverBy: r.takeoverBy } : {}),
  paired: r.bridge?.optin === true && r.bridge.connected > 0,
  access,
});

async function rowOf(ctx: CompCtx, sb: SpaceBrowser, agentId: string, access: Exclude<ProfileAccess, "none">) {
  const row = (await sb.profiles().catch((e: unknown) => refuse(ctx, e))).profiles.find((x) => x.profileId === agentId);
  // who has the controls is the module's word (sbrowser/hold.ts): it outlives a restart of the browser service
  const by = heldBy(ctx, agentId) ?? undefined;
  const base = row ?? {
    profileId: agentId,
    running: false,
    tabs: 0,
    busy: false,
    takeover: false,
    viewers: 0,
    lastActiveAt: 0,
    held: 0,
    paused: false,
  };
  const { takeoverBy: _was, ...rest } = base;
  return withPause(
    ctx,
    agentId,
    rowOut({ ...rest, takeover: by !== undefined, ...(by ? { takeoverBy: by } : {}) }, access),
  );
}

/** Who paused the browser, as the module's table says (sbrowser/pause.ts): on the row, so the desk shows Resume. */
const withPause = <T extends object>(ctx: CompCtx, pid: string, row: T): T & { pausedBy?: string } => {
  const by = pausedBy(ctx, pid);
  return by ? { ...row, pausedBy: by } : row;
};

interface HeldView {
  count: number;
  first?: { holdId: string; taskId: string; what: string; mayAnswer: boolean };
}
/**
 * The sends, posts and payments of each agent that wait for approval (the Gate holds on computers.chrome.send), for the desk's bar: how many, and the oldest in one line with whether this caller may answer it
 * (the Approve task offers them Allow). Read through the Gate and the tasks the caller already may read; a read that fails says nothing is waiting, never a guess. One Gate read for all agents, one task read for each agent that has one waiting.
 */
async function heldSends(ctx: CompCtx): Promise<Map<string, HeldView>> {
  const out = new Map<string, HeldView>();
  let holds: Array<{
    id: string;
    capName: string;
    taskId: string;
    principal: { id: string };
    askedBy?: { id: string };
    createdAt: number;
  }> = [];
  try {
    holds = ((await ctx.call("gate.holds.list", { states: ["held"] })) as { holds?: typeof holds }).holds ?? [];
  } catch {
    return out;
  }
  // a send a shared agent holds for another person is theirs: its count is not shown to someone else (the person it was asked for sees it on their own row)
  const me = ctx.principal.kind === "person" ? ctx.principal.id : "";
  const mine = holds
    .filter((h) => h.capName === "computers.chrome.send")
    .filter((h) => h.askedBy === undefined || h.askedBy.id === me)
    .sort((a, b) => a.createdAt - b.createdAt);
  // the count is every hold; the one-line is the oldest hold this caller may answer, found among the first few (a task that cannot be read, or that offers the caller no Allow, is passed over, never shown)
  const byAgent = new Map<string, typeof mine>();
  for (const h of mine) byAgent.set(h.principal.id, [...(byAgent.get(h.principal.id) ?? []), h]);
  for (const [agent, list] of byAgent) {
    // a send can carry a client's words: the one-line of it goes only to a caller the Approve task lets answer it; anyone else who may watch gets the count and nothing of what it says
    let first: HeldView["first"];
    for (const h of list.slice(0, 5)) {
      try {
        const t = (
          (await ctx.call("tasks.get", { taskId: h.taskId })) as {
            task?: { title?: string; actions?: Array<{ key: string }> };
          }
        ).task;
        if (t?.actions?.some((a) => a.key === "approve") === true) {
          first = {
            holdId: h.id,
            taskId: h.taskId,
            what: (t.title ?? "A send waits for approval").replace(/\s+/g, " ").trim().slice(0, 120),
            mayAnswer: true,
          };
          break;
        }
      } catch {
        /* passed over: nothing about it is shown */
      }
    }
    out.set(agent, { count: list.length, ...(first ? { first } : {}) });
  }
  return out;
}

export async function profiles(ctx: CompCtx, _input: Record<string, never>) {
  const sb = browserOrRaise(ctx);
  const person = personOf(ctx);
  const all = await sb.profiles().catch((e: unknown) => refuse(ctx, e));
  const out = [];
  for (const row of all.profiles) {
    // the profile this person's own turns use on a shared agent they do not own (asker.ts), listed under the agent's id; nobody sees another person's
    const dash = row.profileId.indexOf("-");
    if (dash > 0 && ctx.principal.kind === "person") {
      const agentId = row.profileId.slice(0, dash);
      if (askerProfileId(agentId, person) === row.profileId) {
        const held = heldBy(ctx, row.profileId) ?? undefined;
        const { takeoverBy: _t, ...base } = row;
        out.push(
          asAgent(
            withPause(
              ctx,
              row.profileId,
              rowOut({ ...base, takeover: held !== undefined, ...(held ? { takeoverBy: held } : {}) }, "owner"),
            ),
            agentId,
          ),
        );
        continue;
      }
    }
    const agent = await agentOf(ctx, row.profileId);
    if (!agent) continue;
    const access = profileAccess(agent, person);
    const by = heldBy(ctx, row.profileId) ?? undefined;
    const { takeoverBy: _was, ...rest } = row;
    if (access !== "none")
      out.push(
        withPause(
          ctx,
          row.profileId,
          rowOut(
            { ...rest, takeover: by !== undefined, ...(by ? { takeoverBy: by } : {}) },
            access,
            waitingNote(ctx.db, row.profileId) ?? roomWaitLine(row.profileId),
          ),
        ),
      );
  }
  // a browser waiting for room has not reached the service yet: it is listed with the line
  const waiting = new Set([
    ...rowsOf(ctx.db, "SELECT claim_key FROM computers_claim WHERE kind = 'browser' AND state = 'waiting'").map((r) =>
      String(r["claim_key"]),
    ),
    ...waitingProfiles().filter((id) => roomWaitLine(id) !== null),
  ]);
  for (const id of waiting) {
    if (out.some((x) => x.agentId === id)) continue;
    const agent = await agentOf(ctx, id);
    const access = agent ? profileAccess(agent, person) : "none";
    if (access !== "none")
      out.push(
        rowOut(
          {
            profileId: id,
            running: false,
            tabs: 0,
            busy: false,
            takeover: false,
            viewers: 0,
            lastActiveAt: 0,
            held: 0,
            paused: false,
          },
          access,
          waitingNote(ctx.db, id) ?? roomWaitLine(id),
        ),
      );
  }
  // what each agent's browser has waiting for approval, on its row (the desk's bar asks the caller to Allow or Deny it)
  const heldMap = await heldSends(ctx);
  for (let i = 0; i < out.length; i++) {
    const h = heldMap.get(out[i]!.agentId);
    if (h) out[i] = { ...out[i]!, held: h };
  }
  // the browser slots of this server, for one quiet line in Console > Computers: how many run now (every Space's on this server), how many it holds at once, how many calls wait for one
  const slots = {
    running: all.profiles.filter((p) => p.running).length,
    limit: all.maxRunning,
    waiting: waitingForRoom(),
  };
  return { profiles: out, maxRunning: all.maxRunning, slots };
}

export async function stream(ctx: CompCtx, input: { agentId: string }) {
  ensure(ctx.db);
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const { person, access } = mine
    ? { person: mine.person, access: "owner" as const }
    : await mayWatch(ctx, input.agentId);
  const pid = mine?.profileId ?? input.agentId;
  // while a person has taken over the browser, only they see it (their page may be a login): everyone else is told who is using it
  let lookedUp = true;
  const holder = (await currentHold(ctx, sb, pid).catch(() => ((lookedUp = false), null)))?.personId;
  if (!lookedUp)
    raise(ctx, "validation.precondition_failed", "The browser cannot be shown now.", { reason: "browser_held" });
  if (holder !== undefined && holder !== person)
    raise(ctx, "validation.precondition_failed", "Someone is using the browser.", {
      reason: "browser_held",
      by: holder,
    });
  // the browser service wakes for a viewer; the address it gives stays in the Space, and the viewer gets the Space's own relay path with a ticket for this person (host/src/routes/browser-stream.ts)
  // the view wakes the browser: it needs room on the host like any browser that starts
  await needRoom(ctx, sb, pid);
  let size: { width?: number; height?: number } = {};
  try {
    const r = await sb.stream({ profileId: pid, personId: person });
    if (r.width && r.height) size = { width: r.width, height: r.height };
  } catch (e) {
    refuse(ctx, e);
  }
  // the person at the controls opening the view is using the hold; a service that restarted is told about it again
  if (heldBy(ctx, pid) === person) {
    touchHold(ctx, pid, person);
    await currentHold(ctx, sb, pid);
  }
  // a person who holds the controls gets a ticket that carries their input; anyone else only frames
  const row = await rowOf(ctx, sb, pid, access);
  const t = await mintTicket(ctx.db, row.takeoverBy === person ? "takeover" : "stream", pid, person, ctx.now());
  return {
    transport: "mjpeg" as const,
    url: `/browsers/${pid}/stream?ticket=${t.ticket}`,
    ws: `/browsers/${pid}/ws?ticket=${t.ticket}`,
    expiresAt: t.expiresAt,
    ...(size.width ? size : {}),
  };
}

/** The answer in place of a look that a take-over cut across: held, and by whom while they still have the controls. */
function heldNow(ctx: CompCtx, pid: string): { state: "held"; by?: string } {
  const by = heldBy(ctx, pid);
  return { state: "held", ...(by === null ? {} : { by }) };
}

/**
 * One still picture of an agent's browser for the Computer tab (lead, 14 Nov): read only and it never wakes the browser. A browser that is not running answers `asleep` with no picture; a person who may not
 * watch gets the same refusal as the live view (a browser hidden from them reads as missing). Never an agent: an agent sees its own page through its tools, and cannot ask this for what a hold hides.
 * The picture is fitted to a small size (256 KB at most) and refreshed by the page at most twice a second.
 */
export async function preview(ctx: CompCtx, input: { agentId: string }) {
  ensure(ctx.db);
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const person = mine ? mine.person : (await mayWatch(ctx, input.agentId)).person;
  const pid = mine?.profileId ?? input.agentId;
  const at = ctx.now();
  // while a person has taken over the browser, nobody else gets a picture of it (their page may be a login or a code): only they do (lead ruling, 14 Nov, until the sign-in hand-off exists)
  // a hold lookup that fails answers no picture (fails closed): a page a person is signing in on is never drawn for someone else because the look-up broke
  const before = takeOverCount(pid);
  let lookedUp = true;
  const holder = (await currentHold(ctx, sb, pid).catch(() => ((lookedUp = false), null)))?.personId;
  if (!lookedUp) return { state: "held" as const, at };
  if (holder !== undefined && holder !== person) return { state: "held" as const, at, by: holder };
  try {
    // a look that never starts the browser and does not count as use; a service without one is asked only after a check that it runs
    let shot: { bytes: Uint8Array; width: number; height: number } | { asleep: true };
    if (sb.preview) shot = await sb.preview(pid);
    else {
      const row = (await sb.profiles()).profiles.find((x) => x.profileId === pid);
      shot = row?.running ? await sb.screenshot(pid) : { asleep: true };
    }
    // somebody took the controls while the picture was being made
    if (takeOverCount(pid) !== before) return { ...heldNow(ctx, pid), at };
    if ("asleep" in shot) return { state: "asleep" as const, at };
    const png = Buffer.from(shot.bytes).toString("base64");
    const fit = await fitPngOffLoop(png, { width: shot.width, height: shot.height });
    if (!fit.ok) return { state: "live" as const, at };
    return { state: "live" as const, png: fit.shot.base64, width: fit.shot.width, height: fit.shot.height, at };
  } catch (e) {
    return refuse(ctx, e);
  }
}

/**
 * What the Space's relay asks when a viewer arrives (host/src/routes/browser-stream.ts): spend the ticket, get the browser service's own addresses, and say whether the person may send input. A host call, never
 * a capability: no session can reach it.
 */
export async function browserStreamOpen(
  ctx: CompCtx,
  input: { ticket: string; agentId: string },
): Promise<{ url: string; ws: string; personId: string; input: boolean } | null> {
  ensure(ctx.db);
  const sb = spaceBrowser();
  if (!sb) return null;
  const who = await redeemTicket(ctx.db, String(input.ticket), ctx.now());
  if (!who || who.computerId !== String(input.agentId) || (who.kind !== "stream" && who.kind !== "takeover"))
    return null;
  // a viewer whose ticket was minted before someone took the browser over is cut off at the door
  const taken = heldBy(ctx, who.computerId);
  if (taken !== null && taken !== who.personId) return null;
  let target: Awaited<ReturnType<SpaceBrowser["stream"]>>;
  try {
    target = await sb.stream({ profileId: who.computerId, personId: who.personId });
  } catch {
    return null;
  }
  if (!target.ws || !target.url) return null;
  let holds = heldBy(ctx, who.computerId) === who.personId;
  if (holds) {
    touchHold(ctx, who.computerId, who.personId);
    holds = (await currentHold(ctx, sb, who.computerId))?.personId === who.personId;
  }
  return { url: target.url, ws: target.ws, personId: who.personId, input: who.kind === "takeover" && holds };
}

/**
 * What the person who makes this call may do with this browser profile now: the same rule as opening the view (their own profile of an agent they can still see, or the agent's own by how it is shared). The relay
 * asks it as the person of the view. Never the host itself: its yes would say nothing about the viewer. No answer is a no.
 */
async function rightNow(ctx: CompCtx, profileId: string): Promise<"watch" | "control" | "none"> {
  if (ctx.principal.kind !== "person") return "none";
  const person = ctx.principal.id;
  const own = agentOfAskerProfile(profileId, person);
  if (own !== null) return (await agentOf(ctx, own)) ? "control" : "none";
  const agent = await agentOf(ctx, profileId);
  const access = agent ? profileAccess(agent, person) : "none";
  return access === "none" ? "none" : mayTakeOver(access) ? "control" : "watch";
}

/**
 * May the person who makes this call still watch this browser? Asked when a ticket is spent and every few seconds while the view is open. While somebody else has the controls it is a no, as for a new view: the
 * page may be their sign-in.
 */
export async function browserStreamSees(ctx: CompCtx, input: { agentId: string }): Promise<boolean> {
  ensure(ctx.db);
  const pid = String(input.agentId);
  if ((await rightNow(ctx, pid)) === "none") return false;
  const holder = heldBy(ctx, pid);
  return holder === null || holder === ctx.principal.id;
}

/** Does the person who makes this call still hold the controls of this agent's browser, and may they still have them? */
export async function browserStreamInput(ctx: CompCtx, input: { agentId: string }): Promise<boolean> {
  ensure(ctx.db);
  if (!spaceBrowser()) return false;
  const pid = String(input.agentId);
  const held = heldBy(ctx, pid) === ctx.principal.id && (await rightNow(ctx, pid)) === "control";
  if (held) touchHold(ctx, pid, ctx.principal.id);
  return held;
}

export const TAKEOVER_REOPENED = "This browser was reopened since you last saw it, so its page was reloaded.";

export async function takeOver(ctx: CompCtx, input: { agentId: string }) {
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const { person, access } = mine
    ? { person: mine.person, access: "owner" as const }
    : await mayWatch(ctx, input.agentId, true);
  const pid = mine?.profileId ?? input.agentId;
  ensure(ctx.db);
  // only this browser's owner gets here, so somebody else who has the controls owned the agent before it was handed over: theirs end first
  const before = heldBy(ctx, pid);
  if (before !== null && before !== person) await giveBack(ctx, input);
  const other = heldBy(ctx, pid);
  // the table first, then browserd: an agent's call that reads the table after this line waits, and one that read it before cannot undo it (browserd never releases on a call)
  setHold(ctx, pid, person);
  endOtherViews(pid, person);
  const press = takeOverCount(pid);
  // you steer now: a pause is over (nothing waits behind a take-over)
  dropPause(ctx, pid);
  let got: { reopened?: boolean } | void = undefined;
  try {
    got = await sb.takeover({ profileId: pid, personId: person, space: ctx.space });
  } catch (e) {
    // only the hold this press wrote: somebody may have given it back and taken over since
    if (other === null && takeOverCount(pid) === press) dropHold(ctx, pid);
    refuse(ctx, e);
  }
  // the pass for the view this person already has open: it takes their input without opening again. It is worth nothing once somebody else has the controls (browserStreamOpen)
  const { ticket } = await mintTicket(ctx.db, "takeover", pid, person, ctx.now());
  // the browser was reopened since a person last saw it (closed to make room, or stopped when idle): its page was reloaded, and the pane says so in one line
  return {
    profile: asAgent(await rowOf(ctx, sb, pid, access), input.agentId),
    ticket,
    ...(got && got.reopened ? { note: TAKEOVER_REOPENED } : {}),
  };
}

export async function giveBack(ctx: CompCtx, input: { agentId: string }) {
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const access = mine ? ("owner" as const) : (await mayWatch(ctx, input.agentId, true)).access;
  const pid = mine?.profileId ?? input.agentId;
  ensure(ctx.db);
  const decidedAt = ctx.now();
  const before = takeOverCount(pid);
  // only this browser's owner gets here. Somebody else who still has the controls owned the agent before it was handed over: the owner ends that too
  // giving back always works: the module's hold goes first, so the agent has its tools even when the browser service does not answer now (a restarted one holds nothing)
  // the release carries when it was decided: a takeover by someone else that reaches browserd before it is not undone by it
  // and one that began while that was looked up is kept in the table too
  if (takeOverCount(pid) === before) dropHold(ctx, pid);
  try {
    await sb.giveBack(pid, { before: decidedAt });
  } catch (e) {
    ctx.log.warn("sbrowser: give back did not reach the browser service", {
      agentId: input.agentId,
      reason: e instanceof Error ? e.message.slice(0, 160) : "unknown",
    });
  }
  return {
    profile: await rowOf(ctx, sb, pid, access)
      .then((r) => asAgent(r, input.agentId))
      .catch(() =>
        rowOut(
          {
            profileId: input.agentId,
            running: false,
            tabs: 0,
            busy: false,
            takeover: false,
            viewers: 0,
            lastActiveAt: 0,
            held: 0,
            paused: false,
          },
          access,
        ),
      ),
  };
}

/** The agent's browser steps, newest last: what computers.timeline gives for a computer, for a profile. */
export async function timeline(
  ctx: CompCtx,
  input: { agentId: string; runId?: string; threadId?: string; cursor?: string; limit?: number },
) {
  ensure(ctx.db);
  const mine = await ownProfile(ctx, input.agentId, "own");
  if (!mine) await mayWatch(ctx, input.agentId);
  const args: unknown[] = [mine?.profileId ?? input.agentId];
  let sql = "SELECT * FROM computers_timeline WHERE computer_id = ?";
  if (input.runId) {
    sql += " AND run_id = ?";
    args.push(input.runId);
  }
  if (input.threadId) {
    sql += " AND thread_id = ?";
    args.push(input.threadId);
  }
  sql += " ORDER BY idx";
  const p = pageOf(rowsOf(ctx.db, sql, ...args).map(stepOf), input.cursor, input.limit);
  return { steps: p.page.map(stepOut), ...(p.next ? { next: p.next } : {}), total: p.total };
}

export async function sessions(ctx: CompCtx, input: { agentId: string }) {
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  if (!mine) await mayWatch(ctx, input.agentId);
  try {
    return {
      sessions: signInSites(await sb.sessions(mine?.profileId ?? input.agentId)).map((x) => ({
        site: x.site,
        since: x.since,
        lastSeen: x.lastSeen,
      })),
    };
  } catch (e) {
    refuse(ctx, e);
  }
}

/**
 * The sign-ins of the profile this person's turns of the agent use: their own profile when the agent is shared with them and not theirs (sbrowser/asker.ts), the agent's own for its owner. Read as the person: it
 * never names another person's. `signedInAs` is empty: a cookie jar does not say who.
 */
export async function mySignIns(ctx: CompCtx, input: { agentId: string }) {
  const sb = browserOrRaise(ctx);
  const person = personOf(ctx);
  if (!profileIdOf(input.agentId)) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  const who = await agentInfo(ctx, input.agentId);
  if (!who) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  const own = hasOwnPlace(who, input.agentId, person);
  if (!own && who.ownerId !== person) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  const profile = own ? askerProfileId(input.agentId, person) : profileIdOf(input.agentId);
  if (!profile) raise(ctx, "validation.not_found", "There is no browser for that agent.");
  try {
    return {
      profile: own ? ("own" as const) : ("agent" as const),
      signIns: signInSites(await sb.sessions(profile)).map((x) => ({
        kind: "browser" as const,
        site: x.site,
        since: x.since,
        lastSeen: x.lastSeen,
      })),
    };
  } catch (e) {
    refuse(ctx, e);
  }
}

export async function signOut(ctx: CompCtx, input: { agentId: string; site: string }) {
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  if (!mine) await mayWatch(ctx, input.agentId, true);
  const pid = mine?.profileId ?? input.agentId;
  if (!/^[a-z0-9.-]{1,253}$/i.test(input.site))
    raise(ctx, "validation.bad_input", "Name the site as its host name, such as app.example.com.");
  ensure(ctx.db);
  // signing out starts the browser: it needs room on the host first
  await needRoom(ctx, sb, pid);
  try {
    return { ok: await sb.signOut(pid, input.site) };
  } catch (e) {
    refuse(ctx, e);
  }
}

/**
 * The Computer tab was opened (or a person is about to look): start the agent's browser in the background, so the picture and the first step find it up. Whoever may watch this browser may ask; the person's own
 * profile on a shared agent is the one warmed when they have one. Nothing is started for an agent that never browsed, nothing is closed to make room, and a hold is left alone (warm.ts).
 */
export async function warm(ctx: CompCtx, input: { agentId: string }) {
  ensure(ctx.db);
  browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  if (!mine) await mayWatch(ctx, input.agentId);
  const state = warmAnswer(await warmBrowser(ctx, input.agentId, mine?.profileId));
  return { state };
}

/**
 * Pause the agent's browser: its next browser call waits, spending nothing, until Resume. The same people who may take over may pause (the agent's owner, the person for their own profile).
 * Pausing a browser a person holds is refused in words; pausing a paused one changes nothing.
 */
export async function pause(ctx: CompCtx, input: { agentId: string }) {
  ensure(ctx.db);
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const { person, access } = mine
    ? { person: mine.person, access: "owner" as const }
    : await mayWatch(ctx, input.agentId, true);
  const pid = mine?.profileId ?? input.agentId;
  if (heldBy(ctx, pid) !== null) raise(ctx, "validation.precondition_failed", "A person has the controls.");
  const by = pausedBy(ctx, pid);
  if (by === null) setPause(ctx, pid, person);
  return { profile: asAgent(await rowOf(ctx, sb, pid, access), input.agentId) };
}

/** Resume: the agent's waiting call goes on. Whoever may pause it may, also when the pause is from the owner before them: a handed-over agent would wait for good. Resuming what is not paused changes nothing. */
export async function resume(ctx: CompCtx, input: { agentId: string; stopped?: boolean }) {
  ensure(ctx.db);
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const access = mine ? ("owner" as const) : (await mayWatch(ctx, input.agentId, true)).access;
  const pid = mine?.profileId ?? input.agentId;
  // stopped: the agent was stopped while paused, so the call that waits does not run (pause.ts)
  dropPause(ctx, pid, { stopped: input.stopped === true });
  return { profile: asAgent(await rowOf(ctx, sb, pid, access), input.agentId) };
}

/**
 * Where the agent last acted on its page, for the desk's cursor (lane r42-computer): the point it moved to, the box of the element it chose and its visible name, in the page's pixels, counted by `seq`. The same
 * rule as the still picture: a look that never starts the browser, for whoever may watch it; while a person holds the browser only they get it, and a look-up that fails answers held (fails closed). Never the
 * text of a field.
 */
export async function pointer(ctx: CompCtx, input: { agentId: string }) {
  ensure(ctx.db);
  const sb = browserOrRaise(ctx);
  const mine = await ownProfile(ctx, input.agentId);
  const person = mine ? mine.person : (await mayWatch(ctx, input.agentId)).person;
  const pid = mine?.profileId ?? input.agentId;
  const before = takeOverCount(pid);
  let lookedUp = true;
  const holder = (await currentHold(ctx, sb, pid).catch(() => ((lookedUp = false), null)))?.personId;
  if (!lookedUp) return { state: "held" as const };
  if (holder !== undefined && holder !== person) return { state: "held" as const, by: holder };
  if (!sb.pointer) return { state: "asleep" as const };
  try {
    const r = await sb.pointer(pid);
    if (takeOverCount(pid) !== before) return heldNow(ctx, pid);
    if ("asleep" in r) return { state: "asleep" as const };
    return r.pointer ? { state: "live" as const, pointer: r.pointer } : { state: "live" as const };
  } catch (e) {
    return refuse(ctx, e);
  }
}

/**
 * An agent needs a person to sign in for it in its own browser: the chat gets the one sign-in card (lib/signin-card.ts) where the agent asked. Who may take over that browser sees Open browser and Done;
 * everyone else sees who the agent waits for. Only an agent asks, about its own profile.
 */
async function askSignin(
  ctx: CompCtx,
  input: { threadId: string; why: string; site?: string; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const why = input.why.trim();
  if (why === "") raise(ctx, "validation.bad_input", "Say what the person should sign in to.");
  if (ctx.principal.kind !== "agent") raise(ctx, "permission.no_grant", "Only an agent asks a person to sign in.");
  // somebody with a browser of their own is let into it from its first page on (ownProfile): a card before that would send them to a browser that refuses them
  const turn = await profileOfTurn(ctx);
  if (turn.asker !== undefined && turn.profileId !== null) {
    const used = await spaceBrowser()?.profileUsed(turn.profileId).catch(() => true);
    if (used === false)
      raise(ctx, "validation.precondition_failed", "The browser has no page open yet.", { reason: "no_page_yet" });
  }
  const asked = (await ctx.call("chat.question.ask", {
    threadId: input.threadId,
    ...signinQuestion({
      surface: "browser",
      why,
      agentId: ctx.principal.id,
      ...(input.site === undefined ? {} : { site: input.site }),
    }),
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: `${input.idempotencyKey}:q` }),
  })) as { blockId: string; messageId: string };
  return { blockId: asked.blockId, messageId: asked.messageId };
}

export const sbrowserHandlers = {
  "computers.browser.pointer": pointer,
  "computers.browser.pause": pause,
  "computers.browser.resume": resume,
  "computers.browser.warm": warm,
  "computers.browser.ask_signin": askSignin,
  "computers.browser.sessions": sessions,
  "computers.browser.my_sign_ins": mySignIns,
  "computers.browser.sign_out": signOut,
  "computers.browser.timeline": timeline,
  "computers.browser.profiles": profiles,
  "computers.browser.stream": stream,
  "computers.browser.preview": preview,
  "computers.browser.take_over": takeOver,
  "computers.browser.give_back": giveBack,
};
