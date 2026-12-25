// Whose agent a held request would make, when it is not the person who is asked. A card without this line would let somebody hand an agent to a colleague, or to the one who asked, without seeing it.
import { visibleText } from "../../lib/visible-text.ts";
import type { GateCtx, Hold } from "./projections.ts";
import { laterOf } from "./later.ts";

type Who = { principal: { kind: string; id: string }; actingFor?: string | undefined } & Partial<Pick<Hold, "approver">>;
type Named = { principal?: { name?: unknown; owner?: unknown } } | null;

export async function ownerLine(ctx: GateCtx, capName: string, input: unknown, who: Who | undefined): Promise<string> {
  const later = laterOf(capName, input);
  if ((later?.cap ?? capName) !== "agents.create" || !who) return "";
  const read = async (kind: string, id: string): Promise<Named> => {
    try {
      return (await ctx.call?.("access.principals.get", { principal: { kind, id } })) as Named;
    } catch {
      return null; // no name: the line below says so instead of staying away
    }
  };
  const given = ((later ? later.input : input) as { ownerId?: unknown } | null)?.ownerId;
  const p = who.principal;
  // the same order as agents.create: the owner the call names, else the person it is made for
  const owner = given ?? who.actingFor ?? (p.kind === "person" ? p.id : (await read(p.kind, p.id))?.principal?.owner);
  if (who.approver?.kind === "person" && who.approver.id === owner) return "";
  const name = typeof owner === "string" ? (await read("person", owner))?.principal?.name : undefined;
  return `The new agent will belong to ${typeof name === "string" && name.trim() ? visibleText(name.trim(), 60) : "somebody Vyre can not name"}.`;
}
