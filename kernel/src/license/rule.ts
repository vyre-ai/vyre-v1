// When a license is needed, and what a lapse stops (LICENSING.md, "Lapsed or revoked" and "Where it is checked").
// Reads and exports never need a license, so a person is never locked out of their own data. Without an active license
// agents and automations stop and no new work that runs can start; a person keeps editing and deleting their own things,
// the access and Vault controls, updates and backups. The check is a pure function of the call and the state, so the door
// can be tested without a Space.
import { isHostOwnService } from "../../../lib/trust.ts";
import { DAY_MS, GRACE_DAYS } from "./file.ts";
import type { LicenseBody } from "./file.ts";

/** `free`: one person on their own computer. Everything works and nothing about licenses is ever said. The host finds out whether that is so (host/src/license-free.ts); it is never a setting. */
export type LicenseState = "none" | "active" | "grace" | "lapsed" | "dev" | "free";

export interface CallFacts {
  cap: string;
  effects: "read" | "write" | "outward";
  /** The kind of caller: person, agent, actor or service. Absent is treated as an agent, the closed choice. */
  caller?: string;
  /** The caller's id, when the door gives it: what tells the host's own services from a service a tenant made. */
  callerId?: string;
  /** True when the call is a step of an automation. */
  step?: boolean;
  /** For a call made from inside another one: that one's name, as the door knows it (a caller cannot set it). */
  inside?: string;
  /** True when what was asked only finishes, dismisses or pauses something (onlyEnds). The door says it from the call's input; absent, the call may start work. */
  ends?: boolean;
}

/**
 * Calls that work for every caller with no license: signing in, claiming a new Space, joining one, the first-run screens
 * (Space profile and checklist, AI accounts and their Vault items, the first agent, invites and sign-in setup, connecting an
 * outside agent), cutting a lost device off, entering a license, and updates and backups. A fresh unlicensed Space must reach
 * activation and be set up. One list, closed: a new entry is a change to this file and its test.
 */
export const ALWAYS_OPEN_PREFIXES: readonly string[] = [
  "license.", "identity.", "devices.", "start.", "spaces.", "home.", "settings.", "providers.", "vault.",
  "members.", "company.", "connections.", "connectors.", "mcp.", "agents.template.", "agents.outside.", "updates.", "backup.",
];
export const ALWAYS_OPEN_NAMES: readonly string[] = [
  "agents.create", "agents.update", "agents.visibility.set", "agents.set_owner", "agents.set_chief", "agents.assistant_of",
  // Calls that leave the Space but are a person's own: a backup of it and an export of their own secrets. A prefix never opens an outward call.
  "backup.run", "vault.export_env", "vault.items.export_mine", "vault.exports.link",
];

/**
 * Names that are refused for every caller even under an open prefix: a send that was waiting, and waking an agent. A name here counts
 * with no license for every caller who is not a person making their own edit, and for a person it counts as work that runs.
 */
export const OPEN_EXCEPT: readonly string[] = ["connectors.outbox.retry", "agents.outside.enqueue"];

/** Asking an AI for an answer: paid work for every caller, Vyre's own summaries too. Its name ends like finishing one's own work, so it is said here. */
export const AI_ANSWERS: readonly string[] = ["engine.complete"];

/** Under an open prefix, but for a person only: an agent or an automation may not use a secret on a lapsed Space; a person's own use stays open. */
export const PERSON_ONLY: readonly string[] = ["vault.use", "vault.fill", "vault.inject_env", "providers.space_key.use"];

/**
 * Work that runs, which a person may not start without a license: projects, tasks, automations, journeys, runs, goals,
 * crews, computers, and anything that leaves the Space (a send). Stopping, removing or finishing such a thing stays open.
 */
export const RUNS_WORK_PREFIXES: readonly string[] = [
  "projects.create", "tasks.", "automations.", "journeys.", "runs.", "goals.", "engine.crew.", "computers.",
];
const UNDOING = /^(?:delete|archive|unarchive|remove|stop|pause|cancel|withdraw|interrupt|drop_queued|erase|purge|release|unlink|finish|complete|resume|restore|give_back|sign_out)/;

/**
 * Calls whose name does not say whether they start or end something: which one it is stands in what was asked. Only these exact answers end it.
 * Each word for a task belongs to one kind of task (modules/tasks/handlers/act.ts ACT_KEYS), and none of these lets a held act go. A run that waited for the task wakes, may do nothing, and waits for the license.
 */
const ENDS: Readonly<Record<string, (asked: Record<string, unknown>) => boolean>> = {
  "tasks.act": (asked) => typeof asked["action"] === "string" && ["complete", "dismiss", "cannot", "cancel"].includes(asked["action"]),
  "automations.set_enabled": (asked) => asked["enabled"] === false,
};

/** True when this call, with this input, only ends something. The input is not checked yet when the door asks, so anything unexpected is a no. */
export const onlyEnds = (cap: string, input: unknown): boolean =>
  Object.hasOwn(ENDS, cap) && typeof input === "object" && input !== null && ENDS[cap]!(input as Record<string, unknown>);

/** An export is named so in its last segment (records.export, backup.export_start, memory.graph_export). */
const EXPORT_SEGMENT = /(?:^|_)export(?:_|$)/;

const lastSegment = (cap: string): string => cap.slice(cap.lastIndexOf(".") + 1);
const isExport = (c: CallFacts): boolean => c.effects !== "outward" && EXPORT_SEGMENT.test(lastSegment(c.cap));

/** True when this call is work a license pays for: not a read, an export or one of the always open calls. */
export function startsWork(c: CallFacts): boolean {
  if (c.effects === "read") return false;
  if (ALWAYS_OPEN_NAMES.includes(c.cap)) return false;
  if (!OPEN_EXCEPT.includes(c.cap) && c.effects !== "outward" && ALWAYS_OPEN_PREFIXES.some((p) => c.cap.startsWith(p))) return false;
  return !isExport(c);
}

/** Making the code that connects a server. The place Vyre is free is a person's own computer, so a server needs a license, also for one person. */
export const CONNECTS_SERVER: readonly string[] = ["network.server_join_code", "network.my_computer_code", "network.peer_server_code"];
export const SERVER_NEEDS_LICENSE = "Connecting a server needs a Vyre license, also for one person. Enter your license code first.";

/** A person's own deleting that writes down, on its way, that it ran: erasing what is held about somebody. That note is let through with it. */
export const PERSON_DELETES: readonly string[] = ["governance.erase.apply"];

/** Telling the Vyre team what is wrong works without a license: a person whose code fails or has run out is who most needs to. It is the report, the review card it makes on the way, and its sending, by the person or later by an admin. */
const reportsAProblem = (c: CallFacts): boolean =>
  c.cap === "reports.send_to_vyre" || (c.cap === "tasks.create" && c.inside === "reports.submit");

/** True when a person, with no license, may not do this: it starts something that runs or sends. */
export const runsWork = (c: CallFacts): boolean =>
  !(c.cap === "runs.start" && PERSON_DELETES.includes(c.inside ?? "")) && !reportsAProblem(c) && c.ends !== true && !UNDOING.test(lastSegment(c.cap)) && (c.effects === "outward" || OPEN_EXCEPT.includes(c.cap) || RUNS_WORK_PREFIXES.some((p) => c.cap.startsWith(p)));

/**
 * May this call go ahead in this state. With no active license: the host's own upkeep goes on, a person's own calls go on unless
 * they start work that runs, and everything an agent or an automation does stops.
 */
export function mayStart(state: LicenseState, c: CallFacts): boolean {
  if (state === "active" || state === "grace" || state === "dev") return true;
  if (CONNECTS_SERVER.includes(c.cap)) return false;
  if (state === "free") return true;
  if (AI_ANSWERS.includes(c.cap)) return false;
  if (PERSON_ONLY.includes(c.cap) && (c.caller !== "person" || c.step === true)) return false;
  if (!startsWork(c)) return true;
  if (c.step === true) return false;
  // Only the host's own services (svc_host, svc_engine, svc_sync) are upkeep. A service a tenant made (an automation, a form, a site) is treated as an agent.
  if (c.caller === "service") return c.callerId !== undefined ? isHostOwnService({ kind: "service", id: c.callerId }) : c.cap.startsWith("host.");
  if (c.caller === "person") return !runsWork(c);
  return false;
}

/** The state of a license at a time. `revoked` ends it at once: a revoked license has no grace. */
export function stateAt(body: LicenseBody | null, now: number, revoked = false): LicenseState {
  if (body === null) return "none";
  if (revoked) return "lapsed";
  if (now < body.expiresAt) return "active";
  return now < body.expiresAt + GRACE_DAYS * DAY_MS ? "grace" : "lapsed";
}

/** Whole days left of the grace period, rounded up, for a plain sentence. */
export const graceDaysLeft = (body: LicenseBody, now: number): number =>
  Math.max(0, Math.ceil((body.expiresAt + GRACE_DAYS * DAY_MS - now) / DAY_MS));

const daysLeft = (body: LicenseBody, now: number): string => {
  const n = graceDaysLeft(body, now);
  return `${n} more ${n === 1 ? "day" : "days"}`;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day in words, "21 January 2027", in UTC: the same on every server, and never later than the local date east of London. */
export const dayInWords = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** What a person reads. Common words, no date format that depends on a locale, no key, no file text. `upgradeEndsAt` is the end of the 30 days of a Space that came from 1.x. */
export function noticeFor(state: LicenseState, body: LicenseBody | null, now: number, revoked = false, upgradeEndsAt: number | null = null, alone = false): string | null {
  // one person on their own computer goes on for free when the days are over, so nothing is about to stop for them
  if (state === "grace" && alone)
    return body === null ? null : `Your Vyre license has ended. You can still invite people for ${daysLeft(body, now)}. After that Vyre is free for you alone, and everything you made stays.`;
  if (body === null && upgradeEndsAt !== null && state === "grace")
    return `This Space came from Vyre 1. Everything keeps working until ${dayInWords(upgradeEndsAt)}. Enter your license code in Settings, under General, before then to keep agents and automations running.`;
  if (body === null && upgradeEndsAt !== null && state === "none")
    return "The 30 days after your upgrade have ended. Enter your license code to start agents and automations again. You can still read and export everything.";
  if (state === "grace" && body !== null) {
    return `Your Vyre license has ended. Everything keeps working for ${daysLeft(body, now)}. Renew to keep agents and automations running.`;
  }
  if (state === "lapsed" && revoked)
    return "Your Vyre license was cancelled. Agents and automations are paused and new work cannot start. Nothing is deleted, and you can still read, export, edit and delete your own things. Contact Vyre to start again.";
  if (state === "lapsed")
    return "Your Vyre license has ended. Agents and automations are paused and new work cannot start. Nothing is deleted, and you can still read, export, edit and delete your own things. Renew to pick up where you left off.";
  if (state === "dev")
    return "This Space runs in development mode, without a license. A release build refuses this.";
  if (state === "none")
    return "This Space has no Vyre license yet. Tasks, projects, agents and automations start once an owner or admin enters the license code in Settings, under General. You can still read and export everything.";
  return null;
}
