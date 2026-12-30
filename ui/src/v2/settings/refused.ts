import { stepsOf, withStep } from "../../../../lib/words/next-step.ts";

// the refusals an admin can lift: any other (a team-only thing, an approval, a limit, a hold) is not answered with whom to ask
const BY_ROLE: ReadonlySet<string> = new Set(["permission.role_lacks_permission", "permission.no_grant", "permission.above_clearance"]);

// What a line says when the product did not do what was pressed. The role is named only when that is what the product said.
export function refused(what: string, e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  // A missing license is not a matter of role: the server's own sentence says what to do.
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  const isPermission = typeof code === "string" && code.startsWith("permission.");
  const offered = stepsOf(e).some((s) => s.kind === "ask_access" || s.kind === "contact_admin");
  if (typeof sentence === "string" && sentence.trim() !== "" && (!isPermission || code === "permission.license_required")) {
    const clean = sentence.trim();
    const said = `${what} ${/[.!?]$/.test(clean) ? clean : `${clean}.`}`;
    return withStep(said, e);
  }
  if (!isPermission) return withStep(what, e);
  // only a refusal by role is answered with whom to ask: the owner is never refused by role
  const who = offered && BY_ROLE.has(String(code)) ? " Ask an admin for access." : "";
  return withStep(`${what} Your role does not allow that.${who}`, e);
}

/** A taken name has one way out, and the box to type another is right there. */
export function taken(said: string, e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code !== "validation.duplicate" || !/\bname\b/.test(said)) return said;
  return `${/[.!?]$/.test(said) ? said : `${said}.`} Pick another name.`;
}
