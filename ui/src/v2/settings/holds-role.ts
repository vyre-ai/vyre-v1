// identity.whoami names a built-in role as `rol_owner` in its schema, but a claimed owner really gets `Owner`. Every form counts.
export function holdsRole(roles: readonly string[] | undefined, ...names: readonly string[]): boolean {
  return (roles ?? []).some((r) => names.includes(r.toLowerCase().replace(/^rol_/, "")));
}
