// What a line says when the product did not do what was pressed. The role is named only when that is what the product said.
export function refused(what: string, e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  // A missing license is not a matter of role: the server's own sentence says what to do.
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  if (code === "permission.license_required" && typeof sentence === "string") return `${what} ${sentence}`;
  return typeof code === "string" && code.startsWith("permission.") ? `${what} Your role does not allow that.` : what;
}
