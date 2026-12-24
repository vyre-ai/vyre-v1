// When the general Share action, called by an agent, asks its person first. Giving somebody access they did not have always asks, whatever the thing is and whoever gets it.
// Two kinds of call do not: one that gives nobody anything new, and a step of something a person already said yes to (gate-nesting.ts FOLLOWS). What can not be read asks.
import { levelIncludes } from "../../../packages/contracts/src/levels.ts";
import { canonical } from "../../../kernel/src/seal/index.ts";
import type { Level, ResourceType } from "../../../packages/contracts/src/types.ts";
import type { CtxSeed } from "../invoke.ts";

type Seed = Pick<CtxSeed, "principal" | "actingFor" | "thread"> & { callerCap?: string | undefined; callerModule?: string | undefined };
type Call = (cap: string, input: unknown) => Promise<unknown>;
type Row = Record<string, unknown>;

const rec = (v: unknown): Row => (v !== null && typeof v === "object" ? (v as Row) : {});
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(rec) : []);
const VAULT: ReadonlySet<unknown> = new Set(["vault_item", "vault_folder"]);
const FOLDER_OF_RECORD = "projfolder:";

export function shareAsks(call: Call, held: (seed: Seed) => boolean, callAs?: (cap: string, input: unknown, person: string) => Promise<unknown>, upFrom: (thread: string) => string[] = (t) => [t]): (input: unknown, seed: Seed) => Promise<boolean> {
  return async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    const resource = rec(i.resource);
    const subject = rec(i.subject);
    // a Vault key is a way in to whatever it opens
    if (VAULT.has(resource.type)) return true;
    const same = (s: unknown): boolean => rec(s).kind === subject.kind && rec(s).id === subject.id;
    const covers = (g: Row): boolean => same(g.subject) && levelIncludes(resource.type as ResourceType, g.level as Level, i.level as Level);

    // the person it works for: nobody can be given more than the caller holds, and the caller never holds more than that person
    if (seed.actingFor !== undefined && subject.kind === "person" && subject.id === seed.actingFor) return false;
    // an agent keeping its own hold on something, as a step of another action; never as its own call
    if (seed.callerCap !== undefined && seed.principal.kind === "agent" && subject.kind === "agent" && subject.id === seed.principal.id) return false;

    // the lead and helper agents of a goal get the folder of that goal; people in it are asked about
    const source = typeof i.source === "string" ? i.source : undefined;
    if (seed.callerModule === "goals" && source?.startsWith("goal:") && resource.type === "folder" && subject.kind === "agent") return false;

    // a helper made for the chat's own project gets into it: making it was the question, asked or let through (gate-hook.ts forHelper). A helper pointed at any other project asks, and so does one from a chat that read a stranger's words: it stays, with its brief.
    // The handler shares only with a helper of that project (modules/projects/handlers/teammates.ts); nothing can look the helper up from here, it is not yet anybody's to see
    if (seed.callerCap === "projects.teammates.create" && seed.callerModule === "projects" && source?.startsWith("project:") && subject.kind === "agent" && seed.thread !== undefined) {
      // read as the person it works for: their chat may be nobody else's to see
      const asked = { threadId: seed.thread };
      const got = rec(rec(seed.actingFor !== undefined && callAs ? await callAs("threads.get", asked, seed.actingFor) : await call("threads.get", asked)).thread);
      if (got.scopeType === "project" && source === `project:${String(got.scopeId)}`) {
        const outside = rec(await call("gate.text.outside", { ids: upFrom(seed.thread) })).outside;
        if (Array.isArray(outside) && outside.length === 0) return false;
      }
    }

    // the folder of a record is opened to whom the record is open to already
    if (seed.callerModule === "projects" && source?.startsWith(FOLDER_OF_RECORD) && resource.type === "folder") {
      const shares = list(rec(await call("access.shares_of", { resource: { type: "record", id: source.slice(FOLDER_OF_RECORD.length) } })).shares);
      if (shares.some((s) => covers(rec(s.grant)))) return false;
    }

    if (i.export === true || i.reshare === true) return true;
    // they have it already, for as long and on the same terms: a grant of another source can end sooner, so it does not count
    const grants = list(rec(await call("access.grants.list", { resource, subject, limit: 500 })).grants);
    const terms = canonical(rec(i.conditions));
    return !grants.some((g) => covers(g) && (g.source === undefined || g.source === source) && canonical(rec(g.conditions)) === terms);
  };
}
