// (all four authorize test files import this module)
// authorize (ARCH 4.5): one synchronous function for the gateway, the sync filter, search, the MCP server and the Console Access checker.
// Order: subjects (principal, and the person an agent acts for / the owner a service is capped by) -> per subject: status, role permission, grants or ownership, clearance, holds ->
// intersect the scopes -> policies (provider label, spend, Gate). A deny or hold is a Decision, never a throw.
// Hot path: nothing is allocated for an ordinary person allow beyond the Decision and its Scope; ids are minted on first read; step text is built only for `explain` and on a deny.
import { mintId } from "../../../lib/ids.ts";
import { evalExpr } from "./expr.ts";
import { EVERYONE_KEY } from "./snapshot.ts";
import type { AccessSnapshot, GrantRec, SubjectInfo } from "./snapshot.ts";
import { makersOf } from "./makers.ts";
import { lends, lendsTheirTask, namesKey } from "./lent.ts";
import { THROUGH_AGENT, THROUGH_ANYONE } from "../../../lib/through-agent.ts";
import { FOR_AUTOMATION, ON_TASK } from "../../../lib/trust.ts";
import { GUEST_TYPES, guestMay } from "./guest-caps.ts";
import { LEVEL_BY_RANK, LEVEL_RANK, rankOf } from "./types.ts";
import type { Decision, Expr, Obligation, ReasonCode, Req, ResourceRow, Scope, Step } from "./types.ts";

export { AccessSnapshot, ELEVATED_ROLES } from "./snapshot.ts";
export { scopeFor, toSql, evalPred, aclRows, aclIds, and, or } from "./scope.ts";
export type { Pred, ScopeForReq, ScopeResult, Sql } from "./scope.ts";
export { evalExpr, validateExpr } from "./expr.ts";
export * from "./types.ts";

const EMPTY_STEPS: readonly Step[] = Object.freeze([]);
const EMPTY_OBL: readonly Obligation[] = Object.freeze([]);
const NO_FIELDS: readonly string[] = Object.freeze([]);

class DecisionImpl implements Decision {
  readonly effect: Decision["effect"];
  readonly reason: ReasonCode;
  readonly steps: readonly Step[];
  readonly scope: Scope | undefined;
  readonly obligations: readonly Obligation[];
  private id: string | null = null;
  constructor(
    effect: Decision["effect"],
    reason: ReasonCode,
    steps: readonly Step[],
    scope: Scope | undefined,
    obligations: readonly Obligation[],
  ) {
    this.effect = effect;
    this.reason = reason;
    this.steps = steps;
    this.scope = scope;
    this.obligations = obligations;
  }
  get decisionId(): string {
    return (this.id ??= mintId("dec"));
  }
}

const WORDS: Record<string, string> = {
  not_a_member: "is not a member of this Space",
  suspended: "is suspended",
  role_lacks_permission: "has no role that allows this",
  no_grant: "has no grant on this and does not own it",
  expired: "only has a grant that has expired",
  above_clearance: "is not cleared for how sensitive this is",
  on_hold: "cannot do this while the item is on hold",
  not_found: "points at something that does not exist",
  bad_input: "is missing what it needs to be checked",
  agent_needs_actor: "needs a person to act for",
  provider_label: "Restricted: not available to this provider",
  limit: "is over a spend limit",
};
function denied(snap: AccessSnapshot, reason: ReasonCode, name: string, steps: Step[] | null): Decision {
  const out = steps ?? [];
  out.push({ ok: false, text: `${name} ${WORDS[reason] ?? reason}` });
  void snap;
  return new DecisionImpl("deny", reason, out, undefined, EMPTY_OBL);
}

const scratch: GrantRec[] = [];
let sawExpired = false,
  max = 0;
/** Held through a role: the role's own grant over the company, or the copy of it made for one person. A grant that names a role on one thing is somebody's share, not this. */
const fromRole = (g: GrantRec): boolean =>
  (g.key.startsWith("role:") && g.row.resource_type === "space") || g.row.source?.startsWith("role:") === true;
const inVault = (type: string | null | undefined): boolean => type === "vault_item" || type === "vault_folder";
const SHARE_ASKS: ReadonlySet<string> = new Set(["access.share", "vault.share"]);
/**
 * An agent uses only the keys it was given: a grant on the key or on a folder it is in, naming the agent or a group a person put it in. Its grant on the whole Space, its role and a share with Everyone reach
 * the rest of the work, the folders too, and never a key. The server opening a key for something the agent may already use (its AI account, a connected app) is not the agent asking for the key: that stays, up
 * to Use. So does a person's own Assistant while it acts for them: it is their hands, and their own access stays the ceiling.
 */
const onlyGivenKeys = (s: SubjectInfo, req: Req, res: ResourceRow): boolean =>
  s.p.kind === "agent" &&
  res.id !== "" &&
  res.type === "vault_item" &&
  // asking to share a key opens nothing: the door holds it for a person, who decides
  !(req.asksToShare === true || SHARE_ASKS.has(req.cap ?? "")) &&
  !(
    rankOf(req.action.level) <= rankOf("use") &&
    (req.serverTakes === true || (s.p.assistant === true && req.actingFor !== undefined && s.p.owner === req.actingFor))
  );
const givenKey = (g: GrantRec): boolean =>
  inVault(g.row.resource_type) && !!g.row.resource_id && g.key !== EVERYONE_KEY && !g.key.startsWith("role:");
/** What an Automation's grant on a channel is good for: the post, and channels.get, which finds the main chat of a step that names only the channel (its name, topic and people, no message). */
const POSTS: ReadonlySet<string> = new Set(["chat.post", "channels.get"]);
/** Does the owner of the Automation this grant was made for work here now: neither suspended or gone, nor a guest? */
function ownerWorksHere(snap: AccessSnapshot, source: string): boolean {
  const id = snap.automationOwnerOf?.(source.slice(FOR_AUTOMATION.length));
  const owner = id === undefined ? null : snap.info(id);
  return owner !== null && owner.p.status === "active" && !owner.guest;
}
/** Grants in `list` that name this subject, reach the needed level, are live, and whose conditions hold for this request (module state, not a closure: the hot path allocates nothing here). */
function collect(
  snap: AccessSnapshot,
  list: readonly GrantRec[],
  s: SubjectInfo,
  need: number,
  req: Req,
  res: ResourceRow,
  label: number,
  roleBelow = 0,
  notNamed = false,
): void {
  const now = req.now,
    fields = req.fields,
    givenOnly = onlyGivenKeys(s, req, res);
  for (let j = 0; j < list.length; j++) {
    const g = list[j]!;
    if (g.rank < need || !s.keys.has(g.key)) continue;
    if (givenOnly && !givenKey(g)) continue;
    // a role is held for being in the company: in the Vault it lets a person use what is shared, never change it (a changed address sends the company key elsewhere). Changing takes Manage from a role,
    // being the maker, or Edit given by name
    if (need >= LEVEL_RANK.edit && g.rank < LEVEL_RANK.manage && (res.type === "vault_item" || res.type === "vault_folder") && fromRole(g))
      continue;
    // NOTE: kernel/src/authorize/scope.ts (scopeFor, aclIds) has no matching skip; it is not called in production (reviewer's note, 15 Nov 2026), so keep this rule in step if it ever is.
    // an agent's reach across the whole Space is its own Space grant (made with the agent, and taken away by unsharing it), never its role's: a Member agent whose own grant is gone holds only what is shared with it
    // a role's Space-wide grant below Manage does not reach an agent, nor anything inside one: an agent is reached by its owner, by a grant naming it (a person, a group, Everyone, a role) and, only when everybody may use it, by the Space's managers
    if (g.rank < roleBelow && g.key.startsWith("role:")) continue;
    // the roles an audience choice (Only people added) leaves on a thing so it stays governed: never on an agent, which is then for the people it was given to and nobody else
    if (g.row.source === "audience" && g.row.resource_type === "agent" && g.key.startsWith("role:")) continue;
    // somebody a person put on the task of a private agent sees the task and its chat, not the agent's runs on it; a guest is not let in this way
    if (notNamed && g.row.source === ON_TASK) continue;
    // a company Automation posts in the channel its step names and never reads there. A check that names no capability gets nothing from this grant, and it waits while the Automation's owner is suspended or a guest
    if (g.row.resource_type === "channel" && g.row.source?.startsWith(FOR_AUTOMATION) && (!POSTS.has(req.cap ?? "") || !ownerWorksHere(snap, g.row.source))) continue;
    if (g.exp <= now) {
      sawExpired = true;
      continue;
    }
    if (now < g.nb || now > g.na) continue;
    if (label > g.ceiling) continue;
    if (g.hasHidden && fields) {
      let hit = false;
      // "*" asks for every field of the resource, whether the schema still has it or not: any field this grant hides is a hit
      for (const f of fields)
        if (f === "*" || g.hidden.includes(f)) {
          hit = true;
          break;
        }
      if (hit) continue;
    }
    if (g.filter !== null && (!req.row || !evalExpr(g.filter, req.row, res.owner_id, s.p.id))) continue;
    scratch.push(g);
    if (g.rank > max) max = g.rank;
  }
}
/**
 * The only capabilities at Manage an agent may use on what it made for a person: renaming and removing its own work, and asking to publish its own form (the call's Gate holds forms.publish for the
 * person's press, so nothing goes out by the agent alone). Anything else at Manage (sharing, linking outside, members, who may reach it) stays with the person: the made-for-me path holds Edit there at most, and a check made without a capability name (a handler's inner check) gets nothing from this path: it fails closed. Every capability the agent needs on its own work is named at the top-level check (test/reach.made-for-me.*.live.test.ts runs each kind through the real pipeline). Removal still waits for the person's OK (Gate).
 */
const MADE_BY_MANAGE: ReadonlySet<string> = new Set([
  "sites.delete",
  "forms.delete", "forms.publish", // publishing is held for the person's press at the Gate
  "automations.delete",
  "channels.archive",
  "channels.update",
  "projects.archive",
]);
/** The one thing an agent may do to a private root itself (it names the calendar to put an event on): never rename, move or delete the root. */
const PRIVATE_ROOT_CAPS: ReadonlySet<string> = new Set(["calendar.create_event"]);
/** Removing what it made takes the person's own permission for removing, not the agent role's (a member's agent has none of its own); the Gate still holds the removal for a yes. */
const MADE_BY_REMOVE: ReadonlySet<string> = new Set(["records.delete", "files.delete"]);
/** What an agent never holds as its person's own through having made it: Vault items and folders (their own rules, never the value), and the identities it would speak as. */
export const MADE_FOR_PERSON_NOT: ReadonlySet<string> = new Set([
  "vault_item",
  "vault_folder",
  "mailbox",
  "number",
  "domain",
  "agent",
  "space",
]);
/** Permissions a grant can carry on its own (a person is given them on one thing without a role change). */
const GRANT_PERMS: ReadonlySet<string> = new Set(["records.export"]);
/** What an Assistant never does as its person's hands: give access, move or end the Space's ownership, remove people or end the Space. */
const PERSON_ONLY =
  /^(access\.(share|unshare|transfer_ownership|roles\.|groups\.)|spaces\.(delete|transfer)|members\.(remove|set_role)|agents\.set_owner)/;
const ownerScope = (clearance: number): Scope => ({
  level: "manage",
  rowFilter: null,
  hiddenFields: NO_FIELDS,
  labelCeiling: clearance,
});

/**
 * A task made from a chat lives under it, and is for whoever the chat lets in. Where that chat is closed to this subject, nothing they hold on it or above it counts for the task: the place of the nearest such chat in
 * the chain, or its length when there is none. A guest was let into the chat, not into the work that came from it. The chat may ask authorize again, so this runs before the grants are gathered.
 */
function closedChatAt(snap: AccessSnapshot, s: SubjectInfo, req: Req, chain: readonly ResourceRow[]): number {
  let task: string | null = null;
  for (let i = 0; i < chain.length; i++) {
    const { type, id } = chain[i]!;
    if (type === "task") task = id;
    if (task === null || type !== "thread") continue;
    const who = { id: s.p.id, kind: s.p.kind, actingFor: s.p.kind === "agent" ? req.actingFor : undefined, now: req.now };
    if (s.guest || snap.chatOpenTo?.(id, who, task) !== true) return i;
  }
  return chain.length;
}

/** The one call a person's own Assistant may ask for in a project the person leads and somebody else made (lead, 26 Dec 2026): who is in it, and as what. Its Gate always asks the person. */
const ASKS_FOR_LEAD = "projects.members.set";
/** Does the person this agent belongs to, and acts for now, manage this very project, by a grant on it? Managing it through a role in the Space is not leading it. */
function asksForLead(snap: AccessSnapshot, agent: string, req: Req, res: ResourceRow): boolean {
  if (req.cap !== ASKS_FOR_LEAD || res.type !== "project" || req.actingFor === undefined) return false;
  if (snap.chain(agent)?.[0]?.owner_id !== req.actingFor) return false;
  return sharedThrough(snap, { ...req, principal: req.actingFor, actingFor: undefined }, ["project"]);
}

/** A subject's verdict: a Scope, or the ReasonCode it was denied with. */
function evalSubject(
  snap: AccessSnapshot,
  s: SubjectInfo,
  req: Req,
  res: ResourceRow,
  chain: readonly ResourceRow[],
  label: number,
  steps: Step[] | null,
): Scope | ReasonCode {
  const p = s.p,
    perm = req.action.perm;
  if (p.status !== "active") return "suspended";
  // rule 1: a role of its own or of its groups carries the permission. Agents never hold owner or admin (stripped when the SubjectInfo is built).
  // an agent acting for a person also holds what that person's Allow exception gives them, within what an agent may hold (agentFollows)
  // what an agent made for the person it acts for is that person's, and the agent holds their own level on it: it follows the person's permissions there (the person is checked too, below), never the
  // ones only a person holds (PERSON_ONLY) and never a Vault item or an identity it speaks as (MADE_FOR_PERSON_NOT)
  const madeForPerson =
    p.kind === "agent" &&
    res.id !== "" &&
    req.actingFor !== undefined &&
    // a check that names no capability (a handler's inner check) grants nothing on this path: it fails closed
    req.cap !== undefined &&
    res.made_by === p.id &&
    res.made_for === req.actingFor &&
    (rankOf(req.action.level) <= rankOf("edit") || (req.cap !== undefined && MADE_BY_MANAGE.has(req.cap))) &&
    res.owner_id === req.actingFor &&
    !MADE_FOR_PERSON_NOT.has(res.type) &&
    !(req.cap !== undefined && PERSON_ONLY.test(req.cap));
  const viaGrant =
    perm !== null &&
    !s.perms.has(perm) &&
    !(madeForPerson && req.cap !== undefined && (MADE_BY_REMOVE.has(req.cap) || MADE_BY_MANAGE.has(req.cap))) &&
    !(p.kind === "agent" && req.actingFor !== undefined && snap.agentFollows(req.actingFor, perm));
  if (viaGrant && !GRANT_PERMS.has(perm!)) return "role_lacks_permission";
  if (steps) steps.push({ ok: true, text: `${p.name ?? p.id}: role ${s.roleNames} allows ${perm ?? "this action"}` });
  // owning the thing is owning it; for a create (no id yet) it is owning the container or any container above it: the Space owner can create anywhere in the Space, a member in a record they own
  // an owner's assistant acts with its owner's access to what the owner owns, up to Use: "summarize my inbox" works for the person whose mailbox it is, for no one else's. Manage stays with the person.
  // Only mailboxes so far; another kind of private thing joins here when its owner's assistant is decided.
  // A Mine Vault folder is its person's alone (a private root): an agent reaches it only when it acts for that person, up to Use. A key in it is a key like any other (onlyGivenKeys): the person's own
  // Assistant and the server (which is how a chat reads that person's own AI account) open it, any other agent has to be given it.
  const root = chain[chain.length - 1];
  const viaMine =
    p.kind === "agent" &&
    !onlyGivenKeys(s, req, res) &&
    (res.type === "vault_item" || res.type === "vault_folder") &&
    res.id !== "" &&
    req.actingFor !== undefined &&
    root !== undefined &&
    root.type === "vault_folder" &&
    root.parent_id === null &&
    root.home === undefined &&
    root.owner_id === req.actingFor &&
    rankOf(req.action.level) <= rankOf("use");
  // The person's own private root outside the Space (their Personal files, their Personal calendar): an agent acting for them works in it up to Edit, which is how what it makes for them lands there.
  // Mine in the Vault stays as above (Use). The person's own access is the ceiling, checked below.
  const privateRoot = chain[chain.length - 1];
  const viaPrivateRoot =
    p.kind === "agent" &&
    req.actingFor !== undefined &&
    privateRoot !== undefined &&
    privateRoot.parent_id === null &&
    // a thing somebody closed (Only people added, Only me) also has nothing above it, but it is not Personal: an agent gets in there by name only
    privateRoot.home === undefined &&
    (privateRoot.type === "folder" || privateRoot.type === "calendar" || privateRoot.type === "automation") &&
    privateRoot.owner_id === req.actingFor &&
    // a calendar connected to Google or Outlook is not a private root for this rule: writing to it reaches an outside service, an outward act with its own gate
    privateRoot.outside !== true &&
    // inside the root only: making things in it and editing them, never the root itself (its name, where it sits, its settings)
    (res.id !== privateRoot.id ||
      // a Personal automation is itself the root: its person's agent turns it on, changes it and runs it
      privateRoot.type === "automation" ||
      rankOf(req.action.level) <= rankOf("use") ||
      (req.cap !== undefined && PRIVATE_ROOT_CAPS.has(req.cap))) &&
    rankOf(req.action.level) <= rankOf("edit");
  const viaOwner =
    (p.kind === "agent" &&
      res.type === "mailbox" &&
      res.id !== "" &&
      req.actingFor !== undefined &&
      res.owner_id === req.actingFor &&
      rankOf(req.action.level) <= rankOf("use")) ||
    viaMine;
  // A person's own Assistant (never another Space agent, never an outside agent: that one has the setup grant, which runs its calls as the person) is their hands on a project they made and, for the
  // Space's owner, on the Space (owner ruling 4 Nov 2026). It holds what its own role carries (the permission was checked above) at the owner's level, and authorize still checks the person too.
  // Never through this: handing out access, moving or ending the Space's ownership, or removing people. Those stay with a person (or held).
  const viaHands =
    p.kind === "agent" &&
    p.assistant === true &&
    (res.type === "project" || res.type === "space") &&
    res.id !== "" &&
    req.actingFor !== undefined &&
    (res.owner_id === req.actingFor || asksForLead(snap, p.id, req, res)) &&
    !(req.cap !== undefined && PERSON_ONLY.test(req.cap));
  // an agent that lives under something other than the Space (a project's teammate) inherits exactly what that place gives: only an agent directly under the Space is cut off from the role
  const agentAt = chain.findIndex((r, i) => r.type === "agent" && chain[i + 1]?.type === "space");
  // a task given to an agent lives under it, with its chat and runs: it is the agent's work, not the agent. The agent's own person works on it up to Edit, whoever gave it; nothing else kept under an agent opens this way
  const inTask = agentAt > 0 && chain[agentAt - 1]!.type === "task";
  const viaAgentsPerson =
    inTask && res.id !== "" && chain[agentAt]!.owner_id === p.id && rankOf(req.action.level) <= rankOf("edit");
  // a task made by a run of a Personal automation is Vyre's own doing and nobody's by name: the person whose private place it is in works on it, and on its chat, up to Edit
  const viaRunsPerson =
    (root?.type === "automation" || root?.type === "run") &&
    root.parent_id === null &&
    root.owner_id === p.id &&
    chain.some((r, i) => r.type === "task" && chain[i + 1]?.type === "run") &&
    rankOf(req.action.level) <= rankOf("edit");
  const isOwner =
    res.id === ""
      ? chain.some((r) => r.owner_id === p.id) || viaPrivateRoot
      : res.owner_id === p.id || viaOwner || viaHands || madeForPerson || viaPrivateRoot || viaAgentsPerson || viaRunsPerson;
  // rule 2: grants on the resource, an ancestor, or the whole type
  const need = rankOf(req.action.level);
  const closedAt = closedChatAt(snap, s, req, chain);
  scratch.length = 0;
  sawExpired = false;
  max = 0;
  const reach = Math.min(closedAt, req.action.direct === true ? 1 : chain.length);
  // at a Space node: an agent asking holds only its own Space grant (every role grant skipped); anyone asking about an agent (or what is inside one) holds no role grant below Manage
  const aboutAgent = agentAt >= 0;
  // managing the Space is managing the agents everybody may use. One a person keeps to themselves, or gave to some people, is not there for an admin or the Space's owner either, whether they hold
  // the Space through a role or in their own name (the first owner does). An agent asking for a person is held to that person as well; one asking for nobody reaches only itself this way.
  // An automation, a form or a site that may see the Space does not see them either. (The server's own calls never come through here)
  const closedAtSpace =
    aboutAgent &&
    !(p.kind === "agent" && (req.actingFor !== undefined || chain[agentAt]!.id === p.id)) &&
    !snap.openToEveryone(chain[agentAt]!.id, req.now);
  // the tasks of an agent everybody may use are as open as any other task: there the role's Space grant counts at every level
  let inRun = false;
  for (let i = 0; i < reach; i++) {
    const l = snap.grantsOn(chain[i]!.id);
    inRun ||= chain[i]!.type === "run";
    if (!l) continue;
    const atSpace = chain[i]!.type === "space";
    if (atSpace && closedAtSpace) continue;
    collect(
      snap,
      l,
      s,
      need,
      req,
      res,
      label,
      atSpace && p.kind === "agent" ? LEVEL_RANK.manage + 1 : atSpace && aboutAgent && !inTask ? LEVEL_RANK.manage : 0,
      s.guest || (p.kind !== "agent" && inRun),
    );
  }
  const tw = req.action.direct === true || closedAt < chain.length ? undefined : snap.typeWide(res.type);
  if (tw) collect(snap, tw, s, need, req, res, label);
  const matched = scratch.length;
  // a permission the role lacks may come with the grant (export), or with a setting on the thing itself (anyone who can view may export)
  if (viaGrant) {
    let carried = chain.some((r) => r.export_viewers === true);
    for (let i = 0; i < matched && !carried; i++) if (scratch[i]!.xport) carried = true;
    if (!carried) return "role_lacks_permission";
  }
  const clearance = s.clearance;
  // a guest holds a thread or a channel only through a live grant (owning a reply thread they opened is not one: when the grant is gone nothing there is theirs, not even to read), and only at what guest-caps.ts
  // lets their level do, whichever door the grant came through (a flag read, nothing more, for everyone else)
  if (s.guest && GUEST_TYPES.has(res.type)) {
    if (matched === 0) return sawExpired ? "expired" : "no_grant";
    if (!guestMay(req.cap)) return "role_lacks_permission";
  }
  // a run about a chat lives under it, and a guest was let into the chat, not into the work of the agents there: only a run of their own is theirs
  if (s.guest && res.type === "run" && res.owner_id !== p.id && chain.some((r) => GUEST_TYPES.has(r.type)))
    return "no_grant";
  const ownerOk = isOwner && label <= clearance;
  if (matched === 0 && !ownerOk) return sawExpired ? "expired" : "no_grant";
  if (steps)
    steps.push({
      ok: true,
      text: matched ? `grant ${scratch[0]!.row.id} (${scratch[0]!.row.level})` : "owner of the resource (Manage)",
    });
  // rule 3: clearance
  if (label > clearance) return "above_clearance";
  if (steps)
    steps.push({ ok: true, text: `label ${snap.labelName(label)} within clearance ${snap.labelName(clearance)}` });
  // holds: deny wins only through clearance and holds
  if (req.action.destructive && res.holds > 0) return "on_hold";
  if (isOwner) {
    const full =
      (res.id === "" ? chain.some((r) => r.owner_id === p.id) : res.owner_id === p.id) || viaHands || madeForPerson;
    if (full) return ownerScope(clearance);
    return { ...ownerScope(clearance), level: viaOwner ? "use" : "edit" };
  }
  if (matched === 1) {
    const g = scratch[0]!;
    return {
      level: LEVEL_BY_RANK[max]!,
      rowFilter: g.filter,
      hiddenFields: g.hidden,
      labelCeiling: Math.min(clearance, g.ceiling),
    };
  }
  // several grants: levels max, filters OR (a grant without a filter means all rows), hidden only if hidden by every matching grant
  let rowFilter: Expr | null;
  const filters: Expr[] = [];
  let open = false,
    ceiling = -1;
  for (let i = 0; i < matched; i++) ceiling = Math.max(ceiling, scratch[i]!.ceiling);
  for (let i = 0; i < matched; i++) {
    const f = scratch[i]!.filter;
    if (f === null) {
      open = true;
      break;
    }
    filters.push(f);
  }
  rowFilter = open ? null : { op: "or", args: filters };
  let hidden: readonly string[] = scratch[0]!.hidden;
  for (let i = 1; i < matched && hidden.length; i++) {
    const h = scratch[i]!.hidden;
    hidden = hidden.filter((f) => h.includes(f));
  }
  return { level: LEVEL_BY_RANK[max]!, rowFilter, hiddenFields: hidden, labelCeiling: Math.min(clearance, ceiling) };
}

/**
 * Is the resource shared with this subject itself, acting for nobody, through a grant on the resource or a container above it of one of `types` (never a role's grant on the Space, never a
 * type-wide grant, never owning it)? The grant is held to every condition authorize applies to a grant (rank, start and end, expiry, the ceiling against the effective label with the fields asked
 * for, hidden fields, the row filter), and the subject's clearance must reach the label. Used to tell "this Vault item was shared with this agent" from "this agent can reach every shared item
 * through its role" (host/src/seams/team-vault.ts).
 * NOT AN ALLOW BY ITSELF: it skips holds, the deny and exception rules, the agent-needs-a-person rule and the policies (provider label, Gate). It answers "was this shared with them", nothing more;
 * whatever it gates must still go through authorize (team-vault.ts runs the real vault.use after it).
 */
export function sharedThrough(snap: AccessSnapshot, req: Req, types: readonly string[]): boolean {
  const s = snap.info(req.principal);
  if (!s || s.p.status !== "active" || req.resource.id === null) return false;
  const chain = snap.chain(req.resource.id);
  if (!chain) return false;
  const res = chain[0]!;
  let label = snap.effectiveLabel(req.resource.id);
  if (req.fields)
    for (const f of req.fields) {
      const fl = snap.fieldLabel(res.type, f);
      if (fl > label) label = fl;
    }
  if (label > s.clearance) return false;
  scratch.length = 0;
  sawExpired = false;
  max = 0;
  const need = rankOf(req.action.level);
  for (let i = 0; i < chain.length; i++) {
    if (!types.includes(chain[i]!.type)) continue;
    const l = snap.grantsOn(chain[i]!.id);
    if (l) collect(snap, l, s, need, req, res, label);
  }
  const held = scratch.length > 0;
  scratch.length = 0;
  return held;
}

/**
 * Does the agent hold a live Use grant on this vault item (or its folders) that a person approved for its key request, naming who may use it through the agent (owner ruling,
 * 3 Nov 2026)? Then the person it acts for needs no access of their own here, up to Use. A vault item or folder only, never more than Use, and only the asker unless the approver chose
 * anyone.
 */
function throughAgent(
  snap: AccessSnapshot,
  agent: SubjectInfo,
  req: Req,
  res: ResourceRow,
  chain: readonly ResourceRow[],
): boolean {
  if (res.type !== "vault_item" && res.type !== "vault_folder") return false;
  if (res.id === "" || req.actingFor === undefined || rankOf(req.action.level) > rankOf("use")) return false;
  const need = rankOf(req.action.level),
    now = req.now;
  for (let i = 0; i < chain.length; i++) {
    const list = snap.grantsOn(chain[i]!.id);
    if (!list) continue;
    for (const g of list) {
      const src = g.row.source;
      if (src === undefined || !src.startsWith(THROUGH_AGENT) || !agent.keys.has(g.key) || g.rank < need) continue;
      if (g.exp <= now || now < g.nb || now > g.na) continue;
      const who = src.slice(THROUGH_AGENT.length);
      if (who === THROUGH_ANYONE || who === req.actingFor) return true;
    }
  }
  return false;
}

function intersect(scopes: Scope[]): Scope {
  let level = rankOf(scopes[0]!.level),
    ceiling = scopes[0]!.labelCeiling;
  const filters: Expr[] = [],
    hidden = new Set<string>();
  for (const s of scopes) {
    level = Math.min(level, rankOf(s.level));
    ceiling = Math.min(ceiling, s.labelCeiling);
    if (s.rowFilter) filters.push(s.rowFilter);
    for (const f of s.hiddenFields) hidden.add(f);
  }
  return {
    level: LEVEL_BY_RANK[level]!,
    rowFilter: filters.length === 0 ? null : filters.length === 1 ? filters[0]! : { op: "and", args: filters },
    hiddenFields: [...hidden],
    labelCeiling: ceiling,
  };
}

/** The provider name an outside agent runs under. Vyre cannot see what model is behind it, whatever the client says, so it reads as the strictest provider a policy names unless the policy names it. */
export const OUTSIDE_PROVIDER = "outside";

/** The highest label a policy lets this provider see. An unnamed provider gets the default, and an outside agent never gets more than the least any provider gets. */
export function providerMax(
  p: { allow: Readonly<Record<string, number>>; defaultMax?: number | undefined },
  provider: string,
): number {
  const named = p.allow[provider];
  if (named !== undefined) return named;
  if (provider !== OUTSIDE_PROVIDER) return p.defaultMax ?? Infinity;
  return Math.min(...Object.values(p.allow), p.defaultMax ?? Infinity);
}

/** May this principal share something with Everyone? Only one who manages access: the one rule access.share (assertEveryone) and an agent's birth share both ask. */
export const mayShareWithEveryone = (snap: AccessSnapshot, who: string): boolean =>
  snap.info(who)?.perms.has("access.manage") === true;

/** Rule 4: the policies, asked after access (or after membership alone, which stands in for access and for nothing here). */
function byPolicies(
  snap: AccessSnapshot,
  req: Req,
  kind: SubjectInfo["p"]["kind"],
  name: string,
  label: number,
  scope: Scope | undefined,
  steps: Step[] | null,
): Decision {
  // rule 4: policies, after access
  const pol = snap.policies();
  let obligations: Obligation[] | null = null;
  for (let i = 0; i < pol.length; i++) {
    const p = pol[i]!;
    if (p.kind === "provider_label") {
      if (req.provider && label > providerMax(p, req.provider)) return denied(snap, "provider_label", name, steps);
    } else if (p.kind === "spend") {
      if (p.principalKinds && !p.principalKinds.includes(kind)) continue;
      const used = req.spendMicros?.[p.meter];
      if (used !== undefined && used >= p.limitMicros) return denied(snap, "limit", name, steps);
      (obligations ??= []).push({ type: "spend", meter: p.meter });
    } else if (p.kind === "gate") {
      if (kind === "person" && !p.humanToo) continue; // ordinary human sends skip the Gate
      if (req.approved || !req.cap || !(p.caps.includes(req.cap) || p.caps.includes("*"))) continue;
      (obligations ??= []).push({
        type: "gate",
        act: p.act,
        approver: p.approver,
        checker_must_be_person: p.checker_must_be_person ?? true,
      });
    }
  }
  const held = obligations !== null && obligations.some((o) => o.type === "gate");
  return new DecisionImpl(
    held ? "hold" : "allow",
    held ? "needs_approval" : "ok",
    steps ?? EMPTY_STEPS,
    scope,
    obligations ?? EMPTY_OBL,
  );
}

export function authorize(snap: AccessSnapshot, req: Req): Decision {
  const steps: Step[] | null = req.explain ? [] : null;
  const me = snap.info(req.principal);
  if (!me) return denied(snap, "not_a_member", req.principal, steps);
  const name = me.p.name ?? me.p.id;
  // who else must allow (rule 5: intersection, every subject must allow)
  let others: SubjectInfo[] | null = null;
  const kind = me.p.kind;
  if (kind === "agent") {
    const a = req.actingFor && req.actingFor !== req.principal ? snap.info(req.actingFor) : null;
    // a company's automation can run an agent with no person behind it: enough for a level 'member' action, never for access
    if (!req.memberOnly && a?.p.kind !== "person") return denied(snap, "agent_needs_actor", name, steps);
    // what a company's automation may do stops with its owner, as when it calls for itself
    const o = a?.p.owner ? snap.info(a.p.owner) : null;
    if (!o && (a?.p.owner || a?.p.kind === "svc")) return denied(snap, "not_a_member", name, steps);
    others = a ? (o ? [a, o] : [a]) : null;
  } else {
    if (kind === "svc" || (kind === "actor" && me.p.owner)) {
      // a Service's grants, and an outside actor's, are capped by its owner's, re-checked on every call. A visitor (act_anon) has no owner and no grants to cap.
      const o = me.p.owner ? snap.info(me.p.owner) : null;
      if (!o) return denied(snap, "not_a_member", name, steps);
      others = [o];
    }
    if (req.actingFor && req.actingFor !== req.principal) {
      const a = snap.info(req.actingFor);
      if (!a) return denied(snap, "not_a_member", req.actingFor, steps);
      if (!others) others = [a];
      else if (!others.includes(a)) others.push(a);
    }
  }
  if (req.memberOnly) {
    const off = [me, ...(others ?? [])].find((o) => o.p.status !== "active");
    if (off) return denied(snap, "suspended", off.p.name ?? off.p.id, steps);
    const at = req.resource.id ?? req.resource.parent ?? "";
    return byPolicies(snap, req, kind, name, snap.effectiveLabel(at), undefined, steps);
  }
  // the resource
  const ref = req.resource;
  let res: ResourceRow, chain: readonly ResourceRow[];
  if (ref.id !== null) {
    const c = snap.chain(ref.id);
    if (!c) return denied(snap, "not_found", name, steps);
    chain = c;
    res = c[0]!;
  } else {
    if (!ref.parent) return denied(snap, "bad_input", name, steps);
    const c = snap.chain(ref.parent);
    if (!c) return denied(snap, "not_found", name, steps);
    chain = c;
    res = { id: "", type: ref.type, parent_id: ref.parent, label: c[0]!.label, owner_id: null, holds: 0 };
  }
  // Narrowing (H1): every principal involved, the caller and whoever it acts for, must be through any narrowing on the thing or above it (snap.narrowedOutSubject). An agent is judged by its asker.
  if (snap.hasNarrowers()) {
    const at = ref.id ?? ref.parent!;
    for (const s of [me, ...(others ?? [])])
      if (snap.narrowedOutSubject(at, s.p)) return denied(snap, "no_grant", s.p.name ?? s.p.id, steps);
  }
  // A private agent's folder steers an agent that reaches its person's own things, so only that person, or the agent while it works for them, changes what is in it, whatever a grant says: a level raised
  // later, something shared moved in, a new owner and a share made at the same moment all meet this one rule.
  if (rankOf(req.action.level) >= rankOf("edit")) {
    const home = chain.find((c) => c.agent_home !== undefined);
    if (home && snap.isPrivate(home.agent_home!)) {
      const person = kind === "agent" ? others?.[0] : (others?.[0] ?? me);
      // the server's own services stand for nobody and keep the files in order
      if (person && person.p.id !== home.owner_id) return denied(snap, "no_grant", name, steps);
    }
  }
  // the effective label: the highest of the resource's own and every folder above it (a new child takes its container's), so a Restricted folder covers what is in it
  let label = snap.effectiveLabel(ref.id ?? ref.parent!);
  if (req.fields)
    for (const f of req.fields) {
      const fl = snap.fieldLabel(res.type, f);
      if (fl > label) label = fl;
    }

  // An agent holds only its own role's permissions, never more through its person or a group (ARCH 4.5: agents never hold Owner or Admin, nor what only they carry). Building Journeys,
  // record types or Space Automations takes a role that carries it, given to the agent by a person.
  const first = evalSubject(snap, me, req, res, chain, label, steps);
  // an agent acting for a person may send from whatever that person may send from: on a mailbox or a number, at Use (the level a send asks for, reading stays as it is), the person's access is the ceiling in place of a grant of the agent's own
  // neither stand-in ever reaches above the agent's own clearance: evalSubject says no_grant before it compares the label
  const cleared = kind === "agent" && others !== null && label <= me.clearance && first === "no_grant";
  const sendsAs = cleared && (res.type === "mailbox" || res.type === "number") && res.id !== "" && req.action.level === "use";
  // the folder a person started this chat in (lent.ts): that person's access is the ceiling there in place of a grant of the agent's own
  // and a task that is for its own people, for whichever of them the agent works for
  const inLent = cleared && (lends(snap, me, req, res, chain) || lendsTheirTask(snap, me, req, res, chain));
  const named = cleared && namesKey(snap, me, req, res);
  if (typeof first === "string" && !sendsAs && !inLent && !named) return denied(snap, first, name, steps);
  let scope: Scope = typeof first === "string" ? ownerScope(0) : first;
  // a key approved for this agent's request, for the person it acts for (or for anyone who asks it): that person's own access is not needed, up to Use
  if (others && kind === "agent" && typeof first !== "string" && throughAgent(snap, me, req, res, chain)) {
    if (steps)
      steps.push({ ok: true, text: `${name} may use this for the person it acts for: approved for its key request` });
    others = null;
  }
  if (others) {
    const all: Scope[] = typeof first === "string" ? [] : [first];
    for (const o of others) {
      const r = evalSubject(snap, o, req, res, chain, label, steps);
      if (typeof r === "string") return denied(snap, r, o.p.name ?? o.p.id, steps);
      all.push(r);
    }
    scope = intersect(all);
    // lent, so never more than Edit and never above the agent's own clearance, whatever the person holds
    if (named && rankOf(scope.level) > rankOf("use")) scope = { ...scope, level: "use" };
    if (inLent) scope = { ...scope, level: rankOf(scope.level) > rankOf("edit") ? "edit" : scope.level, labelCeiling: Math.min(scope.labelCeiling, me.clearance) as Scope["labelCeiling"] };
  }
  // what is kept under the helper itself (its own folder) is its own; everything else its makers must reach too
  if (kind === "agent" && !chain.some((r) => r.type === "agent" && r.id === me.p.id)) {
    const makers = makersOf(snap, me.p.id);
    if (!makers) return denied(snap, "no_grant", name, steps);
    for (const m of makers) {
      // what the helper made for a person counts as its maker's own making, so the maker is asked about the same thing
      const theirs = res.made_by === me.p.id ? { ...res, made_by: m.p.id } : res;
      const r = evalSubject(snap, m, req, theirs, chain, label, steps);
      if (typeof r === "string" && !(sendsAs && r === "no_grant")) return denied(snap, r, m.p.name ?? m.p.id, steps);
      if (typeof r !== "string") scope = intersect([scope, r]);
    }
  }
  return byPolicies(snap, req, kind, name, label, scope, steps);
}

/** View as: an admin checks what another person (or agent acting for someone) would get. The viewer needs `access.view_as` and may not look through a higher clearance than their own. Always audited. */
export function viewAs(snap: AccessSnapshot, viewer: string, target: string, req: Omit<Req, "principal">): Decision {
  const v = snap.info(viewer),
    t = snap.info(target);
  if (!v) return denied(snap, "not_a_member", viewer, null);
  if (v.p.status !== "active") return denied(snap, "suspended", v.p.name ?? viewer, null);
  if (!v.perms.has("access.view_as")) return denied(snap, "role_lacks_permission", v.p.name ?? viewer, null);
  if (!t) return denied(snap, "not_a_member", target, null);
  if (t.clearance > v.clearance) return denied(snap, "above_clearance", v.p.name ?? viewer, null);
  const d = authorize(snap, { ...req, principal: target });
  return new DecisionImpl(d.effect, d.reason, d.steps, d.scope, [
    ...d.obligations,
    { type: "audit", class: "view_as" },
  ]);
}

/** The 0.6 contract was async; the kernel conformance suite keeps that shape through this adapter only. */
export const authorizeAsync = (snap: AccessSnapshot, req: Req): Promise<Decision> =>
  Promise.resolve(authorize(snap, req));
