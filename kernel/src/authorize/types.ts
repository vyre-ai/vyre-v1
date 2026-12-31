// Authorize types (ARCH 4.5, 4.5.1). The 0.6 shapes live on only as the deliberate changes in the 4.5.1 table: effect 'ask' is 'hold', the decision is synchronous, a grant has a level and no action list.
export type Level = "view" | "use" | "edit" | "manage";
export const LEVEL_RANK: Readonly<Record<Level, number>> = Object.freeze({ view: 1, use: 2, edit: 3, manage: 4 });
export const rankOf = (l: Level): number => LEVEL_RANK[l];
export const LEVEL_BY_RANK: readonly Level[] = Object.freeze(["view", "view", "use", "edit", "manage"] as Level[]);

/** 0.6 codes kept (4.5.1), plus the five the v1 rules add, plus `agent_needs_actor` for an agent call with nobody to act for. */
export type ReasonCode =
  | "ok"
  | "no_grant"
  | "expired"
  | "wrong_space"
  | "needs_approval"
  | "limit"
  | "not_a_member"
  | "revoked"
  | "unknown_action"
  | "bad_input"
  | "not_found"
  | "not_contained"
  | "role_lacks_permission"
  | "above_clearance"
  | "on_hold"
  | "suspended"
  | "provider_label"
  | "agent_needs_actor";

export type PrincipalKind = "person" | "agent" | "svc";
/** Who asks a chat whether they may read it (AccessSnapshot.chatOpenTo). */
export interface ChatAsker {
  readonly id: string;
  readonly kind: PrincipalKind;
  /** the person an agent asks for */
  readonly actingFor?: string | undefined;
  readonly now: number;
}
export interface PrincipalRow {
  id: string;
  kind: PrincipalKind;
  owner?: string | null;
  status: "active" | "suspended" | "removed";
  name?: string;
  /** An agent that is its person's own Assistant (not a Space agent, not an outside agent): it is their hands on what they own (owner ruling 4 Nov 2026). Set from agent.privacy_set. */
  assistant?: boolean;
}
export interface RoleRow {
  id: string;
  clearance: number;
  perms: readonly string[];
  name?: string;
  assignableToAgents?: boolean;
}
export interface GroupMemberRow {
  group: string;
  member: string;
}
/** `holder` is a person, an agent, a svc or a group id. */
export interface PrincipalRoleRow {
  holder: string;
  role: string;
}

/** Row-filter expressions: the subset that compiles to SQL (ARCH 4.5 "Scope compilation"). */
export type Expr =
  | { op: "eq" | "ne" | "lt" | "lte" | "gt" | "gte"; field: string; value: string | number | boolean | null }
  | { op: "in"; field: string; values: readonly (string | number)[] }
  | { op: "owner_me" }
  | { op: "and" | "or"; args: readonly Expr[] };

export interface Conditions {
  /** Maximum resource/field classification this grant permits. */
  labelCeiling?: number | undefined;
  rowFilter?: Expr | undefined;
  hiddenFields?: readonly string[] | undefined;
  notBefore?: number | undefined;
  notAfter?: number | undefined;
  /** The grant also carries the export right (records.export) for what it reaches; the role permission is not needed. */
  export?: boolean | undefined;
  /** The holder may share what the grant reaches with others, up to their own level, without holding Manage. */
  reshare?: boolean | undefined;
  /**
   * Narrowing (DESIGN-threads-data H1, KERNEL law 2: a child can only narrow). Set on a grant whose resource is a child thing: the grant gives nobody access. Whoever reaches the thing, or anything in it,
   * through a grant above must also be in `only` (a person; an agent's asker counts), or own the thing. It can never widen past what the parent gives. Removing it restores the parent's reach.
   */
  narrower?: { only: readonly string[] } | undefined;
}
export type SubjectKind = "actor" | "role" | "group";
/** No `effect` column: there are no explicit deny grants (ARCH 4.5). `resource_id` null means type-wide. */
export interface GrantRow {
  id: string;
  subject_kind: SubjectKind;
  subject_id: string;
  resource_type: string;
  resource_id: string | null;
  level: Level;
  conditions?: Conditions | undefined;
  expires_at?: number | null | undefined;
  by?: string | undefined;
  /** Where the grant came from ('project:prj_...', 'through-agent:...'). Only a key approved for an agent's request reads it here (THROUGH_AGENT). */
  source?: string | undefined;
  /**
   * A permission exception (owner, 3 Nov 2026): this person or group differs from their role on these permission keys. It is never a grant on a resource: it reaches no chain and only
   * changes which permissions the subject holds (SubjectInfo.perms). A person's own exception beats a group's, which beats the role; among peers Allow wins; the Owner is never restricted.
   */
  exception?:
    | {
        readonly perms: readonly string[];
        readonly effect: "allow" | "deny" | "own" | "ask";
        /** effect own: these keys are allowed, the rest of `perms` refused (Own only) */ readonly own?:
          | readonly string[]
          | undefined;
      }
    | undefined;
}

export { THROUGH_AGENT, THROUGH_ANYONE } from "../../../lib/through-agent.ts";
export interface ResourceRow {
  id: string;
  type: string;
  parent_id: string | null;
  label: number;
  owner_id: string | null;
  holds: number;
  /** Set when the access module cut this resource off from its container (Only people added, Only me): the container it came from. Grants above it no longer reach it. */
  home?: string | undefined;
  /** Anyone who can view this resource may also export it (the Who can export setting on a record type). */
  export_viewers?: boolean | undefined;
  /**
   * The agent that made this resource for the person who owns it (made for me, usable by the maker: owner rule, 14 Nov 2026). Set once, by the host's registrar, when an agent acting for a person
   * brings the thing into being. That same agent, acting for that same person, holds the person's own level on it (authorize: madeForPerson), and nobody else gains anything from it.
   */
  made_by?: string | undefined;
  /** The person it was made for when `made_by` was stamped. The made-for-me level holds only while the owner is still that person (a transfer ends it). */
  made_for?: string | undefined;
  /** A calendar connected to an outside provider (Google, Outlook): the made-for-me private-root rule does not reach it. */
  outside?: boolean | undefined;
  /** An agent's own folder that is off the tree: the agent whose folder it is. Who was given that agent may use the folder, asked each time, so nothing here can get old (host/src/gateway/agent-homes.ts). */
  agent_home?: string | undefined;
  /** Its folder is its person's and the agent's only, whoever holds a grant on the agent (an Assistant, a connected app, a chat nothing took in). */
  agent_shut?: boolean | undefined;
  /** A task that is for its own people (host/src/gateway/task-alone.ts). Set only there: a request card also lies under nothing, and must not be taken for one. */
  own_people?: boolean | undefined;
}

export type Policy =
  | { key: string; kind: "provider_label"; allow: Readonly<Record<string, number>>; defaultMax?: number | undefined }
  | {
      key: string;
      kind: "spend";
      meter: string;
      limitMicros: number;
      principalKinds?: readonly PrincipalKind[] | undefined;
    }
  | {
      key: string;
      kind: "gate";
      act: string;
      approver: string;
      caps: readonly string[];
      humanToo?: boolean | undefined;
      checker_must_be_person?: boolean | undefined;
    };

export interface ResourceRef {
  type: string;
  id: string | null;
  /** for create: the container the new thing goes into */ parent?: string | undefined;
}
export type RowCtx = Readonly<Record<string, unknown>>;

export interface Req {
  principal: string;
  actingFor?: string | undefined;
  /** A folder a person put the agent's chat in: inside it the agent needs no grant of its own, and has at most what that person has, up to Edit. Set only by the door. */
  lent?: string | undefined;
  /** Keys (Vault item ids) the person this agent acts for named to it in this chat. Set by the door only. */
  named?: readonly string[] | undefined;
  /** direct: only a grant on the resource itself (or owning it) counts, not one on a container or the Space (was this person given Edit on this automation?) */
  action: { perm: string | null; level: Level; destructive?: boolean | undefined; direct?: boolean | undefined };
  resource: ResourceRef;
  fields?: readonly string[] | undefined;
  row?: RowCtx | undefined;
  provider?: string | undefined;
  cap?: string | undefined;
  input?: unknown;
  /** spend so far plus this call, in micros, for the spend meters; the gateway reads it from the meter */
  spendMicros?: Readonly<Record<string, number>> | undefined;
  /** the gateway verified an approval token for this exact payload hash; a Gate then lets the call through */
  approved?: boolean | undefined;
  /** the caller's membership is all the access the action needs (level 'member'): no grant is looked for, but everyone must be active and the policies still apply */
  memberOnly?: boolean | undefined;
  /** the server itself opens this key for something the agent may already use (its AI account, a connected app); the agent never gets it. Set by the gateway only, never from a caller's input */
  serverTakes?: boolean | undefined;
  /** the share rules are working out what the caller holds, for a share that is asked of a person: it opens nothing */
  asksToShare?: boolean | undefined;
  /** build the plain-words trace for the Access checker (a deny always carries its failing step) */
  explain?: boolean | undefined;
  now: number;
}

export interface Step {
  ok: boolean;
  text: string;
}
export interface Scope {
  level: Level;
  rowFilter: Expr | null;
  hiddenFields: readonly string[];
  labelCeiling: number;
}
export type Obligation =
  | { type: "gate"; act: string; approver: string; checker_must_be_person: boolean }
  | { type: "spend"; meter: string }
  | { type: "audit"; class: string };

export interface Decision {
  readonly effect: "allow" | "deny" | "hold";
  readonly reason: ReasonCode;
  readonly steps: readonly Step[];
  readonly scope: Scope | undefined;
  readonly obligations: readonly Obligation[];
  /** `dec_<uuid>`, minted on first read so the hot path allocates no id it never uses */
  readonly decisionId: string;
}
