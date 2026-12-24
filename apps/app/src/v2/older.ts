// Where each old screen is, and who may open it. The Console is for people with console.access in a Team Space, and each of its pages has its own permission (console/shell/nav.ts).
// A Personal Space has no Console: its Space pages are in the old Settings. The way back to 2.0 is kept in this tab (BackToNew.tsx).
import type { Older, OlderId } from "../../../../ui/src/v2/older.ts";
import { pageById } from "../console/shell/nav.ts";
import { formatHash, placeForSubject } from "../shell/hash/hash.ts";
import { PHONE_BELOW } from "../shell/session/mobile-map.ts";
import type { SpaceKind } from "../shell/providers/runtime.tsx";
import type { PhoneScreen } from "./phone-nav.ts";

interface Where {
  /** The Console page in a Team Space. */
  console?: string;
  /** The old Settings page: everyone's own, or where a Personal Space does the job a Team Space does in the Console. None there means a Personal Space has no such thing. */
  settings?: string;
  /** An old page anybody signed in may ask for; the page itself refuses what they may not do. */
  page?: string;
  /** The job itself needs one of these rights: without any of them there is no line. */
  needs?: readonly string[];
}

type Page1 = Exclude<OlderId, `${string}:${string}`>;

const WHERE: Record<Page1, Where> = {
  computers: { console: "machines", settings: "computer" },
  backups: { console: "backups" },
  export: { console: "export" },
  keys: { console: "keys" },
  services: { console: "apps" },
  email: { settings: "apps" },
  teams: { console: "groups" },
  general: { console: "space" },
  models: { console: "models" },
  "ai-see": { console: "aisee" },
  approvals: { console: "gate", settings: "signin" },
  "signin-rules": { console: "policies" },
  network: { console: "network" },
  speed: { console: "speed" },
  "ai-tools": { settings: "outside" },
  signin: { settings: "signin" },
  profile: { settings: "profile" },
  appearance: { settings: "appearance" },
  notifications: { settings: "notifications" },
  ai: { settings: "ai" },
  "chat-all": { page: "/chat" },
  tasks: { page: "/chat#screen=tasks.my-work" },
  "mail-new": { page: "/mail" },
  dial: { page: "/mail" },
  calendar: { page: "/mail#main=calendar" },
  "files-all": { page: "/files" },
  records: { page: "/records", needs: ["records.delete", "records.export"] },
  "record-types": { page: "/records#screen=records.types", needs: ["schema.manage"] },
  "new-project": { page: "/records#screen=records.projects&create=true" },
  "vault-all": { page: "/vault" },
  "vault-requests": { page: "/vault#screen=vault_requests.list" },
  "connect-app": { page: "/vault#screen=vault.layout&connections=add" },
  "automations-all": { page: "/automations" },
  forms: { page: "/sites#screen=apps.forms" },
  sites: { page: "/sites#screen=apps.sites" },
  templates: { page: "/sites#screen=apps.templates" },
  numbers: { console: "numbers" },
  people: { console: "people" },
  requests: { console: "requests" },
  roles: { console: "roles" },
  audit: { console: "audit" },
  spend: { console: "spend" },
};

/** Old places whose page is not named after the place. */
const OLD_PATH: Readonly<Record<string, string>> = { chats: "chat", inbox: "mail" };

/** The address with ?old before its hash. */
const asOld = (page: string): string => {
  const [path, hash] = page.split("#");
  return hash === undefined ? `${path}?old` : `${path}?old#${hash}`;
};

export interface Who {
  kind: SpaceKind;
  /** Absent: the server does not say, so nothing is hidden (runtime.tsx). */
  permissions?: ReadonlySet<string> | undefined;
  /** Only the built-in Member or Guest roles. */
  plain?: boolean | undefined;
  /** Is the window a phone's now? The Console does not open there. */
  narrow?: (() => boolean) | undefined;
}

export const phoneWindow = (): boolean => {
  const width = (globalThis as { innerWidth?: number }).innerWidth ?? 0;
  return width > 0 && width < PHONE_BELOW;
};

/** The address of the old screen for this person, or null. A thing's own address carries ?old: without it the front (front.ts) sends it straight back to 2.0. */
export function olderAddress(id: OlderId, who: Who): string | null {
  const at = id.indexOf(":");
  if (at > 0) {
    const type = id.slice(0, at);
    const place = placeForSubject(type);
    return place === null ? null : `/${OLD_PATH[place] ?? place}?old#${formatHash({ subject: { type, id: id.slice(at + 1) } })}`;
  }
  const w = WHERE[id as Page1];
  if (w.needs && !(who.permissions ? w.needs.some((n) => who.permissions!.has(n)) : who.plain !== true)) return null;
  if (w.page !== undefined) return asOld(w.page);
  if (w.console !== undefined && who.kind !== "personal") {
    const page = pageById(w.console);
    const may = who.permissions ? who.permissions.has("console.access") && page !== undefined && who.permissions.has(page.needs) : who.plain !== true;
    return may && page ? `/console#screen=console.page&page=${page.id}` : null;
  }
  return w.settings === undefined ? null : `/settings#page=${w.settings}`;
}

export const BACK_KEY = "vyre.v2.back";

interface Page {
  history?: { state: unknown };
  location?: { pathname: string; search: string; assign(u: string): void };
  sessionStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
}

/** The 2.0 page to go back to, or null: only an address inside /v2 is ever followed. */
export const backAddress = (saved: string | null): string | null => (saved !== null && /^\/v2(?=$|[/?])/.test(saved) ? saved : null);

/** Back in 2.0 by any road: the way back has done its job. */
export const forgetBack = (): void => (globalThis as Page).sessionStorage?.removeItem(BACK_KEY);

export const goBack = (): void => {
  const g = globalThis as Page;
  const to = backAddress(g.sessionStorage?.getItem(BACK_KEY) ?? null);
  forgetBack();
  g.location?.assign(to ?? "/v2");
};

export const savedBack = (): string | null => backAddress((globalThis as Page).sessionStorage?.getItem(BACK_KEY) ?? null);

/** The page the person is on, told to open `at` again when they come back. A phone screen with no address of its own goes along in `phone`. */
const backTo = (pathname: string, search: string, at?: string, state?: unknown): string => {
  const screen = (state as { vyrePhone?: { screen?: PhoneScreen } } | null | undefined)?.vyrePhone?.screen;
  if (!at && !screen) return `${pathname}${search}`;
  const q = new URLSearchParams(search);
  if (screen) q.set("phone", [screen.surface, screen.view, screen.id].join("~"));
  if (at) {
    const start = (q.get("start") ?? "").split(",").filter((t) => t !== "" && !t.startsWith("page="));
    q.set("start", [...start, `page=${at}`].join(","));
  }
  return `${pathname}?${q.toString()}`;
};

const goOld = (address: string, at?: string): void => {
  const g = globalThis as Page;
  if (!g.location) return;
  g.sessionStorage?.setItem(BACK_KEY, backTo(g.location.pathname, g.location.search, at, g.history?.state));
  g.location.assign(address);
};

export const createOlder =
  (who: Who, go: (address: string, at?: string) => void = goOld): Older =>
  (id) => {
    const address = olderAddress(id, who);
    if (address === null) return who.kind === "personal" ? "absent" : null;
    if (address.startsWith("/console") && (who.narrow ?? phoneWindow)()) return "computer";
    return (at) => (at === undefined ? go(address) : go(address, at));
  };
