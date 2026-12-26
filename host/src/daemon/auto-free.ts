// What an agent does by itself in Auto and Never ask, although the capability's own Gate would hold it: a closed list, so a capability that is not here keeps asking.
// Two kinds. What the agent does itself (depth 0): it stays in the Space and can be put back, or a person still has to act on the card it shows. And a follow-up step Vyre makes to finish what the agent was
// already let do: only from that one capability of that one module, and only with the exact input it makes, so a new field in it asks again.
// This file only reads the call. The Gate hook asks it last, and only for an agent working for a person, with no rule somebody wrote and no outside words in the chat (gate-hook.ts; one step, onlyHides, may pass those). What it cannot read, it does not free.
import { isPolicyFile, isSkillFile } from "../../../lib/policy-files.ts";
import type { CtxSeed } from "../invoke.ts";

type Row = Record<string, unknown>;
type Seed = Pick<
  CtxSeed,
  "principal" | "actingFor" | "thread" | "step" | "depth" | "chatMode" | "callerCap" | "callerModule" | "approvedBy"
>;
/** A read as one person: what they may see. */
export type AsPerson = (cap: string, input: unknown, person: string) => Promise<unknown>;

const rec = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const only = (i: Row, keys: readonly string[]): boolean =>
  Object.keys(i).every((k) => i[k] === undefined || keys.includes(k));

/** The agent, working for a person in a chat of theirs, by itself: never an automation's step. */
export const worksForPerson = (seed: Seed): boolean =>
  (seed.chatMode === "auto" || seed.chatMode === "never") && forPerson(seed);
const forPerson = (seed: Seed): boolean =>
  seed.principal.kind === "agent" &&
  seed.actingFor?.startsWith("usr_") === true &&
  typeof seed.thread === "string" &&
  seed.step === undefined;

type Test = (input: Row, seed: Seed, as: AsPerson | undefined) => boolean | Promise<boolean>;

/** Done by the agent itself. Every delete here has a restore. A form and a site have none, so they are not here. */
const DIRECT: ReadonlyMap<string, Test> = new Map<string, Test>([
  // it only shows the person a card: typing the key into it is their yes. For an app that is not on Vyre's list the card is free only when a person published its address; one an agent published asks first
  [
    "vault.connect",
    async (i, seed, as) => {
      if (!only(i, ["service", "reason", "idempotencyKey"])) return false;
      const got = rec(await as?.("connectors.for_service", { service: i.service }, seed.actingFor!));
      const app = rec(got.connector);
      if (typeof app.addedBy === "string") return app.addedBy.startsWith("usr_");
      return app.builtin === true;
    },
  ],
  // an empty folder opens nothing; who may make a shared one is the Vault's own check
  ["vault.folders.create", (i) => only(i, ["name", "parentId", "scope", "idempotencyKey"])],
  // a name and a topic, never who can see the channel
  ["channels.update", (i) => only(i, ["channelId", "name", "topic", "idempotencyKey"])],
  // a new key in the person's own Mine, which only they and work done for them can use. A shared folder, and a key with hosts or other settings of its own, asks
  [
    "vault.item.put",
    async (i, seed, as) => {
      if (!only(i, ["folderId", "name", "kind", "fields", "idempotencyKey"]) || typeof i.folderId !== "string")
        return false;
      const mine = rec(await as?.("vault.folders.list", { scope: "mine" }, seed.actingFor!)).folders;
      const f = Array.isArray(mine) ? mine.map(rec).find((x) => x.id === i.folderId) : undefined;
      return f?.scope === "mine" && f.owner === seed.actingFor;
    },
  ],
  ["channels.archive", () => true],
  ["records.delete", () => true],
  ["automations.delete", () => true],
  // a file that carries an agent's limits, tools or a skill is a rule, not a document
  [
    "files.delete",
    async (i, seed, as) => {
      const name = rec(rec(await as?.("files.get", { fileId: i.fileId }, seed.actingFor!)).file).name;
      return typeof name === "string" && name !== "" && !isPolicyFile(name) && !isSkillFile(name);
    },
  ],
]);

/** The ones on the list above that put something in the Trash. After many in one job the agent asks once for the rest (modules/gate/handlers/many.ts). */
const BINS: ReadonlySet<string> = new Set(["records.delete", "automations.delete", "files.delete", "channels.archive"]);
export function binOf(
  cap: string,
  input: unknown,
  seed: Seed,
  chain: (thread: string) => string[],
): { person: string; threadId: string; from: string; target: string } | null {
  if (seed.depth || !BINS.has(cap) || !seed.thread || !seed.actingFor) return null;
  const type = rec(input).type;
  return {
    person: seed.actingFor,
    // the topmost chat, so helpers count with the one who started them
    threadId: chain(seed.thread).at(-1) ?? seed.thread,
    from: seed.thread,
    target: cap === "records.delete" && typeof type === "string" ? `${cap}:${type}` : cap,
  };
}

const CLOSES_NEW_TABLE = "access.audience_set < connectors/sync_specs.apply";

/** Made by Vyre to finish a call the agent was let do. The key is the capability, then the module and capability whose handler makes it. */
const FOLLOW_UPS: ReadonlyMap<string, Test> = new Map<string, Test>([
  // the wake of the agent's own routine
  [
    "scheduler.schedule < agents/agents.routine.save",
    (i, seed) => {
      const id = rec(i.owner).id;
      return (
        only(i, [
          "owner",
          "cap",
          "input",
          "when",
          "kind",
          "person",
          "agentId",
          "ifMissed",
          "maxAttempts",
          "idempotencyKey",
        ]) &&
        i.cap === "agents.routine.fire" &&
        i.kind === "routine" &&
        rec(i.owner).kind === "agent_routine" &&
        typeof id === "string" &&
        rec(i.input).routineId === id &&
        only(rec(i.input), ["routineId"]) &&
        i.agentId === seed.principal.id &&
        i.person === seed.actingFor
      );
    },
  ],
  // a new project's own chat, with nobody in it but the person, the agent that made it and the person's Assistant
  [
    "channels.create < projects/projects.create",
    async (i, seed, as) => {
      const people = i.memberIds ?? [];
      const agents = i.agentIds ?? [];
      if (i.visibility !== "invite" || !Array.isArray(people) || !Array.isArray(agents)) return false;
      if (
        !only(i, [
          "name",
          "visibility",
          "recordId",
          "folderId",
          "memberIds",
          "agentIds",
          "leadAgentId",
          "idempotencyKey",
        ])
      )
        return false;
      if (people.some((p) => p !== seed.actingFor)) return false;
      const others = [...agents, ...(i.leadAgentId === undefined ? [] : [i.leadAgentId])].filter(
        (a) => a !== seed.principal.id,
      );
      if (others.length === 0) return true;
      const own = rec(await as?.("agents.assistant_of", { personId: seed.actingFor }, seed.actingFor!)).agentId;
      return typeof own === "string" && others.every((a) => a === own);
    },
  ],
  // a new project's own folder takes the access of the project's own page, whoever that lets in; it names nobody
  [
    "access.audience_set < projects/projects.create",
    (i) => {
      const r = rec(i.resource);
      return (
        only(i, ["resource", "follows"]) &&
        only(r, ["type", "id"]) &&
        r.type === "folder" &&
        String(r.id).startsWith("fld_") &&
        String(i.follows).startsWith("rec_")
      );
    },
  ],
  // tables made from another app's data are closed to the people the person chose, before a record comes in. Only closing, and only a table this agent made, with nothing in it or in Trash, that is open to the
  // whole Space: closing one that people use takes it away from them
  [
    CLOSES_NEW_TABLE,
    async (i, seed, as) => {
      const r = rec(i.resource);
      if (!only(i, ["resource", "audience", "idempotencyKey"]) || !only(r, ["type", "id"])) return false;
      if (r.type !== "record_type" || (i.audience !== "added" && i.audience !== "me")) return false;
      const { nodes } = rec(await as?.("schema.map", { type: r.id, hops: 1 }, seed.actingFor!));
      const table = rec((nodes as { type?: unknown }[]).find((n) => n.type === r.id));
      const now = rec(await as?.("access.shares_of", { resource: r }, seed.actingFor!)).audience;
      return table.rowCount === 0 && table.trashed === 0 && table.madeBy === seed.principal.id && now === "space";
    },
  ],
  // a crew's helper: a name and what it is for, made for this very chat; no computer, no tools, limits or model of its own
  ["agents.create < engine/engine.crew.start", (i, seed) => i.threadId === seed.thread && helper(i, "threadId")],
  [
    "projects.teammates.create < engine/engine.crew.start",
    (i) => i.role === "member" && only(i, ["projectId", "name", "role", "brief", "idempotencyKey"]),
  ],
]);
const helper = (i: Row, home: "projectId" | "threadId"): boolean =>
  i.computer === false && typeof i[home] === "string" && only(i, ["name", "role", "computer", home, "idempotencyKey"]);

/**
 * The one step on the list that outside words in the chat do not stop. An import always reads the other app's records first, so they are always there. The step can only hide a table with nothing in it,
 * and asking would undo the import before the yes comes. Only for a call freeInAuto has let through.
 */
export const onlyHides = (cap: string, seed: Seed): boolean =>
  `${cap} < ${seed.callerModule ?? ""}/${seed.callerCap ?? ""}` === CLOSES_NEW_TABLE;

/** The steps Vyre makes to finish what a person said yes to: one helper's start (engine.crew.start), one teammate (projects.teammates.create), or one project with its own chat and folder (projects.create). */
const FINISHES_YES: ReadonlySet<string> = new Set([
  "agents.create < engine/engine.crew.start",
  "projects.teammates.create < engine/engine.crew.start",
  "agents.create < projects/projects.teammates.create",
  "channels.create < projects/projects.create",
  "access.audience_set < projects/projects.create",
]);
/**
 * The person the agent works for read what the helper or the project is for and said yes. A second question for a step of it would stop it half way and leave the first question unanswerable. The words of that yes stand, so
 * outside words in the chat do not take it back. Only for a call freeInAuto has let through.
 */
export const yesCoversStep = (cap: string, seed: Seed): boolean =>
  seed.approvedBy !== undefined &&
  seed.approvedBy === seed.actingFor &&
  FINISHES_YES.has(`${cap} < ${seed.callerModule ?? ""}/${seed.callerCap ?? ""}`);

/** For an agent this call (but never carry) only takes an automation's standing approvals away (modules/gate/handlers/grants.ts), so asking a person protects nothing. */
const TAKES_AWAY = "gate.grants.set";

export async function freeInAuto(cap: string, input: unknown, seed: Seed, as?: AsPerson): Promise<boolean> {
  // in Ask first the person was asked about the whole import, tables and who sees them included. Their yes covers this step of it: a second question would undo what they said yes to
  const saidYes =
    yesCoversStep(cap, seed) || (onlyHides(cap, seed) && (seed.chatMode === "ask" || seed.approvedBy === seed.actingFor));
  if (!worksForPerson(seed) && !(saidYes && forPerson(seed))) return false;
  const i = rec(input);
  try {
    if (!seed.depth) return (await DIRECT.get(cap)?.(i, seed, as)) === true;
    if (cap === TAKES_AWAY) return seed.callerModule === "automations" && i["press"] !== "carry";
    const from = `${seed.callerModule ?? ""}/${seed.callerCap ?? ""}`;
    // the agent of a teammate is made one step further down, by the call above
    if (cap === "agents.create" && from === "projects/projects.teammates.create") return helper(i, "projectId");
    return (await FOLLOW_UPS.get(`${cap} < ${from}`)?.(i, seed, as)) === true;
  } catch {
    return false; // what cannot be read asks a person
  }
}
