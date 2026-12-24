// Who may see the tables an import fills, settled before a record comes in. The tables that are already there come first, before the import makes anything: one of them may need a person's yes, and then
// nothing has been touched yet. Whatever this changed can be put back when the import stops.
import { refuse } from "../projections.ts";
import type { ConnectorsCtx } from "../projections.ts";

export type SpecAudience = "space" | "added" | "me";
interface Now {
  type: string;
  /** Who it is open to today; absent when that cannot be read. */
  audience?: SpecAudience;
  manage: boolean;
  /** Empty, nothing in Trash and made by the caller: closing it takes nothing away from anybody. */
  spare: boolean;
}
interface Stop {
  type: string;
  code: string;
  message: string;
  taskId?: string;
}

const WORDS = { space: "everyone in the Space", added: "only the people added", me: "only you" } as const;
const resource = (type: string) => ({ type: "record_type", id: type });
const and = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

const stopOf = (type: string, e: unknown): Stop => {
  const err = (e as { error?: { code?: string; message?: string; details?: { taskId?: string } } }).error;
  return {
    type,
    code: err?.code ?? "",
    message: err?.message ?? "the right to choose who it is open to is missing",
    ...(err?.details?.taskId !== undefined ? { taskId: err.details.taskId } : {}),
  };
};

/** What cannot be read counts as different and in use, so it is set (and asked about) rather than skipped. */
async function look(ctx: ConnectorsCtx, type: string): Promise<Now> {
  const out: Now = { type, manage: true, spare: false };
  try {
    const s = (await ctx.call("access.shares_of", { resource: resource(type) })) as {
      audience?: SpecAudience;
      mine?: string;
    };
    if (s.audience !== undefined) out.audience = s.audience;
    out.manage = s.mine === "manage";
    const m = (await ctx.call("schema.map", { type, hops: 1 })) as {
      nodes: { type: string; rowCount: number; trashed?: number; madeBy?: string }[];
    };
    const n = m.nodes.find((x) => x.type === type);
    out.spare = n?.rowCount === 0 && n.trashed === 0 && n.madeBy !== undefined && n.madeBy === ctx.actor;
  } catch (e) {
    ctx.log?.warn("who can see a table could not be read before an import", { type, why: stopOf(type, e).code });
  }
  return out;
}

export interface AudienceStep {
  /** Before anything is made: may the tables this import will make (`makes`) be closed at all, then every table that exists and is not yet as chosen. */
  settle(types: string[], makes: string[]): Promise<void>;
  /** Tables this import just made. */
  close(types: string[]): Promise<void>;
  /** Puts back who could see each table before; answers the tables that could not be. */
  putBack(): Promise<string[]>;
}

/** The rule somebody wrote that asks before this caller changes who sees something, and who can change that rule; undefined when none does. */
async function writtenRule(ctx: ConnectorsCtx): Promise<string | undefined> {
  if (ctx.callerKind !== "agent" || ctx.actor === undefined) return undefined;
  const r = (await ctx.call("gate.effective_rule", {
    principal: { kind: "agent", id: ctx.actor },
    act: "authority",
  })) as { hold: boolean; adminRule: boolean; sources: Record<"space" | "floor" | "agent", string | undefined> };
  if (!r.hold || !r.adminRule) return undefined;
  if (r.sources.floor === "hold") return "The owner's rule for this Space asks a person before an agent changes who can see something. The owner can change that rule";
  if (r.sources.agent === "hold") return "A rule for this agent asks a person before it changes who can see something. An admin can change that rule";
  return "A rule of this Space asks a person before an agent changes who can see something. An admin can change that rule";
}

/** `idem` stays the same when the same import is tried again, `own` is this try's alone. `undo` takes away what the import made so far and answers a sentence about what it could not take away. */
export function audienceStep(
  ctx: ConnectorsCtx,
  want: SpecAudience,
  { idem, own }: { idem: string; own: string },
  undo: () => Promise<string>,
): AudienceStep {
  const changed: Now[] = [];
  const put = (type: string, audience: SpecAudience, key: string) =>
    ctx.call("access.audience_set", { idempotencyKey: key, resource: resource(type), audience });
  // the same try of the same import asks its question once, so the key stays the same; a step that was put back since is answered from memory then, so what it is now is read again
  const set = async (now: Now): Promise<Stop | undefined> => {
    try {
      const key = `${idem}:audience:${now.type}`;
      await put(now.type, want, key);
      if (now.audience !== undefined && now.audience !== want && (await look(ctx, now.type)).audience !== want)
        await put(now.type, want, `${own}:audience:${now.type}`);
      changed.push(now);
      return undefined;
    } catch (e) {
      return stopOf(now.type, e);
    }
  };
  const stopWith = async (stops: Stop[]): Promise<never> => {
    const waiting = stops.flatMap((s) => (s.taskId === undefined ? [] : [s.taskId]));
    const asks = stops.every((s) => s.code === "permission.needs_approval");
    const names = and(stops.map((s) => s.type));
    const next = asks
      ? `That is waiting for a yes. Once it is given, bring this in again.`
      : `That could not be set (${stops.at(-1)!.message}). Ask an admin who can manage ${names} to run this, or to give the assistant that right, then try again.`;
    const left = await undo();
    return refuse(
      ctx,
      "permission.no_grant",
      `Nothing was brought in. ${names} should be open to ${WORDS[want]}. ${next}${left}`,
      waiting.length > 0 ? { waiting } : undefined,
    );
  };
  return {
    async settle(types, makes) {
      // a yes for a table that is not made yet could never be used: the import would take the table away while it waits. So this stops it first, with nobody asked
      const rule = makes.length > 0 && want !== "space" ? await writtenRule(ctx) : undefined;
      if (rule !== undefined)
        refuse(
          ctx,
          "permission.no_grant",
          `Nothing was brought in. ${and(makes)} should be open to ${WORDS[want]}, and an agent may not set that here by itself. ${rule}, or a person can bring this in themselves.`,
          { reason: "written_rule", act: "authority" },
        );
      const found: Now[] = [];
      for (const t of types) found.push(await look(ctx, t));
      const open = found.filter((n) => n.audience !== want || !n.manage);
      // one the caller does not manage is refused whoever says yes, so it comes before any question
      for (const n of open.filter((x) => !x.manage)) {
        const stop = await set(n);
        if (stop) await stopWith([stop]);
      }
      // then those that take something away from people, and only when none of them stopped it the ones nobody uses: each group is asked in one go
      for (const spare of [false, true]) {
        const stops: Stop[] = [];
        for (const n of open.filter((x) => x.manage && x.spare === spare)) {
          const stop = await set(n);
          if (stop) stops.push(stop);
        }
        if (stops.length > 0) await stopWith(stops);
      }
    },
    async close(types) {
      for (const type of types) {
        const stop = await set({ type, audience: "space", manage: true, spare: true });
        if (stop) await stopWith([stop]);
        // a table made here goes away with the undo, so there is nothing to put back
        changed.pop();
      }
    },
    async putBack() {
      const left: string[] = [];
      for (const n of changed.splice(0).reverse()) {
        if (n.audience === undefined) {
          left.push(n.type);
          continue;
        }
        try {
          await put(n.type, n.audience, `${own}:audience-back:${n.type}`);
        } catch (e) {
          ctx.log?.warn("a table stayed as the import set it", { type: n.type, why: stopOf(n.type, e).code });
          left.push(n.type);
        }
      }
      return left;
    },
  };
}

export const stillOpenTo = (types: string[], want: SpecAudience): string =>
  types.length === 0
    ? ""
    : ` ${and(types)} ${types.length === 1 ? "is" : "are"} still open to ${WORDS[want]}: an admin can change that back.`;
