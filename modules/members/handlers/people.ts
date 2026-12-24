// members.list: the people I can see in this Space, for the shell's account sheet and its people picker. It is access.principals.list asked as the caller with the kind fixed at person, so what it
// answers is scoped by reach in one place: a member sees the Space's people, a guest sees only themselves and whoever shares a channel with them. It shows who a person is, never how they sign in.
import { raise } from "../projections.ts";
import type { MembersCtx } from "../projections.ts";

type Principal = { id?: string; name?: string; title?: string; status?: string; roles?: string[] };
const DEFAULT_LIMIT = 100;

export async function list(
  ctx: MembersCtx,
  input: { q?: string; status?: "invited" | "active" | "suspended"; cursor?: string; limit?: number },
) {
  if (!ctx.call) raise(ctx.trace.traceId, "internal.unavailable", "People are not available just now.");
  const out = (await ctx.call("access.principals.list", {
    kind: "person",
    status: input.status ?? "active",
    ...(input.q ? { q: input.q } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    limit: input.limit ?? DEFAULT_LIMIT,
  })) as { principals?: Principal[]; total?: number; next?: string } | null;
  const people = (out?.principals ?? [])
    .filter((p): p is Principal & { id: string; name: string } => typeof p.id === "string" && typeof p.name === "string")
    .map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.title ? { title: p.title } : {}),
      status: (p.status ?? "active") as "invited" | "active" | "suspended",
      roles: p.roles ?? [],
    }));
  return { people, ...(out?.total !== undefined ? { total: out.total } : {}), ...(out?.next ? { next: out.next } : {}) };
}
