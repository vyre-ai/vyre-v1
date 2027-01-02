// What can start a routine through the trigger "Something happens" (key happening): news of the event log, sorted by hand. One list says what may start one, and what its owner must be able to open for
// that; the other says what never does, and why. A new trigger event belongs to neither, so it starts nothing, and a test fails until somebody has sorted it (modules/automations/tests/happenings.test.ts).

export interface Happening {
  /** the news as a sentence a person reads: "A project is made" */
  words: string;
  group: "Agents" | "Chats and goals" | "Files" | "Records" | "Money" | "Signatures" | "Calls and meetings" | "Projects and tasks" | "Sites";
  /** what the news is about, and where its id stands in the event: the owner must be able to open it when the news arrives */
  thing: { type: string; at: string };
  /** the news is also kept for people who may see the whole Space (money, signatures, calls) */
  space?: true;
  /** only news with these values: anything else is as if it did not happen */
  only?: Readonly<Record<string, string>>;
  /** a private calendar's news is its owner's alone, whoever else may open the calendar: the event says `private` and `ownerId`, and one that does not say is private */
  ownersOnly?: true;
  /** what a part must be when the routine does not say */
  defaults?: Readonly<Record<string, number>>;
  /** the only values a part has */
  values?: Readonly<Record<string, readonly number[]>>;
  /** the parts of the event a routine is given and may filter on. The rest never leaves the event log */
  carries: readonly string[];
}

const on = (group: Happening["group"], words: string, type: string, at: string, carries: readonly string[], more: Pick<Happening, "space" | "only" | "ownersOnly" | "defaults" | "values"> = {}): Happening => ({
  words,
  group,
  thing: { type, at },
  carries,
  ...more,
});
const signed = (words: string, carries: readonly string[] = []): Happening =>
  on("Signatures", words, "record", "recordId", ["envelopeId", "recordId", ...carries], { space: true });
const paid = (words: string): Happening =>
  on("Money", words, "record", "recordId", ["amount", "currency", "customerId", "objectId", "recordId", "siteId"], { space: true });
const subscribed = (words: string): Happening =>
  on("Money", words, "record", "recordId", ["customerId", "recordId", "siteId", "subscriptionId"], { space: true });

/** How long before a meeting starts it is told, in minutes (modules/calendar/handlers/soon.ts). */
export const SOON_MINUTES: readonly number[] = [60, 15, 5];
const meeting = (words: string, carries: readonly string[], more: Pick<Happening, "defaults" | "values"> = {}): Happening =>
  on("Calls and meetings", words, "calendar_event", "eventId", ["eventId", "calendarId", "startsAt", "private", "ownerId", ...carries], { ownersOnly: true, ...more });

export const HAPPENINGS: Readonly<Record<string, Happening>> = {
  "agent.created": on("Agents", "An agent is made", "agent", "agentId", ["agentId", "name", "ownerId"]),
  "agent.paused": on("Agents", "An agent is paused", "agent", "agentId", ["agentId", "by"]),
  "channel.created": on("Chats and goals", "A channel is made", "channel", "channelId", ["channelId", "name", "visibility"]),
  "goal.created": on("Chats and goals", "A goal is made", "thread", "threadId", ["goalId", "threadId", "title", "owner", "status"]),
  "goal.progress": on("Chats and goals", "A goal moves", "thread", "threadId", ["goalId", "threadId", "ok", "value", "prev", "target"]),
  "goal.status_changed": on("Chats and goals", "A goal changes its status", "thread", "threadId", ["goalId", "threadId", "from", "to"]),
  "goal.ended": on("Chats and goals", "A goal ends", "thread", "threadId", ["goalId", "threadId", "outcome", "summary"]),
  "file.created": on("Files", "A file is added", "file", "fileId", ["fileId", "folderId", "name", "kind", "by"]),
  "file.version_added": on("Files", "A file gets a new version", "file", "fileId", ["fileId", "n", "by"]),
  "document.filled": on("Files", "A document is made from a template", "file", "fileId", ["fileId", "templateFileId"]),
  "runbook.run_finished": on("Files", "A runbook finishes", "file", "fileId", ["fileId", "state", "ms"]),
  "folder.mounted": on("Files", "A folder is connected", "folder", "folderId", ["folderId", "kind", "by"]),
  "git.committed": on("Files", "A folder gets a commit", "folder", "folderId", ["folderId", "branch", "message", "sha", "by"]),
  "git.pushed": on("Files", "A folder is pushed", "folder", "folderId", ["folderId", "branch", "sha"]),
  "contact.preferences_changed": on("Records", "A contact changes what they want to receive", "record", "contactId", ["contactId", "source"]),
  "conversation.matched": on("Records", "A conversation is linked to a record", "record", "recordId", ["conversationId", "recordId"]),
  "record.gaps_found": on("Records", "A record has missing details", "record", "recordId", ["recordId", "type"]),
  "journey.started": on("Records", "A Journey starts", "record", "recordId", ["journeyId", "recordId", "subjectRecordId", "stage"]),
  "journey.completed": on("Records", "A Journey is finished", "record", "recordId", ["journeyId", "recordId", "stage"]),
  "journey.time_limit_breached": on("Records", "A Journey stays too long in a stage", "record", "recordId", ["journeyId", "recordId", "stage", "limitHours"]),
  "sync.conflict": on("Records", "A sync finds two different values", "record", "recordId", ["recordId", "type"]),
  "sync.push_failed": on("Records", "A change does not reach the other app", "record", "recordId", ["recordId", "type", "attempts"]),
  "booking.created": on("Records", "A booking is made", "form", "formId", ["bookingId", "formId", "recordId"]),
  "invoice.paid": paid("An invoice is paid"),
  "invoice.payment_failed": paid("An invoice payment fails"),
  "payment.succeeded": paid("A payment arrives"),
  "payment.failed": paid("A payment fails"),
  "checkout.completed": paid("A checkout is completed"),
  "dispute.created": paid("A payment is disputed"),
  "subscription.created": subscribed("A subscription starts"),
  "subscription.canceled": subscribed("A subscription is cancelled"),
  "signature.sent": signed("A document is sent for signature"),
  "signature.viewed": signed("A signer opens a document"),
  "signature.signed": signed("A document is signed by everyone"),
  "signature.declined": signed("A signer says no"),
  "signature.cancelled": signed("A signature request is cancelled"),
  "signature.expired": signed("A signature request runs out"),
  "call.ended": on("Calls and meetings", "A call ends", "record", "contactId", ["callId", "contactId", "direction", "durationSec"], { space: true }),
  "call.transcript_ready": on("Calls and meetings", "A call transcript is ready", "record", "contactId", ["callId", "contactId"], { space: true }),
  "meeting.ended": on("Calls and meetings", "A meeting ends", "record", "meetingId", ["meetingId", "provider"]),
  "calendar_event.created": meeting("A meeting is put in a calendar", ["attendeeCount", "source"]),
  "calendar_event.starting_soon": meeting("A meeting starts soon", ["attendeeCount", "minutes", "bookedByAgentId"], { defaults: { minutes: 15 }, values: { minutes: SOON_MINUTES } }),
  "project.created": on("Projects and tasks", "A project is made", "project", "projectId", ["projectId", "recordId", "type", "channelId", "folderId"]),
  "project.task_rescheduled": on("Projects and tasks", "A task in a project moves to another day", "project", "projectId", ["projectId", "taskId", "start", "due"]),
  "task.created": on("Projects and tasks", "A task is made", "task", "taskId", ["taskId", "title", "recordId"], { only: { kind: "work" } }),
  "task.completed": on("Projects and tasks", "A task is done", "task", "taskId", ["taskId", "recordId"], { only: { kind: "work" } }),
  "task.transitioned": on("Projects and tasks", "A task changes its state", "task", "taskId", ["taskId", "from", "to"], { only: { kind: "work" } }),
  "site.deployed": on("Sites", "A site is put online", "site", "siteId", ["siteId", "deploymentId", "env"]),
};

const ASKS = "a question for a person: nothing may start on it, or it could answer for them";
const ACCESS = "about who may do what";
const RUNS = "about routines and turns themselves: one would start on its own work";
const NO_THING = "names nothing its owner could be checked on";
const NO_KIND = "does not say what kind of task it is, so an approval or a secret could be behind it";

/** News that never starts a routine, each with the reason. */
export const NEVER_STARTS: Readonly<Record<string, string>> = {
  "access.requested": ASKS,
  "gate.expired": ASKS,
  "vault.requested": ASKS,
  "member.join_requested": ASKS,
  "changeset.opened": ASKS,
  "changeset.approved": ASKS,
  "member.joined": ACCESS,
  "member.removed": ACCESS,
  "agent.config_changed": ACCESS,
  "schema.changed": ACCESS,
  "automation.run_started": RUNS,
  "run.failed": RUNS,
  "run.succeeded": RUNS,
  "turn.completed": RUNS,
  "task.assigned": NO_KIND,
  "task.due": NO_KIND,
  "task.withdrawn": NO_KIND,
  "doc.updated": "comes with every few keys somebody types",
  "health.changed": NO_THING,
  "import.completed": NO_THING,
  "issue.opened": NO_THING,
  "message.bounced": NO_THING,
  "pull_request.opened": NO_THING,
  "repo.pushed": NO_THING,
  "report.submitted": NO_THING,
  "source.received": NO_THING,
  "space.updated": NO_THING,
  "suppression.added": NO_THING,
  "sync.completed": NO_THING,
};

/** The parts of the news a person can fill in by hand, each with a value that fits. Ids, sizes and times are left out: nobody types those. */
const EXAMPLES: Readonly<Record<string, string>> = {
  name: "Intake",
  title: "Call back",
  type: "contact",
  kind: "pdf",
  status: "active",
  to: "done",
  from: "active",
  outcome: "done",
  state: "failed",
  stage: "intake",
  branch: "main",
  currency: "USD",
  direction: "in",
  provider: "zoom",
  env: "staging",
};
const OWN_EXAMPLES: Readonly<Record<string, string>> = { "folder.mounted kind": "google_drive", "task.transitioned from": "doing" };
/** What a person may narrow this news by, with an example of each. Always parts the news has, so the check on saving accepts them. */
export function narrowBy(event: string): { part: string; example: string }[] {
  const h = Object.hasOwn(HAPPENINGS, event) ? HAPPENINGS[event]! : undefined;
  return Object.keys(EXAMPLES)
    .filter((k) => h?.carries.includes(k))
    .map((k) => ({ part: k, example: OWN_EXAMPLES[`${event} ${k}`] ?? EXAMPLES[k]! }));
}

export const HAPPENING_EVENTS: readonly string[] = Object.keys(HAPPENINGS);
/** The news a trigger with key happening waits for, when it names one that may start a routine. */
export function happeningOf(filter: unknown): { event: string; is: Happening } | undefined {
  const event = (filter as { event?: unknown } | null | undefined)?.event;
  return typeof event === "string" && Object.hasOwn(HAPPENINGS, event) ? { event, is: HAPPENINGS[event]! } : undefined;
}
/** Who asks what somebody may open: the part of the host Ctx a check of news reads. */
export interface NewsSeat {
  mayAll?(people: readonly string[], action: { perm: string | null; level: "view" }, resource: { type: string; id: string | null }): boolean;
  readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean;
}
/** May this person open what the news is about, now? Asked every time news arrives, also when an old start is shown or run again. No answer is a no. */
export function maySeeNews(ctx: NewsSeat, person: string, event: string, payload: Readonly<Record<string, unknown>>): boolean {
  const thing = thingOf(event, payload);
  if (!thing || !ctx.mayAll) return false;
  if (HAPPENINGS[event]!.ownersOnly && payload["private"] !== false && payload["ownerId"] !== person) return false;
  const see = { perm: null, level: "view" } as const;
  try {
    if (HAPPENINGS[event]!.space && !ctx.mayAll([person], see, { type: "space", id: null })) return false;
    if (!ctx.mayAll([person], see, thing)) return false;
    return (thing.type !== "thread" && thing.type !== "channel") || ctx.readsChat?.([person], thing) === true;
  } catch {
    return false;
  }
}
/** What a piece of news is about; undefined when the event does not say. */
export function thingOf(event: string, payload: Readonly<Record<string, unknown>>): { type: string; id: string } | undefined {
  const h = Object.hasOwn(HAPPENINGS, event) ? HAPPENINGS[event]! : undefined;
  const id = h && payload[h.thing.at];
  return h && typeof id === "string" && id !== "" ? { type: h.thing.type, id } : undefined;
}
/** What is wrong with a value asked for, when a part has only a few. */
export function valueProblem(event: string, where: Readonly<Record<string, unknown>>): string | undefined {
  const values = Object.hasOwn(HAPPENINGS, event) ? HAPPENINGS[event]!.values : undefined;
  const bad = Object.keys(values ?? {}).find((k) => where[k] !== undefined && !values![k]!.includes(where[k] as number));
  return bad === undefined ? undefined : `"${HAPPENINGS[event]!.words}" is told when ${bad} is ${values![bad]!.join(", ")}. Give one of those as a number, or leave ${bad} out for ${HAPPENINGS[event]!.defaults?.[bad]}.`;
}
