// Who is active in this Space, asked before anybody is let into a chat or channel.
import { raise } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

/** Those who are still active. Somebody suspended or gone stays in the old thread and must not stop the others; the door lets no such person in. Any other answer than "gone" stops the call. */
export async function stillHere(ctx: ChatCtx, people: readonly string[]): Promise<string[]> {
  const asked = await Promise.all(
    people.map(async (id) => {
      try {
        const r = (await ctx.call!("access.principals.get", { principal: { kind: "person", id } })) as { principal?: { status?: string } };
        return (r.principal?.status ?? "active") === "active";
      } catch (e) {
        if ((e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found") return false;
        throw e;
      }
    }),
  );
  return people.filter((_, i) => asked[i]);
}

/** Of these people, those nobody makes a chat with or adds to one: suspended, removed, or never here. */
export async function notHere(ctx: ChatCtx, people: readonly string[]): Promise<string[]> {
  if (people.length === 0) return [];
  if (!ctx.call) raise(ctx, "internal.unavailable", "Who is active here cannot be checked just now. Try again in a moment.");
  const here = await stillHere(ctx, people);
  return people.filter((p) => !here.includes(p));
}

/** Only people who can read a chat or channel are let into it. */
export function refuseGone(ctx: ChatCtx, gone: readonly string[]): void {
  if (gone.length > 0) raise(ctx, "validation.bad_input", "Someone you picked is not active here. Pick people who are.", { people: gone });
}
