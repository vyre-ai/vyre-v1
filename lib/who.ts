// The one place that turns a stored id into the words a person reads. Ids are for code; a person reads names. Both sets of screens (apps/app and ui/src/v2) use this.

const ID = /^(usr|agt|grp|act|svc)_/;

/** What to call an id that has no name in hand. The host's own services (svc_host and the like) are Vyre. */
export function unnamed(id: string): string {
  if (id.startsWith("agt_")) return "An agent";
  if (id.startsWith("grp_")) return "A group";
  if (id.startsWith("act_")) return "An outside agent";
  if (id.startsWith("svc_")) return "Vyre";
  return "Someone";
}

/** The name in hand, else the plain word for an id. A name that is itself an id counts as no name. A short sample key ("shared") that is no id is shown as it is. */
export function whoName(id: string, name?: string): string {
  if (name !== undefined && name !== "" && !ID.test(name)) return name;
  return ID.test(id) ? unnamed(id) : id;
}
