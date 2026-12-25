// A person's name, asked of access, for a line the server writes about them.
import type { ChatCtx } from "../projections.ts";

export type Call = (cap: string, input: unknown) => Promise<unknown>;
export const callOf =
  (ctx: ChatCtx): Call =>
  (cap, input) =>
    ctx.call ? ctx.call(cap, input) : Promise.reject(new Error("no calls here"));

export async function personBy(call: Call, id: string): Promise<{ name: string; status: string } | null> {
  try {
    const p = (
      (await call("access.principals.get", { principal: { kind: "person", id } })) as {
        principal?: { name?: string; status?: string; kind?: string };
      } | null
    )?.principal;
    return p && (p.kind === undefined || p.kind === "person")
      ? { name: p.name || "A teammate", status: p.status ?? "active" }
      : null;
  } catch {
    return null;
  }
}
export const person = (ctx: ChatCtx, id: string): Promise<{ name: string; status: string } | null> => personBy(callOf(ctx), id);
