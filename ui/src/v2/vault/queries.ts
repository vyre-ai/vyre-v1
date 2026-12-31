// Everything the Vault page reads and does. The server never sends a secret's value and the page never draws one:
// an item has a name, a kind, who may use it, where it may be used (hosts, methods, paths), its limits and when it was last used.
// A value travels one way only, from a person's paste to an action, and the page forgets it as soon as the action returns.

export type HolderKind = "person" | "agent" | "goal" | "site" | "app";
/** Someone or something that may use an item. note is a short word such as Owner, Builder or Goal. */
export interface Holder {
  id: string;
  name: string;
  note: string;
  kind: HolderKind;
}
/** A place an item is used, such as a site or a project; open says where pressing its name goes */
export interface Use {
  id: string;
  name: string;
  open?: { kind: string; id: string } | undefined;
}
export type VKind = "key" | "login" | "signin" | "plain";
/** One thing a key may do: "POST or GET /v1/messages". An empty method list means any method. */
export interface Allow {
  methods: string[];
  path: string;
}
export interface SiteRule {
  agent: Holder;
  right: "none" | "read" | "act";
  place: "own" | "chrome";
}
export interface VItem {
  id: string;
  name: string;
  group: string;
  kind: VKind;
  how?: "API" | "Browser" | "MCP" | undefined;
  short: string;
  what?: string | undefined;
  /** What it does in the place it is used, shown when the page is filtered to one place */
  forThere?: string | undefined;
  uses: Use[];
  who: Holder[];
  next: string;
  /** A short word in the row, such as "Expires in 6 days" */
  status?: string | undefined;
  warn?: boolean | undefined;
  used?: string | undefined;
  /** The server's own masked form, such as "sk_live_••••58fd". Drawn as text and never grown into a value. */
  hint?: string | undefined;
  /** Only for kind plain (not a secret): the value itself, kept so a site can read it */
  value?: string | undefined;
  note?: string | undefined;
  site?: string | undefined;
  user?: string | undefined;
  sites?: SiteRule[] | undefined;
  oauth?: boolean | undefined;
  /** The learn record this item belongs to */
  learn?: string | undefined;
  /** An AI account row: how much of a limit is used */
  account?: { pct: number; right: string } | undefined;
  /** An AI account row whose saved address carried a key: the person has to enter both again (ticket 750) */
  retype?: boolean | undefined;
  /** What it may be used for. Absent when the server does not say; empty means anything on its hosts. */
  allow?: Allow[] | undefined;
  /** The hosts it may reach. Absent when the server does not say. */
  hosts?: string[] | undefined;
  check?: { line: string; open: { kind: string; id: string } } | undefined;
}
export interface Group {
  id: string;
  title: string;
  /** "runs the website" and "run the website", for the sentence at the head */
  one: string;
  many: string;
}
export interface Limit {
  agent: Holder;
  limit: number;
  used: number;
}
export interface Card {
  last: string;
  limits: Limit[];
}
export interface Page {
  groups: Group[];
  items: VItem[];
  card: Card | null;
  /** Everyone and everything an item can be shared with */
  holders: Holder[];
}
/** What this person may do with one item, as the server says it */
export interface May {
  reveal: boolean;
  change: boolean;
  delete: boolean;
}
/** How long a pull link lasts */
export type Life = "1h" | "1d" | "7d";
/** An export link still open. The link itself is never listed. */
export interface OpenLink { id: string; by?: string; expiresAt: number; pulled: boolean }
export interface Done { held?: boolean;
  ok: boolean;
  id?: string | undefined;
  added?: number | undefined;
  msg?: string | undefined;
  /** Only in the answer to vault.reveal. It is kept in the page's closure and never stored. */
  value?: string | undefined;
}

/** A key somebody asked this person for. `by` is who asked, as an id the page knows a name for. */
export interface Ask {
  id: string;
  name: string;
  fields: string[];
  reason: string;
  by: string;
}

/** One thing that happened to an item: when, who and what. */
export interface Past {
  at: number;
  by: string;
  action: "created" | "used" | "revealed" | "edited" | "moved" | "rotated" | "shared" | "unshared" | "exported" | "deleted" | "restored";
}

export type Queries = {
  "vault.items": { in: Record<string, never>; out: VItem[] };
  "vault.providers": { in: Record<string, never>; out: VItem[] };
  "vault.health": { in: Record<string, never>; out: string[] };
  "vault.people": { in: { kind: "person" | "agent" }; out: Holder[] };
  "vault.others": { in: Record<string, never>; out: Holder[] };
  "vault.asks": { in: Record<string, never>; out: Ask[] };
  "vault.shares": { in: { id: string }; out: { kind: string; id: string }[] };
  "vault.folder": { in: Record<string, never>; out: string | null };
  "vault.groups": { in: Record<string, never>; out: Group[] };
  "vault.card": { in: Record<string, never>; out: Card | null };
  "vault.history": { in: { id: string }; out: Past[] };
  "vault.exports": { in: Record<string, never>; out: OpenLink[] };
  "vault.item": { in: { id: string }; out: { may: May; fields: { key: string; secret: boolean }[]; hint?: string; uses?: Use[] } };
  /** Whether this person may give a key to the whole company. */
  "vault.may-share": { in: Record<string, never>; out: { mayShare: boolean; spaceKeyId: string } };
};
export type Actions = {
  "vault.grant": { in: { id: string; holder: string; kind: string }; out: Done };
  "vault.revoke": { in: { id: string; holder: string; kind: string }; out: Done };
  "vault.renew": { in: { id: string }; out: Done };
  "vault.limit": { in: { agent: string; limit: number }; out: Done };
  "vault.site": { in: { id: string; agent: string; right: "none" | "read" | "act"; place: "own" | "chrome" }; out: Done };
  "vault.add.ai": { in: { provider: string; address?: string; value?: string }; out: Done };
  /** The same key for the whole company, for someone who may set it. */
  "vault.add.ai-everyone": { in: { provider: string; value: string }; out: Done };
  "vault.folder.make": { in: Record<string, never>; out: Done };
  "vault.add.login": { in: { site: string; agents: string[]; value: string; generated?: boolean; host?: string; folderId?: string; name?: string }; out: Done };
  "vault.add.env": { in: { value: string; folderId?: string; name?: string }; out: Done };
  "vault.discard": { in: Record<string, never>; out: Done };
  "vault.rename": { in: { id: string; name: string }; out: Done };
  "vault.field.add": { in: { id: string; field: string; value: string }; out: Done };
  "vault.field.remove": { in: { id: string; field: string }; out: Done };
  "vault.export.mine": { in: { expiresIn: Life }; out: Done };
  "vault.export.item": { in: { id: string; folderId: string; expiresIn: Life }; out: Done };
  "vault.export.link": { in: Record<string, never>; out: Done };
  "vault.export.stop": { in: { id: string }; out: Done };
  "vault.reveal": { in: { id: string; field: string; why: "shown" | "copied" }; out: Done };
  "vault.change": { in: { id: string; field: string; value: string; secret: boolean }; out: Done };
  "vault.delete": { in: { id: string }; out: Done };
  "vault.restore": { in: { id: string }; out: Done };
  "vault.ask.give": { in: { id: string; values: { key: string; value: string }[] }; out: Done };
  "vault.ask.no": { in: { id: string }; out: Done };
};
