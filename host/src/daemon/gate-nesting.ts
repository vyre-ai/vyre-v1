// One approval covers one send (spec 2.14, 4.6). mail.send is the only door for sending: it carries the Gate (an agent's send is held for a person to approve), and while it runs it calls the
// provider backend (resend.send_email, mailgun.send_email, google.gmail.send_message, ms.mail.send_message), each of which also declares `gate: send`. Without this wrapper the approved
// send would be parked a second time at its inner provider call, and the person would be asked twice for one email.
//
// The pipeline records, on every call a handler makes (ctx.call), the Gate acts the handler's own capability already settled (CtxSeed.clearedActs). A handler runs only after its Gate
// cleared (an approval for exactly this payload, or no Gate applied to this caller), so a nested call whose capability needs the same act is already covered. This wrapper turns that
// into the Gate hook's answer. Everything else is the real hook's: a top-level call to a provider backend (no ancestor cleared the act) is still held, verify is untouched, and a call that
// reaches the provider with a different act (delete, spend) is still asked.
import type { GateHook } from "../invoke.ts";
import { fail } from "../routes/errors.ts";
import { cardKeyOfStep } from "../../../lib/kit-card.ts";
import { canonical, sha256b64 } from "../../../kernel/src/seal/index.ts";

export const stepHash = (v: unknown): string => sha256b64(canonical(v)).slice(0, 22);
const cardCovers = (card: readonly string[] | undefined, cap: string, input: unknown): boolean => {
  const key = cardKeyOfStep(cap, input, stepHash);
  return key !== null && card?.includes(key) === true;
};
import { clearKey } from "../../../kernel/src/door/index.ts";
import { isHostService } from "../../../lib/trust.ts";

/**
 * Calls the host makes on its own schedule to finish something a person or Automation already sent, which the Gate has had its say on once: the call itself is not asked again,
 * and (because it carries the same act) neither is the provider call inside it. Only the host service, only from its schedule, only these capabilities.
 */
const SYSTEM_FOLLOW_UPS: ReadonlySet<string> = new Set(["mail.delivery.retry"]);

/**
 * Delivering one event to a webhook somebody already set up. Making or changing the webhook is where the yes is given (held for an agent or an Automation), so the host's own delivery, from the
 * consumer that sees the event or from its retry schedule, is not asked again. Only the host service on its own account: never forwarded, never an Automation's step. Nobody else may start one.
 */
const HOST_DELIVERY = "webhooks.send_delivery";
const hostDelivers = (cap: string, seed: Parameters<GateHook["applies"]>[2]): boolean =>
  cap === HOST_DELIVERY &&
  seed.preAuth === true &&
  (seed.origin === "hook" || seed.origin === "schedule") &&
  isHostService(seed.principal) &&
  seed.forwarded !== true &&
  seed.step === undefined;

/**
 * A folder the host itself puts in the Trash because of something a person already said yes to, so it is not asked again:
 *   a person was removed: their own assistant's folder (agents.person_left, on member.removed)
 *   a person deleted a project with their own hand: the project's own folder, never another one its record points at (projects.deleted_folder, on record.deleted: onProjectDeleted and ownFolder in
 *   modules/projects/handlers/folders.ts). A project an agent deleted is not among these: an agent may delete a record without asking, but not a folder
 * Only the host service on its own account, only from that one hook of that one module (both names are set by the pipeline), and only this call.
 */
const CLEARS_FOLDER: ReadonlyMap<string, string> = new Map([
  ["host.hook.consumer.agents.person_left", "agents"],
  ["host.hook.consumer.projects.deleted_folder", "projects"],
]);
const hostClearsFolder = (cap: string, seed: Parameters<GateHook["applies"]>[2]): boolean =>
  cap === "files.folder.delete" &&
  seed.callerCap !== undefined &&
  seed.callerModule !== undefined &&
  CLEARS_FOLDER.get(seed.callerCap) === seed.callerModule &&
  seed.preAuth === true &&
  seed.origin === "hook" &&
  isHostService(seed.principal) &&
  seed.forwarded !== true &&
  seed.step === undefined;

/**
 * The clock of a routine an agent saves is part of saving it: the person is asked about the save, which says when and how often it runs, so the timer it sets is not a second question.
 * Only that: the agent's own save sets its own wake, for itself and the person it acts for, never forwarded and never an Automation's step. The save's handler runs only after its own Gate cleared,
 * so there is no timer before the yes, none after a no, and a later change is another save that is judged again.
 */
const ownRoutineClock = (cap: string, input: unknown, seed: Parameters<GateHook["applies"]>[2]): boolean => {
  if (cap !== "scheduler.schedule" || seed.callerCap !== "agents.routine.save" || seed.callerModule !== "agents") return false;
  if ((seed.depth ?? 0) === 0 || seed.forwarded === true || seed.step !== undefined || seed.principal.kind !== "agent") return false;
  const w = input as { cap?: unknown; agentId?: unknown; person?: unknown; owner?: { kind?: unknown } } | null;
  return w?.cap === "agents.routine.fire" && w.person === seed.actingFor && w.owner?.kind === "agent_routine";
};

/**
 * What follows from an act that was said yes to, by the capability that does it: deleting a page ends whom it was shared with. It never waits for a second yes.
 * Only inside that handler (callerCap, set by the pipeline) and only when the Gate settled its act; the same call on its own, or from anywhere else, is still asked.
 */
const SHARE: ReadonlySet<string> = new Set(["access.share"]);
const FOLLOWS: ReadonlyMap<string, { module: string; settled: string; caps: ReadonlySet<string> }> = new Map([
  ["sites.delete", { module: "sites", settled: "delete", caps: new Set(["access.unshare"]) }],
  // the question for each of these said who gets in and where, so the share its handler makes is that same yes
  ["files.share", { module: "files", settled: "authority:access", caps: SHARE }],
  ["changesets.review_externally", { module: "files", settled: "authority:rules", caps: SHARE }],
  ["skills.grant", { module: "agents", settled: "admit", caps: SHARE }],
  ["projects.members.set", { module: "projects", settled: "admit", caps: SHARE }],
  ["projects.teammates.create", { module: "projects", settled: "authority:agents", caps: SHARE }],
  ["threads.agent.create", { module: "chat", settled: "authority:agents", caps: SHARE }],
  ["threads.outside_agent.add", { module: "chat", settled: "authority:access", caps: SHARE }],
  ["threads.members.add", { module: "chat", settled: "authority:access", caps: SHARE }],
  ["threads.add_agent", { module: "chat", settled: "authority:access", caps: SHARE }],
  ["channels.members.add", { module: "chat", settled: "authority:access", caps: SHARE }],
  ["automations.set_owner", { module: "automations", settled: "transfer", caps: SHARE }],
]);
/** A Vault key always has its own question. */
const ofVault = (input: unknown): boolean => /^vault_/.test(String((input as { resource?: { type?: unknown } } | null)?.resource?.type));
const followsFrom = (cap: string, input: unknown, seed: Parameters<GateHook["applies"]>[2]): boolean => {
  const outer = seed.callerCap === undefined ? undefined : FOLLOWS.get(seed.callerCap);
  return outer !== undefined && !(cap === "access.share" && ofVault(input)) && seed.callerModule === outer.module && outer.caps.has(cap) && seed.clearedActs?.includes(outer.settled) === true;
};

/** Wrap the Space's Gate hook so a call nested inside an already cleared call of the same act is never parked again. */
export function withGateNesting(inner: GateHook): GateHook {
  // follow-ups let through here: the Gate has settled their act, so what their handler calls under the same act is covered too (CtxSeed.clearedActs)
  const followed = new WeakSet<object>();
  return {
    applies(cap, input, seed) {
      // a follow-up that only the host runs is refused for anyone else before the Gate is asked, so no approval task is ever made for it
      if ((SYSTEM_FOLLOW_UPS.has(cap.name) || cap.name === HOST_DELIVERY) && !isHostService(seed.principal))
        throw fail("permission.no_grant", "0".repeat(32), { message: "Only Vyre itself runs this." });
      const key = clearKey(cap.gate);
      if (key !== null && seed.clearedActs?.includes(key)) return null;
      if (followsFrom(cap.name, input, seed)) return null;
      // a code step the approved Kit's card listed was said yes to by the person who approved it; one the card does not list still asks (b3 P-3)
      if (cap.gate?.scope === "code" && seed.approvedBy !== undefined && cardCovers(seed.approvedCard, cap.name, input))
        return null;
      if (
        seed.preAuth &&
        seed.origin === "schedule" &&
        isHostService(seed.principal) &&
        SYSTEM_FOLLOW_UPS.has(cap.name)
      ) {
        if (typeof input === "object" && input !== null) followed.add(input);
        return null;
      }
      if (hostDelivers(cap.name, seed)) return null;
      if (hostClearsFolder(cap.name, seed)) return null;
      if (ownRoutineClock(cap.name, input, seed)) return null;
      return inner.applies(cap, input, seed);
    },
    ...(inner.seen
      ? { seen: (cap, input, output, seed, startedAt) => inner.seen!(cap, input, output, seed, startedAt) }
      : {}),
    ...(inner.beforeOutside ? { beforeOutside: (cap, input, seed) => inner.beforeOutside!(cap, input, seed) } : {}),
    ...(inner.afterOutside ? { afterOutside: (cap, input, output, seed) => inner.afterOutside!(cap, input, output, seed) } : {}),
    ...(inner.refuses ? { refuses: (cap, input, seed) => inner.refuses!(cap, input, seed) } : {}),
    ...(inner.mode ? { mode: (thread, person) => inner.mode!(thread, person) } : {}),
    ...(inner.keepYes ? { keepYes: (cap, input, seed) => inner.keepYes!(cap, input, seed) } : {}),
    ...(inner.givesAccess ? { givesAccess: (cap, input, seed) => inner.givesAccess!(cap, input, seed) } : {}),
    ...(inner.said ? { said: (cap, input, seed) => inner.said!(cap, input, seed) } : {}),
    ...(inner.yesStands ? { yesStands: (cap, input, seed) => inner.yesStands!(cap, input, seed) } : {}),
    ...(inner.matter ? { matter: inner.matter } : {}),
    ...(inner.cardOf ? { cardOf: (cap, input, seed) => inner.cardOf!(cap, input, seed) } : {}),
    ...(inner.othersDecide ? { othersDecide: (act, agent, person) => inner.othersDecide!(act, agent, person) } : {}),
    ...(inner.whenApplied
      ? { whenApplied: (input) => (typeof input === "object" && input !== null && followed.has(input)) || inner.whenApplied!(input) }
      : {}),
    ...(inner.allowed ? { allowed: (cap, input, seed) => inner.allowed!(cap, input, seed) } : {}),
    ...(inner.fromAutomationContent
      ? { fromAutomationContent: (cap, seed, input) => inner.fromAutomationContent!(cap, seed, input) }
      : {}),
    ...(inner.left ? { left: (a) => inner.left!(a) } : {}),
    ...(inner.notLeft ? { notLeft: (cap, input, seed) => inner.notLeft!(cap, input, seed) } : {}),
    ...(inner.answered ? { answered: (taskId) => inner.answered!(taskId) } : {}),
    park: (a) => inner.park(a),
    verify: (token, a) => inner.verify(token, a),
    ...(inner.resume ? { resume: (a) => inner.resume!(a) } : {}),
  };
}
