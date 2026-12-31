// Handler context passed by the host to modules (ARCH 4.4). Types only; `host/src/invoke.ts` constructs it.
import type { CapName, EventName, Level, TraceContext } from "./types.ts";
import type { EventEnvelope } from "./envelope.ts";

export interface Principal {
  kind: "person" | "agent" | "actor" | "service";
  id: string;
}
export interface ResourceRef {
  type: string;
  id: string | null;
  parent?: string;
}
export interface Decision {
  effect: "allow" | "deny" | "hold";
  reason: string;
  decisionId: string;
}
export interface ScopedDb {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** Run `fn` (synchronous statements only) as one transaction: one commit for all its writes. Absent where the database has no transactions. */
  batch?<T>(fn: () => T): T;
}
/**
 * afterFailure: the event is still written when the call ends in an error (a refused sign-in must leave its signin.failed in the log). It must be an event the capability declares; the host commits
 * it on its own once the handler has thrown, and the error still reaches the caller. A call that succeeds commits it with the rest.
 */
export interface EmitOpts {
  idempotencyKey?: string;
  vis?: EventEnvelope["vis"];
  cause?: string;
  afterFailure?: boolean;
  /** The person this event is made for, when the server itself makes it (a mute that ended, a sweep): only the host service may set it, and that person then reads the event as their own. */
  onBehalf?: string;
}
/**
 * approvalToken: the Gate's token for a held act; the host lets the call through the hold it names, once (gate.release resume path).
 * onBehalfOf: the principal id of the original caller; the host runs the call as that principal, only for a call carrying a valid approvalToken.
 */
/** `gate: 'admin_only'` lets a call through the Gate unless a Space, owner or agent rule asks for approval; without it the Gate's default (hold) applies. */
/** The automation step a call comes from. The Gate matches the definition hash against the grants the automation holds; only steps-core sets it. */
export interface StepRef {
  automationId: string;
  nodeId: string;
  defHash: string;
  ask?: boolean;
  /** a person wrote every step and no agent started the Run; absent means no */
  byPerson?: boolean;
  /** nobody kept who wrote it, and a person can say on its page that it is theirs */
  unkept?: boolean;
  /** the Run filled in part of where this call goes, or what the code was given (gate.grants.take) */
  filled?: boolean;
  /** an agent filled in what this step sends: it goes by that agent's own rules */
  chosen?: { agentId?: string; person?: string; threadId?: string };
  /** an agent typed in what this step holds, and no person has said yes to it: an address it puts on a record is that agent's choice */
  wrote?: { agentId?: string; person?: string; threadId?: string };
  /** the agent that wrote this step, also after a person said yes to it: only for whose words a message holds. The Gate never gets it (gate-hook.ts) */
  typedBy?: string;
  /** the person whose own word this message step is, and the saved step it goes back to (automations/step-word.ts). Only for the call the step makes itself (Ctx.stepWord); the Gate never gets it */
  word?: StepWord;
  /** what the agents behind this step had read when they chose its words. For the server alone: the Gate, the log and a card never get it (gate-hook.ts) */
  read?: readonly StepRead[];
  /** the same for every try of this step: what reaches several people one by one skips who has it already. Only for the call the step makes itself (Ctx.once) */
  once?: string;
}
/** `look`: something from outside may have had a hand in it, so each serious step is looked at first. */
export interface StepWord {
  person: string;
  root: string;
  look?: true;
}
/** What an agent had read in a chat, working for this person, when it filled in or wrote a step. `fields`: the fields of a record that were read, "*" for all of them. `unseen`: the fields this person did not see then. */
export interface StepRead {
  person: string;
  reads: readonly { type: string; id: string | null; fields?: readonly string[]; unseen?: Readonly<Record<string, readonly string[]>> }[];
}
/** A record and the fields of it that were read. `fieldsOnly`: somebody who may not open the record at all is no question here. */
export interface FieldsRef extends ResourceRef {
  fields?: readonly string[];
  fieldsOnly?: boolean;
}
/**
 * asCaller: this call forwards a capability someone else chose (a stored schedule, a template's step), so it runs with that caller's own standing, not as this module's code: the called
 * capability sees ctx.forwarded and must not trust it the way it trusts module code one level down.
 */
export interface CallOpts {
  idempotencyKey?: string;
  traceId?: string;
  approvalToken?: string;
  onBehalfOf?: string;
  gate?: "admin_only";
  step?: StepRef;
  asCaller?: boolean;
  /** The things the words of this write were made from, such as the rows of a saved list: if any came from outside, so does what is written (kernel law 6). It only labels. */
  madeFrom?: readonly string[];
}
export interface Logger {
  debug(msg: string, attrs?: Record<string, unknown>): void;
  info(msg: string, attrs?: Record<string, unknown>): void;
  warn(msg: string, attrs?: Record<string, unknown>): void;
  error(msg: string, attrs?: Record<string, unknown>): void;
}
/** What the host knows about one stored blob. `id` is opaque; `sha256` is the hex digest of the plain bytes. */
export interface BlobMeta {
  id: string;
  contentType: string;
  size: number;
  sha256: string;
  createdAt: number;
}
/**
 * ctx.blobs: binary storage scoped to the calling module (ARCH 4.1). A module sees only blobs it put itself; asking for another module's id is refused
 * (permission.no_grant), an id nobody stored is absent (get and stat return null, delete returns false). put refuses a blob over the size limit or a module over its quota (validation.too_large).
 */
/** What a blob belongs to. The store records it with the owning module at write time; the blob route checks the caller's read access on it (ruling 50). A blob put without one is served to nobody. */
export interface BlobResource {
  type: string;
  id: string;
}
export interface Blobs {
  put(bytes: Uint8Array, contentType: string, opts?: { resource?: BlobResource }): Promise<BlobMeta>;
  get(id: string): Promise<{ meta: BlobMeta; bytes: Uint8Array } | null>;
  stat(id: string): Promise<BlobMeta | null>;
  delete(id: string): Promise<boolean>;
}
export interface Sealed {
  keyId: string;
  nonce: string;
  bytes: string;
}

/** Somebody, or everybody of the Space as one group. */
export type MoveWho = { kind: string; id: string };
export interface MoveLook {
  /** They can not open it now. In the place it goes to they can open it, or also change it. */
  opens: MoveWho[];
  opensAndChanges: MoveWho[];
  /** They can open it now, and in the place it goes to they can change it. Not for a copy: the one they read stays as it is. */
  changes: MoveWho[];
  /** They get it there through a page that shows that place. */
  onPages: MoveWho[];
  /** The pages there that show it and do not now, and who each is open to. */
  pages: { id: string; access: string }[];
  /** Agents, links and other holders the place is shared with, by name or through a group, that do not have as much on it now. */
  named: (MoveWho & { level: string })[];
  /** What is in the folder that moves, newest change first. `name` is null when the asker can not open it. `mark` differs once it is renamed, put elsewhere or written again. */
  inside: { id: string; name: string | null; mark: string }[];
}

/** How an agent's turn ended. `last`: its words after its last step, when it said something before that too. */
export interface TurnEnd {
  as: "done" | "failed";
  last?: string;
}

export interface Ctx {
  space: string;
  principal: Principal;
  actingFor?: string;
  /** The agent that filled in or wrote the automation step this call comes from. The pipeline sets it from the step itself; no caller can. */
  byAgent?: string;
  /** The agent that wrote that step, also after a person said yes to it, when byAgent is no longer set: whose words these are, never a reason to allow or refuse. Set by the pipeline; no caller can. */
  typedBy?: string;
  /** Whose word a message step is. Set on the call the step makes itself, never on the calls that makes in turn, and no caller can set it. */
  stepWord?: StepWord;
  /** What the agents behind that step had read when they chose its words, and no person has said yes to since. Set by the pipeline from the step itself; no caller can. */
  stepRead?: readonly StepRead[];
  /** Set on the call an automation's step makes itself, and on that call when it runs after a yes: the same for every try of the step (StepRef.once). The calls it makes in turn do not get it, and no caller can set it. */
  once?: string;
  /** Set only on the engine's post of a turn a key of the Space paid for. */
  sharedKey?: boolean;
  /** Set only on the engine's own post of an agent's turn, never on a call an agent's tool or a person makes. It does not follow nested calls. A TurnEnd: the turn ended with this post. */
  enginePost?: boolean | TurnEnd;
  trace: TraceContext;
  run?: string;
  thread?: string;
  /** A person's own call: no agent, chat, Run or yes behind it. What it chooses may lend an agent something (a chat's folder). Set only by the pipeline. */
  byHand?: boolean;
  /** why the engine started the turn an agent's call is made in: message, wake (the engine woke the agent: the baton, a Routine, a nudge), resume (a held call was answered), interrupt, handoff. Absent when unknown. */
  /** `messageId` and its author: the message that started a "message" or "interrupt" turn, from the engine's own record (never from a caller). */
  /** `row`: the turn's own number in its chat's queue: a call of a turn that ended does not count for the next one. */
  turn?: {
    kind: string;
    row?: number | undefined;
    messageId?: string | undefined;
    authorKind?: string | undefined;
    authorId?: string | undefined;
  };
  origin: string;
  depth: number;
  /** this call was forwarded for its caller by another module (CallOpts.asCaller): it carries the caller's standing, not that module's */
  forwarded?: boolean;
  /** On a nested call: the capability whose handler made it (the pipeline sets it; a caller cannot). */
  callerCap?: string;
  /** the module that owns callerCap (set by the pipeline on a nested call, never by a caller) */
  callerModule?: string;
  device?: string;
  now(): number;
  db: ScopedDb;
  emit<T>(name: EventName, subject: string, payload: T, opts?: EmitOpts): EventEnvelope<T>;
  call<C extends CapName>(cap: C, input: unknown, opts?: CallOpts): Promise<unknown>;
  /** `cap` names the capability the check stands in for, so the Space's Gate rules for that capability apply (a handler that changes a record on behalf of records.update asks as records.update). `fields` names the fields the check is about, so a field the caller may not read counts against them. When the call itself was approved by a person (a parked call that was released), a check made inside it that meets only the Gate rules the call met (the same act and approver) is cleared; a check that meets any other Gate rule still answers hold, and its reason names who approves. */
  authorize(
    action: { perm: string | null; level: Level; cap?: string; fields?: readonly string[]; /** the key of a connected app, asked by the connectors module only */ forApp?: boolean },
    resource: ResourceRef,
  ): Decision;
  /**
   * May every one of these people do this on this resource? Their own grants, checked one by one, never the caller's. What goes into a chat other people read is held to what every one of them may
   * open (lib/audience.ts). Answers yes or no only. Present on a booted daemon; a hand-built test ctx may omit it.
   */
  mayAll?(people: readonly string[], action: { perm: string | null; level: Level }, resource: FieldsRef): boolean;
  /** May this agent do this while working for this person? Both on their own grants, as when the agent asks itself. Present on a booted daemon; a hand-built test ctx may omit it. */
  agentMay?(agentId: string, person: string, action: { perm: string | null; level: Level }, resource: ResourceRef): boolean;
  /** May every one of these people read this chat now? A chat answers this itself: an open channel gives nobody a grant of their own. */
  readsChat?(people: readonly string[], chat: ResourceRef): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees (host/src/daemon/record-access.ts)? Absent: no record counts as whole. */
  nothingMissing?(people: readonly string[], record: ResourceRef, askers: readonly string[]): boolean;
  /** Was this chat always this person's alone, with agents? Nobody else ever a member or an author there, or in a chat it came from. With `from`: and did it come from that chat? Present on a booted daemon; a hand-built test ctx may omit it. */
  aloneIn?(person: string, threadId: string, from?: string): boolean;
  /** The project a goal is in, for who may read the goal's chats. */
  goalProject?(goalId: string): string | undefined;
  /** Is this task, chat, folder or file part of a goal of a project the asker may not open? Lists and search leave it out. */
  goalShut?(id: string): boolean;
  /** Why this file, folder or item may not leave where it is for the folder `to` (it belongs to a closed project), in words for the person; null when it may. Ask before anything is written. `lies`: the folder it lies in now, for a file that was put on a shared shelf and hangs there. */
  staysPut?(id: string, to: string, lies?: string): string | null;
  /**
   * Every active person of the company, whoever asks: for a check that must hold for all of them. Never an answer to a caller, who may not see everybody. Throws while access is being read again.
   * Present on a booted daemon; a hand-built test ctx may omit it.
   */
  everyone?(): readonly string[];
  /** Is this principal in the group or role right now (lib/seat.ts)? Being allowed to use a thing is not holding its role. Present on a booted daemon; a hand-built test ctx may omit it. */
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
  /** Was this principal let into this one task by name: in a slot of it, asking, or the one it is asked for? A role they have does not count. */
  namedOn?(taskId: string, id: string): boolean;
  /**
   * Which fields of one record this person may see, as a test on a field name (the rule `records.get` applies to them), or null when they may not see the record or it is gone, or "later" when the access snapshot does not know the record yet (it waited a bounded while for it: the caller tries again, it does not treat it as not visible). With `deleted` the record is a trashed one (a deletion's event). For a module that hands
   * record values to something that runs for a person without that person's own call (an Automation's trigger). Present on a booted daemon; a hand-built test ctx may omit it.
   */
  recordFieldGate?(
    person: string,
    type: string,
    recordId: string,
    opts?: { deleted?: boolean },
  ): Promise<((field: string) => boolean) | null | "later">;
  vault: {
    fill(handle: string, into: { kind: string; ref: string }): Promise<void>;
    use(handle: string): { handle: string };
  };
  http: (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Promise<{ status: number; text(): Promise<string> }>;
  /** The calls that began and never said how they ended (their repeat key is started), and freeing one a person has checked. Offered to the Gate module's keys capabilities only. */
  /** The person who pressed yes on a held call that now runs (the releaser), never the caller it runs as. Set only on the Gate's resume path; absent on any other call. A handler that must refuse an agent without a person's approval reads it. */
  approvedBy?: string;
  /** The person who allowed this call on a card that warned it may carry words not everyone can open. */
  yesToWords?: string;
  /** With `yesToWords`: the agent that wrote them, whose reading in this chat the new task is still checked against. */
  wordsBy?: string | undefined;
  /** An agent Forum post or reply the door has checked: it may be read by more people than saw where it was written (modules/forum mayWriteTo). */
  postsWide?: boolean;
  /** A read made as another caller, served to the gate module only: what a held call points at is read as whoever asked. */
  readAs?(who: { principal: { kind: string; id: string }; actingFor?: string | undefined }, cap: string, input: unknown): Promise<unknown>;
  /** The tasks this call would open to somebody who may not open what their words were made from, for the person who is asked. Served to the gate module only. */
  wordsAlong?(person: string, cap: string, input: unknown): Promise<{ id: string; title: string | null; from: string[] }[]>;
  /** What a move or a copy takes along, and who gets it there, as it is now. Null for any other call. Served to the gate module only. */
  moveLook?(asker: string, mover: string, cap: string, input: unknown): Promise<MoveLook | null>;
  keys?: {
    started(): Promise<Array<{ key: string; principal: string; cap: string; at: number }>>;
    release(key: string): Promise<boolean>;
  };
  log: Logger;
  /**
   * Run a capability later as the principal that asks. `as` (a person's id) is for the server's own jobs only: the job then runs as that person, whose right to act is checked when it is
   * scheduled and again when it runs; any other caller, and a person who is not active or may not manage connectors, is refused.
   * `system` (the mail module's own follow-up calls, to its own capabilities only) runs the job as the host service, pre-authorized, never as the person or agent whose call scheduled it: nobody's identity is replayed.
   */
  schedule(
    at: number | string,
    cap: CapName,
    input: unknown,
    opts?: { as?: string; system?: boolean },
  ): Promise<string>;
  seal: { seal(v: Uint8Array, scope: string): Sealed; unseal(s: Sealed): Uint8Array };
  /** Present on a booted daemon; a hand-built test ctx may omit it. */
  blobs?: Blobs;
}
