// The one place that turns a stored id into the words a person reads. Ids are for code; a person reads names. Both sets of screens (apps/app and ui/src/v2) use this.

const ID = /^(usr|agt|grp|act|svc)_/;

/** The names this viewer has been given so far, by id (ids are never reused, so one book serves every screen). Only what the server answered to this viewer goes in. */
const book = new Map<string, string>();

export function learnNames(rows: readonly { id?: string; name?: string }[]): void {
  for (const r of rows) if (r.id && r.name && !ID.test(r.name)) book.set(r.id, r.name);
}

/** Another person or Space is looking now: what one was told is not the next one\x27s to read. */
export function forgetNames(): void {
  book.clear();
}

export const knowsName = (id: string): boolean => book.has(id);

/** What to call an id that has no name anywhere. The host\x27s own services (svc_host and the like) are Vyre. */
export function unnamed(id: string): string {
  if (id.startsWith("agt_")) return "An agent";
  if (id.startsWith("grp_")) return "A group";
  if (id.startsWith("act_")) return "An outside agent";
  if (id.startsWith("svc_")) return "Vyre";
  return "Someone";
}

/** The name in hand, else the name learned for the id, else the plain word. A name that is itself an id counts as no name. A short sample key ("shared") that is no id is shown as it is. */
export function whoName(id: string, name?: string): string {
  if (name !== undefined && name !== "" && !ID.test(name)) return name;
  return book.get(id) ?? (ID.test(id) ? unnamed(id) : id);
}
