// After an agent read something closed, giving access waits for the person's yes, also under a lasting one: it writes nothing itself, but it can hand on what was written before.
// Which actions give access is what their own Gate says, so a new one is asked about without a line here. By hand: those that only take access away, and those that put a site live.
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { WordsLand } from "../../../lib/closed-words.ts";

/** They only take something away. One that sets a level, a rule or an exception is not among them: that can give more than there was. */
export const TAKES_AWAY: ReadonlySet<string> = new Set([
  "access.unshare", "access.actors.revoke", "access.groups.remove_member", "access.roles.unassign",
  "channels.members.remove", "projects.members.remove", "threads.members.remove",
  "members.invites.revoke", "members.suspend", "portal.account_disable",
]);
/** They show what is in a folder or a build to whoever opens the site. sites.update only when it can change what is shown, or to whom. */
export const PUTS_LIVE: ReadonlySet<string> = new Set([
  "sites.build", "sites.deploy", "sites.preview_promote", "sites.preview_rebuild", "sites.promote", "sites.publish", "sites.rollback", "sites.ship", "sites.update",
]);
/** What sites.update may change without showing anybody anything new. Any other field, a new one too, counts as putting it live. */
const SAME_SITE = new Set(["siteId", "name", "limits", "expectedUpdatedAt", "idempotencyKey"]);
/** A move to a folder the call names: who may open that folder gets it. The field that names the folder. */
export const MOVES: ReadonlyMap<string, string> = new Map([["files.move", "toFolderId"], ["files.copy", "toFolderId"], ["files.folder.move", "toParentId"], ["folders.move", "parentId"], ["folders.place", "folderId"]]);
/** Saving a new file: where it lands is worked out as for any other writing. */
const SAVES = new Set(["documents.fill", "documents.make", "documents.make_pdf", "mail.attachment.save", "zoom.recordings.download"]);

type Obj = Record<string, unknown>;
const rec = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const only = (o: Obj, keys: readonly string[]): boolean => Object.keys(o).every((k) => k === "idempotencyKey" || keys.includes(k));

/** Is this an action whose Gate is about letting somebody in or opening something? Whether it does so for this input is the Gate's own condition (GateHook.givesAccess). */
export const accessGate = (cap: Pick<CapabilityDef, "name" | "gate">): boolean => {
  const g = cap.gate;
  if (!g || TAKES_AWAY.has(cap.name)) return false;
  return g.act === "admit" || g.act === "access" || (g.act === "authority" && (g.scope === "access" || g.scope === "public"));
};

export const putsLive = (cap: string, input: unknown): boolean =>
  PUTS_LIVE.has(cap) &&
  (cap !== "sites.update" || Object.entries(rec(input)).some(([k, v]) => v !== undefined && !SAME_SITE.has(k) && !(k === "access" && v === "private") && !(k === "autoDeploy" && v === false)));

/**
 * Does it put a site live that somebody else can open? An agent asks before that every time, whatever it read and whatever was allowed before. `others`: may anybody but its person open this site now?
 * A site that is not known yet counts as open.
 */
export function liveForOthers(cap: string, input: unknown, others: (siteId: string) => boolean): boolean {
  if (!putsLive(cap, input)) return false;
  const { siteId, access, name } = rec(input);
  if (typeof siteId !== "string" || cap === "sites.promote" || (cap === "sites.ship" && name !== undefined)) return true;
  return (access !== undefined && access !== "private") || others(siteId);
}

/** A publish that reaches the asking person alone: a new page made from the words in the call, or a page nobody else can open. `alone`: is this place, which the publish writes to, theirs alone. A page made from a file or a folder is not taken: it belongs to where that came from. */
export function pageForOne(cap: string, input: unknown, on: readonly unknown[] | null, alone: (id: string) => boolean): boolean {
  const i = rec(input);
  if (cap !== "sites.artifact_publish" || on === null || i["fileId"] !== undefined || i["folderId"] !== undefined) return false;
  return on.every((id) => typeof id === "string" && alone(id));
}

/** Does it change who may open a site that is there? `now`: who may open it today. The sites module refuses that to every agent, with a yes too, so asking first would be a question whose yes does nothing. */
export function changesWhoOpens(cap: string, input: unknown, now: (siteId: string) => string | undefined): boolean {
  const { siteId, access } = rec(input);
  if (cap !== "sites.update" || typeof siteId !== "string" || typeof access !== "string") return false;
  const today = now(siteId);
  return today !== undefined && access !== today;
}

/** The act such a question is asked under. Neither offers "Always allow", because that would change nothing. */
export const liveAct = (cap: string): string => (cap === "sites.promote" ? "site_promote" : "deploy");

/** The people an action lets in, when they are people named one by one in the very field it uses. Null for anything else: a group, a role, an agent, a link, a field the action does not have. */
function letsIn(cap: string, input: unknown): string[] | null {
  const i = rec(input);
  let ids: unknown[] = [];
  if (cap === "files.share" || cap === "access.share") {
    const s = rec(i["subject"]);
    if (only(i, ["fileId", "resource", "subject", "level", "notify"]) && only(s, ["kind", "id"]) && s["kind"] === "person") ids = [s["id"]];
  } else if (cap === "channels.members.add") {
    if (only(i, ["channelId", "personIds", "level", "fromStart", "mentionedIn"]) && Array.isArray(i["personIds"])) ids = i["personIds"];
  } else if (cap === "threads.members.add") {
    if (only(i, ["threadId", "personId", "fromStart", "mentionedIn"])) ids = [i["personId"]];
  } else if (cap === "projects.members.set" && only(i, ["projectId", "principal", "role"])) ids = [i["principal"]];
  return ids.length > 0 && ids.every((x) => typeof x === "string" && /^usr_[a-z0-9_]+$/.test(x)) ? (ids as string[]) : null;
}

/** Who gets it when this action gives access. Null: that can not be told, so every member and every guest counts. `land`: what the call names (words-land.ts). `siteAccess`: who a site is open to now. */
export function letIn(cap: string, input: unknown, land: WordsLand | null, siteAccess: (id: string) => string | undefined): WordsLand | null {
  const people = letsIn(cap, input);
  if (people !== null) return { places: [], people, exactly: true };
  if (SAVES.has(cap)) return land;
  const field = MOVES.get(cap);
  if (field !== undefined) {
    const into = rec(input)[field];
    return land !== null && land.partial !== true && land.places.some((x) => x.id === into && x.type === "folder") ? land : null;
  }
  if (!putsLive(cap, input)) return null;
  const { siteId, access, name } = rec(input);
  if (typeof siteId !== "string" || (cap === "sites.ship" && name !== undefined) || cap === "sites.promote") return null;
  const open = [siteAccess(siteId), ...(access === undefined ? [] : [access])];
  if (open.every((x) => x === "private")) return { places: [{ type: "site", id: siteId }], people: [], exactly: true };
  return open.every((x) => x === "private" || x === "space") ? { places: [{ type: "site", id: siteId }], people: [] } : null;
}
