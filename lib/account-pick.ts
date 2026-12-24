// Who picked an AI account for a chat or an agent. A person's own paid key pays without a question only when that same person picked it (engine/switch-on-limit.ts), so the pick is kept with the account it was made for.
interface Picker {
  principal: { id: string; kind: string };
  actingFor?: string | undefined;
}

/** What to store beside the account: only a person pressing it themselves counts, never an agent or a service in their name. */
export function accountPick(ctx: Picker, ref: string | null | undefined): string | null {
  const own = ctx.principal.kind === "person" && (ctx.actingFor === undefined || ctx.actingFor === ctx.principal.id);
  return own && ref ? `${ctx.principal.id} ${ref}` : null;
}

/** The person who picked the account that is set now; undefined when it was picked for another one, or by no person. */
export function pickedBy(stored: unknown, ref: string | undefined): string | undefined {
  if (typeof stored !== "string" || !ref) return undefined;
  const at = stored.indexOf(" ");
  return at > 0 && stored.slice(at + 1) === ref ? stored.slice(0, at) : undefined;
}
