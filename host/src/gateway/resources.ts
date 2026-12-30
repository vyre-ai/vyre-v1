// P-H_16: resources register themselves. When a capability creates an object of a resource type (a record, a record type, a kit, a folder ...), the invoke pipeline appends one
// `resource.created` event to the same commit, so the new object is in the access snapshot the moment the call returns and is authorizable at once. This is the one place that does it for
// every module; modules never append resource rows themselves.
//
// How the pipeline knows an object was created: every event in the registry names its subject (a resource type and a JSON pointer to the id in its payload). An emitted event whose subject
// is a resource type, whose id is well formed for that type and is not in the access snapshot yet, registers that subject. Events that end an object (deleted, dropped, removed ...) never
// register one. The first event about an object is its birth, whatever it is called (`record.created`, `schema.type_changed` for a new record type, `kit.installed`).
//   parent  the capability's own container (the `parent` pointer of its resource binding, read from the input) when that container is a known resource, else the Space
//   owner   the person the birth event names as ownerId when the type opts in (OWNER_NAMED), else the person the call acts for (the principal when nobody is acted for)
import { decodePayload } from "../../../lib/decode-payload.ts";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import { pointer } from "../routes/resource.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import { FOLDER_ASK, FRESH_STUCK, LEFT_ASK } from "../../../lib/agent-home.ts";
import { aloneHome } from "./task-alone.ts";
import { runHome, taskHome, taskMove, tasksToPlace } from "./task-home.ts";
import type { TaskPlaces } from "./task-home.ts";
import { isRecordFolder, markOf, moveRefused, staysPut } from "./closed-moves.ts";
import { postingEnded } from "./automation-posts.ts";
import { namedByCall } from "./task-named.ts";
import type { HomeEvent, HomeGrant } from "./agent-homes.ts";

/** The part of a registry event the registrar reads. */
export interface SubjectDef {
  name: string;
  subject: { type: string; id: string };
}

/** Id shape per resource type; null = any non-empty id without spaces (record types are keys, connectors are names). */
const ID_SHAPE: Readonly<Record<string, RegExp | null>> = Object.freeze({
  space: /^spc_[a-z0-9]+$/,
  record: /^rec_[a-z0-9]+$/,
  record_type: /^[a-z][a-z0-9_]*$/,
  project: /^prj_[a-z0-9]+$/,
  folder: /^fld_[a-z0-9]+$/,
  file: /^fil_[a-z0-9]+$/,
  channel: /^chn_[a-z0-9]+$/,
  thread: /^thr_[a-z0-9]+$/,
  mailbox: /^mbx_[a-z0-9]+$/,
  vault_folder: /^vfd_[a-z0-9]+$/,
  vault_item: /^vit_[a-z0-9]+$/,
  automation: /^aut_[a-z0-9]+$/,
  agent: /^agt_[a-z0-9]+$/,
  connection: /^con_[a-z0-9]+$/,
  site: /^sit_[a-z0-9]+$/,
  form: /^frm_[a-z0-9]+$/,
  kit: /^kit_[a-z0-9]+$/,
  terminal: /^trm_[a-z0-9]+$/,
  computer: /^cmt_[a-z0-9]+$/,
  task: /^tsk_[a-z0-9]+$/,
  run: /^run_[a-z0-9]+$/,
  number: /^num_[a-z0-9]+$/,
  domain: /^dom_[a-z0-9]+$/,
  note: /^not_[a-z0-9]+$/,
  email: /^eml_[a-z0-9]+$/,
  skill: /^sko_[a-z0-9]+$/,
  conversation: /^cnv_[a-z0-9]+$/,
  mail_message: /^eml_[a-z0-9]+$/,
  calendar_event: /^cev_[a-z0-9]+$/,
  inbox: null,
  automation_group: null,
  connector: null,
  calendar: null,
});
/**
 * Resource types whose birth event may name the owner, and the payload pointer it does it in. Opt-in per type: the capability that creates one of these decides who may assign an owner
 * other than the caller (agents.create refuses a caller who is not an owner or admin; connecting a member's Google or Outlook calendar and mail takes connectors.manage), so the
 * registrar only records what that capability allowed.
 */
const OWNER_NAMED: ReadonlyMap<string, string> = new Map([
  ["agent", "/ownerId"],
  ["calendar", "/ownerId"],
  ["mailbox", "/memberId"],
  ["skill", "/ownerId"],
]);
/** Every resource type the registrar checks ids for. */
export const KNOWN_TYPES: readonly string[] = Object.freeze(Object.keys(ID_SHAPE));
const ANY_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
/** Events that end an object: they never register one. */
const ENDS = /(^|[._])(deleted|dropped|removed|purged|erased|destroyed|revoked|expired|archived|left|closed)$/;

/** Does `id` look like a `type` id? */
export function idFits(type: string, id: string): boolean {
  if (!(type in ID_SHAPE)) return false;
  const shape = ID_SHAPE[type];
  return shape === null ? ANY_ID.test(id) : shape!.test(id);
}

export interface RegisterArgs {
  cap: Pick<CapabilityDef, "resource" | "name">;
  input: unknown;
  space: string;
  /** who the call acts for, or the principal */
  owner: string;
  /** who made the call: an agent's file or folder made inside its own home folder is the agent's, whoever it acted for */
  principal?: { kind: string; id: string };
  /** where the call came in: "mcp" is an agent's act also when it runs as its person */
  origin?: string | undefined;
  /** the module whose own code made this call, when one did: never said by a caller */
  callerModule?: string | undefined;
  /** the events the handler emitted, in order */
  events: readonly Pick<EventEnvelope, "type" | "payload">[];
}
export interface ResourceRegistrar {
  /** The resource rows to append (as `resource.created` payloads) for the objects these events bring into being. */
  register(a: RegisterArgs): ResourceRow[];
  /** The grants the call gives and takes away for the people named on a task of an agent (task-named.ts), and takes away from an Automation that stopped (automation-posts.ts). `rows`: what register gave back. */
  named?(a: RegisterArgs, rows: readonly ResourceRow[], newId: () => string): HomeEvent[];
  /** Why a move among these events may not happen (closed-moves.ts), in words for the person, or null. */
  refuses?(a: Required<Pick<RegisterArgs, "events" | "principal">>): string | null;
  /** The same question before anything is written (ctx.staysPut). */
  staysPut?(id: string, to: string, principal: { kind: string; id: string }, lies?: string): string | null;
  /** Who may read the `resource.created` event of this row in the event log (see announcementVis). */
  visOf?(row: ResourceRow): "space" | "participants";
}

export interface RegistrarDeps {
  /** registry events: name to subject */
  events: readonly SubjectDef[];
  /** is this id already a resource in the access snapshot? */
  exists(id: string): boolean;
  /** the access row of a known resource, so a move can register it again under its new folder (labels and grants follow the folder it is in) */
  resource?(id: string): ResourceRow | undefined;
  /** a Personal Space has one person: nothing is closed there, and nothing would open it again */
  personal?: boolean;
  /** the agent's own home folder (agents_agent.folderId), or null */
  agentHome?(agentId: string): string | null;
  /** what the tables say about tasks and projects: a task lives in the project it is filed in (task-home.ts) */
  places?: TaskPlaces;
  /** the live grants on a resource, for the people named on a task */
  grantsOn?(id: string): readonly HomeGrant[];
  /** the ids of the grants that let this Automation post in channels */
  postingOf?(automationId: string): readonly string[];
}

type EventLike = Pick<EventEnvelope, "type" | "payload">;
const recordOf = (value: unknown): Record<string, unknown> => {
  if (value instanceof Uint8Array) {
    try {
      return decodePayload(value) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
};

/**
 * Older/imported logs can contain an `agent.created` birth from before the generic
 * resource registrar was present. Rebuild the missing access rows only from that
 * authoritative birth event; a later agent event is never allowed to invent one.
 * Deleted agents stay absent unless a later restore makes the original birth live.
 */
export function missingAgentResources(a: { space: string; events: readonly EventLike[] }): ResourceRow[] {
  const births = new Map<string, ResourceRow>();
  const registered = new Set<string>();
  const deleted = new Set<string>();
  for (const event of a.events) {
    const p = recordOf(event.payload);
    if (event.type === "resource.created" && p["type"] === "agent" && typeof p["id"] === "string") {
      registered.add(p["id"]);
      continue;
    }
    const id = typeof p["agentId"] === "string" ? p["agentId"] : "";
    if (event.type === "agent.created") {
      const owner = typeof p["ownerId"] === "string" ? p["ownerId"] : "";
      if (idFits("agent", id) && /^usr_[a-z0-9]+$/.test(owner) && !births.has(id)) {
        births.set(id, { id, type: "agent", parent_id: a.space, label: 0, owner_id: owner, holds: 0 });
      }
    } else if (event.type === "agent.deleted" && idFits("agent", id)) deleted.add(id);
    else if (event.type === "agent.restored" && idFits("agent", id)) deleted.delete(id);
  }
  return [...births.values()].filter((row) => !registered.has(row.id) && !deleted.has(row.id));
}

/**
 * Rows the Inbox and Mail modules open themselves, whose events name an `entity` subject (a table row, not a resource type) and so are skipped above, yet whose capabilities and handlers ask access about
 * them: a conversation, and a mail message. Their birth events register them, under the Space like any other object, so the module's own door (a private mailbox, a private message) is the only filter
 * on who reads the content and the role grants of the Space say who may act on it.
 */
const ENTITY_BIRTHS: ReadonlyMap<string, SubjectDef["subject"] & { parent?: string }> = new Map([
  ["conversation.created", { type: "conversation", id: "/conversationId" }],
  ["mail.received", { type: "mail_message", id: "/messageId" }],
  ["message.sent", { type: "mail_message", id: "/messageId" }],
  // an event lives in its calendar (so a private Personal calendar's privacy covers it); calendar.get_event, update_event and delete_event are bound to the event itself, and without a row access answered "not found" to everyone, the person included
  ["calendar_event.created", { type: "calendar_event", id: "/eventId", parent: "/calendarId" }],
]);

/**
 * Events that move a known object into another folder: the id, and the folder it is now in. The object is registered again under that folder in the same commit (its label, owner and holds kept),
 * so the folder's grants and its label reach it at once: an item moved into a Restricted folder is Restricted the moment the call returns. Folders of the access module itself (folders.place) move
 * their items in the module and are not here.
 */
const MOVES: ReadonlyMap<string, { id: string; to: string }> = new Map([
  ["vault.item_moved", { id: "/itemId", to: "/toFolderId" }],
  ["file.moved", { id: "/fileId", to: "/toFolderId" }],
  // brought back from the Trash into another folder: access follows it there, as for a move
  ["file.restored", { id: "/fileId", to: "/movedTo" }],
  ["folder.moved", { id: "/folderId", to: "/toParentId" }],
  // a chat of a project moves between its project (open to the project) and the Space (narrowed to some people): the chat module says which in `home` whenever a thread's reach, project or seats change. An update with no `home` (a rename) moves nothing.
  ["thread.updated", { id: "/threadId", to: "/home" }],
]);

/** Is this resource the folder `home`, or inside it? Walks parents in the access snapshot, bounded. A folder cut off from the Space keeps its own id, so the walk still meets it. */
function insideOf(deps: RegistrarDeps, from: string, home: string): boolean {
  let at: string | null = from;
  for (let depth = 0; at !== null && depth < 64; depth++) {
    if (at === home) return true;
    at = deps.resource?.(at)?.parent_id ?? null;
  }
  return false;
}

/**
 * "Made for me" (owner rule, 14 Nov 2026): the stamp `made_by` / `made_for` says an agent AUTHORED this thing for the person it acts for. The rule: the actor of the creating call is an agent, acting for a person, the
 * thing is the product of that call (the agent made it, nothing arrived), and the creating call is one of the AUTHORING calls below. It is an allow list: a capability not named here never stamps, so a new intake of
 * outside data (a mail sync, a calendar pull, a mount, an import, a connector or provider sync) cannot start marking what arrives as the agent's by default. Nothing is stamped for mail received, a conversation
 * opened by incoming mail, a message sent, an event pulled from a provider, a file a mount brought in or a record an import brought in. Add a capability here only when its whole product is something the agent made.
 */
export const AUTHORING_CAPS: ReadonlySet<string> = new Set([
  "agents.create",
  "automations.create",
  "bookings.page_create",
  "calendar.create_calendar",
  "calendar.create_event",
  "calendar.duplicate_event",
  "channels.create",
  "chat.start",
  "connections.create",
  "email_builder.create",
  "files.copy",
  "files.create",
  "files.create_many",
  "files.folder.create",
  "folders.create",
  "forms.create",
  "goals.create",
  "projects.create",
  "projects.from_channel",
  "records.bulk_upsert",
  "records.create",
  "sheets.create",
  "sites.artifact_publish",
  "sites.create",
  "skills.add",
  "skills.mine.add",
  "tasks.ask",
  "tasks.create",
  "tasks.plan",
  "vault.folders.create",
  "vault.item.put",
]);
const AUTHORED_ENTITY_BIRTHS: ReadonlySet<string> = new Set(["calendar_event.created"]);
const madeFor = (a: RegisterArgs): { made_by?: string; made_for?: string } =>
  a.principal?.kind === "agent" && /^usr_[a-z0-9]+$/.test(a.owner) && AUTHORING_CAPS.has(a.cap.name)
    ? { made_by: a.principal.id, made_for: a.owner }
    : {};

/**
 * Where a calendar event already in the store is registered the first time a call names it: inside its calendar, owned by that calendar's owner (a private Personal calendar's events are that person's alone and
 * nobody else reaches them through the Space), and only when the calendar is unknown (a row whose calendar is gone) under the Space and the Space owner's name with the host mark.
 */
export function lateEventPlace(a: {
  calendar: Pick<ResourceRow, "id" | "owner_id"> | undefined;
  spaceId: string;
  spaceOwner: string;
}): { parent_id: string; owner_id: string; hostOwned: boolean } {
  return a.calendar?.owner_id
    ? { parent_id: a.calendar.id, owner_id: a.calendar.owner_id, hostOwned: false }
    : { parent_id: a.calendar ? a.calendar.id : a.spaceId, owner_id: a.spaceOwner, hostOwned: true };
}

/**
 * Who may read the log's `resource.created` for a row: births of a private root (a Personal calendar, a Personal files root, a Mine Vault folder, a private mailbox or site: a row with no container that is not the
 * Space) and of anything under one (an event in a Personal calendar, a file in Personal files, a Vault item in Mine) are announced to `participants`: the call's own actor and anyone access lets view the row,
 * which for a private root is its owner. Everything under the Space is the Space's, as before. A parent this cannot find is not a reason to hide. The system's own readers (the access projection, the peer
 * sync of one person's computers) read the log without this filter.
 */
export function announcementVis(
  row: ResourceRow,
  resource: ((id: string) => ResourceRow | undefined) | undefined,
): "space" | "participants" {
  if (row.type === "space") return "space";
  let at: ResourceRow | undefined = row;
  for (let depth = 0; depth < 64 && at !== undefined; depth++) {
    if (at.parent_id === null) return at.type === "space" ? "space" : "participants";
    at = resource?.(at.parent_id);
  }
  return "space";
}

/**
 * What the server tells a person about their own routine (modules/agents/routine-handed.ts, routine-told.ts) carries its name and words. A routine is its owner's alone, so the item is too: nobody else reads it, not
 * the owner of the Space and not after it is over. The same for a question about an agent that was shared by name and lost its person (left-behind.ts): it carries the agent's name. And for the word to the owner that a fresh start is stuck (handlers/fresh-start-stuck.ts), and for the question whether goals that share a folder get their own (modules/goals/handlers/shared-folder.ts). Only the server's own items count: anybody else who names a routine as the source makes an ordinary task.
 */
function ownItemFor(a: RegisterArgs, payload: unknown): string | undefined {
  const about = pointer(payload, "/source/id");
  const person = pointer(payload, "/assigned/id");
  return isHostOwnService(a.principal) &&
    typeof about === "string" && (about.startsWith("rtn_") || about.startsWith(LEFT_ASK) || about.startsWith(FRESH_STUCK) || about.startsWith(FOLDER_ASK)) &&
    pointer(payload, "/assigned/kind") === "person" && typeof person === "string"
    ? person
    : undefined;
}

/**
 * The home folder of an agent that is being made. It lies in the Agents folder, which is open to the Space, and the agent comes last: until then it is its maker's alone. When the agent is there,
 * agent-homes.ts gives the folder its place. Only the agents module's own call counts, so nobody else makes a folder in Agents that the Space cannot reach.
 */
const makesAgentHome = (a: RegisterArgs): boolean =>
  a.cap.name === "files.folder.create" && a.callerModule === "agents" && pointer(a.input, "/subject/kind") === "agent";

export function createResourceRegistrar(deps: RegistrarDeps): ResourceRegistrar {
  const subjects = new Map<string, SubjectDef["subject"]>();
  for (const e of deps.events) if (e.subject.type !== "entity" && !ENDS.test(e.name)) subjects.set(e.name, e.subject);
  // `mail.received` already names its mailbox as subject; the message is a second object the same event brings into being, so it is kept apart
  const births = new Map(ENTITY_BIRTHS);
  return {
    visOf: (row) => announcementVis(row, deps.resource),
    refuses: (a) => (deps.resource ? moveRefused(a.events, deps.resource, a.principal) : null),
    staysPut: (id, to, principal, lies) => (deps.resource ? staysPut(deps.resource, id, to, principal, lies) : null),
    named(a, rows, newId) {
      const { places, grantsOn, resource, postingOf } = deps;
      const ended = postingOf && a.principal ? postingEnded(postingOf, a.events, { principal: a.principal, origin: a.origin }) : [];
      if (!places || !grantsOn || !resource || !a.principal) return ended;
      const find = (id: string): ResourceRow | undefined => rows.find((r) => r.id === id) ?? resource(id);
      const alone = (id: string): boolean => aloneHome(places, find, id) !== null;
      return ended.concat(namedByCall({ namedOn: (id) => places.namedOn(id), askingOf: (id) => places.askingOf?.(id) ?? null, alone, grantsOn, resource }, a.events, rows, a.principal, newId));
    },
    register(a) {
      const out: ResourceRow[] = [];
      let parentPtr: string | undefined;
      const b = a.cap.resource as { parent?: string };
      if (typeof b.parent === "string") parentPtr = b.parent;
      const given = parentPtr === undefined ? null : pointer(a.input, parentPtr);
      const seen = new Set<string>();
      // a row of this very commit first, then what access knows
      const find = (id: string): ResourceRow | undefined => out.findLast((r) => r.id === id) ?? deps.resource?.(id);
      for (const ev of a.events) {
        // made one for the whole Space: it moves out of its owner's private place, so members see and run it
        if (ev.type === "automation.promoted" && deps.resource) {
          const id = pointer(ev.payload, "/automationId"),
            cur = deps.resource(typeof id === "string" ? id : "");
          if (cur && cur.parent_id === null) out.push({ ...cur, parent_id: a.space });
        }
        // what it did while it was one person's does not go along to the Space or to a new owner: each of those runs leaves it for that person's private place
        if ((ev.type === "automation.promoted" || ev.type === "automation.updated") && deps.resource) {
          const id = pointer(ev.payload, "/automationId");
          const runs = (ev.payload as { earlierRuns?: unknown } | null)?.earlierRuns;
          for (const run of Array.isArray(runs) ? runs : []) {
            const row = typeof run === "string" ? deps.resource(run) : undefined;
            if (row && row.type === "run" && row.parent_id === id) out.push({ ...row, parent_id: null });
          }
        }
        const move = MOVES.get(ev.type);
        if (move && deps.resource) {
          const id = pointer(ev.payload, move.id),
            to = pointer(ev.payload, move.to);
          const cur = typeof id === "string" ? deps.resource(id) : undefined;
          // the folder of a project or a deal hangs under its record wherever it lies in Files: that tie is what keeps a closed one closed
          if (ev.type === "folder.moved" && cur && isRecordFolder(deps.resource, cur.id)) {
            // a Restricted place still marks what is filed in it, though it does not become its parent here
            const mark = typeof to === "string" ? markOf(find, to) : 0;
            if (mark > cur.label) out.push({ ...cur, label: mark });
            continue;
          }
          // a private root (a Mine folder, a person's own Files) has no parent and is never moved under another folder here
          if (
            cur &&
            typeof to === "string" &&
            to !== cur.id &&
            cur.parent_id !== null &&
            cur.parent_id !== to &&
            (deps.exists(to) || seen.has(to)) &&
            // a thread is moved only between its project and the Space, whatever a payload says
            (ev.type !== "thread.updated" ||
              (cur.type === "thread" &&
                // M-2: the home follows the reach. A thread said to be narrowed to people is never put under a project, whatever else the payload says
                (to === a.space || (ID_SHAPE["project"]!.test(to) && pointer(ev.payload, "/reach") !== "people"))))
          ) {
            out.push({
              id: cur.id,
              type: cur.type,
              parent_id: to,
              label: cur.label,
              owner_id: cur.owner_id,
              holds: cur.holds,
              ...(cur.made_by !== undefined ? { made_by: cur.made_by } : {}),
              ...(cur.made_for !== undefined ? { made_for: cur.made_for } : {}),
              ...(cur.agent_home !== undefined ? { agent_home: cur.agent_home, agent_shut: cur.agent_shut === true } : {}),
              ...(cur.own_people === true ? { own_people: true } : {}),
            });
          }
          // an update that names no known thread is not a move: it falls through, and registers the thread the way it always did
          if (cur !== undefined || ev.type !== "thread.updated") continue;
        }
        // an inbox set to private (or to chosen people) leaves the Space's access: it is registered again with no parent, its owner and label kept, so only the owner and what is shared with it reach it
        // (F48, 14 Nov 2026: the setting used to change the row and nothing else). Set back to the Space it goes back under it.
        if (ev.type === "mailbox.privacy_changed" && deps.resource) {
          const id = pointer(ev.payload, "/mailboxId"),
            privacy = pointer(ev.payload, "/privacy");
          const cur = typeof id === "string" ? deps.resource(id) : undefined;
          if (cur && cur.type === "mailbox" && (privacy === "private" || privacy === "people" || privacy === "space")) {
            const parent = privacy === "space" ? a.space : null;
            if (cur.parent_id !== parent)
              out.push({
                id: cur.id,
                type: cur.type,
                parent_id: parent,
                label: cur.label,
                owner_id: cur.owner_id,
                holds: cur.holds,
              });
          }
          continue;
        }
        // a site set to private leaves the Space's access the same way; any other access puts it back under the Space (F48)
        if (ev.type === "site.access_changed" && deps.resource) {
          const id = pointer(ev.payload, "/siteId"),
            access = pointer(ev.payload, "/access");
          const cur = typeof id === "string" ? deps.resource(id) : undefined;
          if (cur && cur.type === "site" && typeof access === "string") {
            const parent = access === "private" ? null : a.space;
            if (cur.parent_id !== parent)
              out.push({
                id: cur.id,
                type: cur.type,
                parent_id: parent,
                label: cur.label,
                owner_id: cur.owner_id,
                holds: cur.holds,
              });
          }
          continue;
        }
        const extra = births.get(ev.type);
        if (extra) {
          const xid = pointer(ev.payload, extra.id);
          if (typeof xid === "string" && idFits(extra.type, xid) && !seen.has(xid) && !deps.exists(xid)) {
            seen.add(xid);
            const inside = extra.parent === undefined ? undefined : pointer(ev.payload, extra.parent);
            const parent = typeof inside === "string" && (deps.exists(inside) || seen.has(inside)) ? inside : a.space;
            out.push({
              id: xid,
              type: extra.type,
              parent_id: parent,
              label: 0,
              owner_id: a.owner,
              holds: 0,
              ...(AUTHORED_ENTITY_BIRTHS.has(ev.type) ? madeFor(a) : {}),
            });
          }
        }
        const s = subjects.get(ev.type);
        if (!s) continue;
        // Agent follow-up events are also scoped to their agent. They must never create a
        // missing access resource: a concurrent host consumer would otherwise claim it as
        // svc_host before the agent.created commit reaches the access snapshot.
        if (s.type === "agent" && ev.type !== "agent.created") continue;
        const id = pointer(ev.payload, s.id);
        if (typeof id !== "string" || !idFits(s.type, id) || seen.has(id) || deps.exists(id)) continue;
        seen.add(id);
        // a Vault item lives in its folder (so a Mine folder's privacy covers what is in it), whatever the call's own input names
        // and a Vault folder made inside another lives in that one, so the outer folder's label and grants cover it as Files folders do
        // a channel's chat (its main thread) and the reply threads under its messages live in the channel, so what the channel is shared with (a guest invited to it) reaches them. Nothing else that hangs off a channel does: threadHome
        const inFolder =
          s.type === "vault_item"
            ? pointer(ev.payload, "/folderId")
            : s.type === "vault_folder"
              ? pointer(a.input, "/parentId")
              : s.type === "thread"
                ? (deps.places?.ownerOfChat(id) ?? threadHome(
                    {
                      kind: pointer(ev.payload, "/kind"),
                      channelId: pointer(ev.payload, "/channelId"),
                      parentThreadId: pointer(ev.payload, "/parentThreadId"),
                      projectId: pointer(ev.payload, "/projectId"),
                      reach: pointer(ev.payload, "/reach"),
                      replyThread: a.cap.name === "chat.thread",
                    },
                    (t) => underChannel(deps, t),
                  ))
                : s.type === "project"
                  ? // a project hangs under its record from its first moment, so it is never open wider than its page
                    pointer(ev.payload, "/recordId")
                  : s.type === "task" && deps.places
                    ? taskHome(deps.places, find, id)
                    : s.type === "run" && deps.places
                      ? runHome(deps.places, find, id)
                      : undefined;
        // a channel made from a private chat is made through that chat and does not live in it: who is given the chat later is not given the channel
        const through = s.type === "channel" && typeof given === "string" && ID_SHAPE["thread"]!.test(given) ? null : given;
        const holder = typeof inFolder === "string" && (deps.exists(inFolder) || seen.has(inFolder)) ? inFolder : through;
        // a project's teammate lives in its project (15 Nov 2026): who reaches the project reaches its teammate through the tree, and the Space's Member role does not reach it on its own
        const teamOf = s.type === "agent" ? pointer(ev.payload, "/projectId") : undefined;
        const container =
          typeof teamOf === "string" && idFits("project", teamOf) && (deps.exists(teamOf) || seen.has(teamOf))
            ? teamOf
            : typeof holder === "string" && holder !== id && (deps.exists(holder) || seen.has(holder))
              ? holder
              : a.space;
        // a birth event that names its owner (agent.created names ownerId) says whose the object is; otherwise the person the call acts for
        const named = OWNER_NAMED.has(s.type) ? pointer(ev.payload, OWNER_NAMED.get(s.type)!) : undefined;
        // a calendar, mailbox or site that says it is private (a member's own Google or Outlook calendar or mail, a Personal calendar, an artifact) does not inherit the Space's access: the owner has it, and anyone they share it with
        // a Vault folder that is someone's Mine is theirs alone: it never passes the Space's access, or any agent's grant on the Space, to what is in it
        const itemFor = s.type === "task" ? ownItemFor(a, ev.payload) : undefined;
        const privateRoot =
          itemFor !== undefined ||
          ((s.type === "calendar" || s.type === "mailbox" || s.type === "site") &&
            pointer(ev.payload, "/private") === true) ||
          (s.type === "vault_folder" && pointer(ev.payload, "/scope") === "mine") ||
          // a Personal automation is its person's alone: filed under the Space, every member could read its runs and rewrite it to work with the owner's access
          (s.type === "automation" && pointer(ev.payload, "/kind") !== "space"); // a copy speaks first as automation.copied, with no kind
        // the runs of a Personal automation live in it, so who may not see the automation may not see what it did
        const ofPrivate =
          s.type === "run" && pointer(ev.payload, "/subject/type") === "automation"
            ? deps.resource?.(String(pointer(ev.payload, "/subject/id")))
            : undefined;
        const inside = ofPrivate?.parent_id === null ? ofPrivate : undefined;
        // a file or folder an agent makes in its own home folder (or below it) is the agent's: its manager manages it through the folder, and a person the agent worked for keeps it only while
        // they may read the folder (review, 12 Nov 2026: a reader who left a closed chat kept Manage on the agent's notes they had asked for)
        const home =
          a.principal?.kind === "agent" && (s.type === "file" || s.type === "folder")
            ? (deps.agentHome?.(a.principal.id) ?? null)
            : null;
        const agentsOwn = home !== null && insideOf(deps, container, home);
        // the card of a request for access is its holder's alone, and the task of a job its giver's (task-home.ts)
        const asked = s.type === "task" ? (deps.places?.askedOf?.(id) ?? deps.places?.jobOf?.(id) ?? null) : null;
        // and a request for a yes is for those it is about
        const asksYes = s.type === "task" && (deps.places?.askingOf?.(id) ?? null) !== null;
        // a task that is for its own people lies under nothing, or under the task above that is (task-home.ts)
        const alone = s.type === "task" && deps.places && asked === null && !asksYes && itemFor === undefined ? aloneHome(deps.places, find, id) : null;
        const aloneUnder = alone?.parent != null && (seen.has(alone.parent) || deps.exists(alone.parent)) ? alone.parent : null;
        const homeBorn = s.type === "folder" && deps.personal !== true && makesAgentHome(a);
        const owner = alone
          ? alone.owner
          : asked !== null
          ? asked
          : asksYes
          ? null // the server makes it in the owner's name, which gives the owner no way in
          : itemFor !== undefined
          ? itemFor
          : inside?.owner_id
          ? inside.owner_id
          : agentsOwn
          ? a.principal!.id
          : typeof named === "string" && /^usr_[a-z0-9]+$/.test(named)
            ? named
            : a.owner;
        out.push({
          id,
          type: s.type,
          parent_id: alone ? aloneUnder : s.type === "space" || privateRoot || homeBorn || asked !== null || asksYes ? null : (inside?.id ?? container),
          label: 0,
          owner_id: owner,
          holds: 0,
          ...(alone && aloneUnder === null ? { own_people: true } : {}),
          // a calendar connected to an outside provider is flagged: the private-root rule of made-for-me does not reach it
          ...(s.type === "calendar" &&
          typeof pointer(ev.payload, "/provider") === "string" &&
          pointer(ev.payload, "/provider") !== "local"
            ? { outside: true }
            : {}),
          // no other agent of the maker gets in meanwhile. An agent that makes one for its person writes the files itself, so there the mark comes with the agent
          ...(homeBorn && a.principal?.kind !== "agent" ? { outside: true } : {}),
          // made for a person by an agent acting for them: the same agent keeps the person's own level on it (kernel authorize, madeForPerson)
          ...(owner === a.owner ? madeFor(a) : {}),
        });
      }
      if (deps.places)
        for (const id of tasksToPlace(deps.places, a.events)) {
          const moved = seen.has(id) ? null : taskMove(deps.places, find, id);
          if (moved) out.push(moved);
        }
      // a task or a run makes its chat before it is known here itself, so the chat comes to it with its birth
      if (deps.places)
        for (const task of out.filter((r) => (r.type === "task" || r.type === "run") && seen.has(r.id)))
          for (const id of deps.places.chatsOf(task.id)) {
            const moved = seen.has(id) ? null : taskMove(deps.places, find, id);
            if (moved) out.push(moved);
          }
      return out;
    },
  };
}

/** Is this resource a channel, or inside one? Walks parents in the access snapshot, bounded. */
export function underChannelOf(resource: ((id: string) => ResourceRow | undefined) | undefined, from: string): boolean {
  let at: string | null = from;
  for (let depth = 0; at !== null && depth < 16; depth++) {
    if (ID_SHAPE["channel"]!.test(at)) return true;
    at = resource?.(at)?.parent_id ?? null;
  }
  return false;
}
const underChannel = (deps: Pick<RegistrarDeps, "resource">, from: string): boolean =>
  underChannelOf(deps.resource, from);

/**
 * Where a chat thread lives for access, so a grant on a channel reaches the right threads and no others. Exactly two kinds of thread belong to a channel:
 *  - its own chat (kind channel, the thread named by the channel), which lives in the channel;
 *  - a reply thread opened under one of its messages (chat.thread), which lives in the thread it replies in, when that thread is already in a channel (a reply under a reply stays in the channel).
 * Every other thread keeps the Space as its parent, so a channel's grant does not reach it: a person's one-to-one, an aside, a private Assistant chat, an agent's own chats, a task's or goal's chat, a Run's chat, and the
 * helper and teammate (handoff) threads an agent starts from a message. Returns the parent's id, or null (the Space).
 */
export function threadHome(
  t: { kind: unknown; channelId: unknown; parentThreadId: unknown; replyThread: boolean; projectId?: unknown; reach?: unknown },
  inChannel: (parent: string) => boolean,
): string | null {
  if (t.kind === "channel" && typeof t.channelId === "string" && ID_SHAPE["channel"]!.test(t.channelId))
    return t.channelId;
  if (
    t.replyThread &&
    t.kind === "thread" &&
    typeof t.parentThreadId === "string" &&
    ID_SHAPE["thread"]!.test(t.parentThreadId) &&
    inChannel(t.parentThreadId)
  )
    return t.parentThreadId;
  // a chat of a project that is open to the project lives in the project, so the project's people reach it through the tree. One narrowed to some people stays under the Space, which gives nobody anything on a thread: it is closed, and each person
  // seated in it holds a grant of their own (modules/chat/handlers/reach-door.ts). A chat with no project, and every other kind, is where it always was.
  if (
    t.kind === "chat" &&
    !t.replyThread &&
    t.reach !== "people" &&
    typeof t.projectId === "string" &&
    ID_SHAPE["project"]!.test(t.projectId)
  )
    return t.projectId;
  return null;
}

/** The registration that takes a channel out of the private chat it was made from, where it was filed before (24 Dec 2026), and puts it under the Space. Null when it is not in a chat. */
export function channelMoveOut(have: ResourceRow | undefined, space: string): ResourceRow | null {
  if (!have || have.type !== "channel" || have.parent_id === null || !ID_SHAPE["thread"]!.test(have.parent_id)) return null;
  return { ...have, parent_id: space };
}

/**
 * The registration that moves a thread made before channel threads lived in their channel: the same row with its home as its parent, or null when there is nothing to move (not one of the two kinds that belong to
 * a channel, the home is not a known resource, or it is already there).
 */
export function threadMoveInto(
  have: ResourceRow | undefined,
  home: string | null | undefined,
  homeKnown: boolean,
): ResourceRow | null {
  if (!have || have.type !== "thread" || !home || !homeKnown || have.parent_id === home) return null;
  return { ...have, parent_id: home };
}
