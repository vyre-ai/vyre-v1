// What a card says after "wants to" when an agent puts a site live: which site, and who can open it. A site is not called one with keys unless it has some.
import { envHandles, keySendOf } from "./key-target.ts";
import { visibleText } from "./visible-text.ts";

/** Said to anybody who may not change who can open a site: by the door to an agent, by the sites module to everybody else. */
export const ONLY_ITS_OWNER_OPENS = "Only the owner of this site, or someone who manages it, can change who may reach it.";

/** What the card may know of the site, read as the Space: names, never values. */
export interface SiteNames {
  name: string;
  branch?: string;
  keys: string[];
  upload?: boolean;
  access?: string;
}
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

const WHO: Readonly<Record<string, string>> = { space: "everybody in the company", password: "everybody with the password", public: "everybody on the internet" };
const LIVE = new Set(["sites.build", "sites.deploy", "sites.publish", "sites.ship"]);
/** The questions whose words need the site read first. */
export const NAMES_ITS_SITE: ReadonlySet<string> = new Set([...LIVE, "sites.preview_promote", "sites.rollback", "sites.update", "sites.webhook_set"]);

/** Null: the call has words of its own, because a key or somebody else's code is in it, or it does not put a site live. */
export function siteLiveWords(cap: string, input: unknown, site?: SiteNames): string | null {
  const i = obj(input);
  if (envHandles(i).length > 0 || keySendOf(i) !== undefined || obj(i["source"])["repo"] !== undefined) return null;
  const given = typeof i["name"] === "string" ? visibleText(i["name"], 60) : "";
  const called = site?.name ?? (cap === "sites.ship" ? given : "");
  const the = called ? `the site ${called}` : "a site";
  const who = WHO[site?.access ?? ""];
  const seen = who ? `, where ${who} can open it` : "";
  if (cap === "sites.ship") return `put ${the} live${seen}`;
  // a site that holds keys keeps its own words for the rest: they name the keys
  if (!site || (site.keys.length > 0 && cap !== "sites.rollback" && cap !== "sites.update")) return null;
  if (LIVE.has(cap)) return `put ${the} live${seen}`;
  if (cap === "sites.preview_promote") return `put a preview of ${the} live${seen}`;
  if (cap === "sites.rollback") return `put an earlier version of ${the} live${seen}`;
  if (cap !== "sites.update") return null;
  const opens = WHO[String(i["access"])];
  if (opens) return `let ${opens} open ${the}`;
  return site.keys.length > 0 ? null : `change ${the}${seen}`;
}
