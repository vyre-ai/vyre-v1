// The door's gate rule (K6, DESIGN-kernel 0.3): the gate is on the effect, not the tool. A capability whose effects leave the Space must declare a gate act, or `none` with a reason.
// Pure and structural, so the kernel needs no other ring's types: the host's capability definition satisfies it.

/**
 * What a cleared Gate settles for the calls its handler makes: the act, and for authority the act and the scope together, so an approved `authority`/`money` parent never clears an
 * `authority`/`agents` child. A call whose scope is `code` is never cleared for a nested call at all (code is never covered by a rule either). null: this gate clears nothing nested.
 */
export function clearKey(g: { act: string; scope?: string | undefined } | undefined): string | null {
  if (!g || g.act === "none") return null;
  if (g.act !== "authority") return g.act;
  return g.scope === undefined || g.scope === "code" ? null : `authority:${g.scope}`;
}

export interface GateDeclared {
  effects: string;
  gate?: { act?: string; reason?: string } | undefined;
}

/** Null when the declaration is complete; otherwise the plain reason it is not. */
export function gateMissing(c: GateDeclared): string | null {
  if (c.effects !== "outward") return null;
  const g = c.gate;
  if (!g || typeof g.act !== "string" || g.act === "") return "it leaves the Space, so it must declare a gate act, or `none` with a reason";
  if (g.act === "none" && (typeof g.reason !== "string" || g.reason.trim() === "")) return "a gate of `none` needs a reason";
  return null;
}
