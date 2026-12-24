// What a line says when the product did not do what was pressed. The role is named only when that is what the product said.
export function refused(what: string, e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("permission.") ? `${what} Your role does not allow that.` : what;
}
