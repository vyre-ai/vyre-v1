// How the phone's screens (mobile/shell: five tabs and one history) map onto the places and the tab hash. A tab's first screen is the place itself; a screen opened on top is
// "<type>:<id>" and the place gets that subject as its hash. Settings, My work, Starred, Apps and the Vault hang off You.
// Automations and the Console are not on the phone (owner ruling, 3 Nov: "You can chat about them in chats na so not needed in phone"). A link to either opens one calm line with
// "Chat about it", which opens an Ask with the assistant about the item the link named. An Ask link keeps its whole hash, so the Chats place finds or makes that Ask thread.
import { formatHash, parseHash, placeForSubject } from "../hash/hash.ts";
import type { Entry, TabId } from "../../mobile/shell/model.ts";
import type { AskAbout } from "../providers/ask.ts";
import type { PlaceId } from "../rail/kits.ts";

/** Below this width the production entry uses the phone shell. */
export const PHONE_BELOW = 700;

const TAB_PLACES: readonly PlaceId[] = ["chats", "inbox", "records", "files"];
/** The screen kind of a link to a view of a tab's place. No subject type is called this (a subject opens as `<type>:<id>`: "view" is a saved view's), and a test walks every type to keep it so. */
export const TAB_VIEW = "tabview";

export function tabOf(place: PlaceId): TabId {
  return (TAB_PLACES as readonly string[]).includes(place) ? (place as TabId) : "you";
}

const SETTINGS_SCREEN = "you:settings";
const isSettings = (screen: string): boolean => screen === SETTINGS_SCREEN || screen.startsWith(`${SETTINGS_SCREEN}:`);

/** The screens that are a conversation: its header carries the Back chevron, so the shell draws no Back bar above it. */
export const headerBack = (e: Entry): boolean =>
  (e.tab === "chats" && /^(chat|thread|channel|ask):/.test(e.screen)) || isSettings(e.screen);

/** Places only a computer draws. On a phone a link to one opens the Chat-about-it line instead. */
export const DESKTOP_ONLY: readonly PlaceId[] = ["automations", "console"];
/** Subject kinds that belong to a desktop-only place: an automation, a run or a Journey opened from anywhere on the phone also gets the Chat-about-it line. */
const DESKTOP_KINDS: Readonly<Record<string, PlaceId>> = {
  // AUTOMATIONS-BUILD-RC29 round four (lead, 15 Nov): the first page, the list, All runs, a run and its fix work on a phone, so an automation or a run opens in the place; building stays a line under the name. A Journey is still a computer's.
  journey: "automations",
  journeys: "automations",
  console: "console",
};
const DESKTOP_TITLE: Readonly<Record<string, string>> = { automations: "Automations", console: "Console" };

/** The Chat-about-it screen for a link to a desktop-only place. */
export function desktopEntry(place: PlaceId, hash: string): Entry {
  return { tab: "chats", screen: `desktop:${place}:${encodeURIComponent(hash)}`, title: DESKTOP_TITLE[place] ?? place };
}

/** The place and hash a Chat-about-it screen stands for, or null for any other screen. */
export function desktopOnly(e: Entry): { place: PlaceId; hash: string } | null {
  const m = /^desktop:([a-z]+):(.*)$/.exec(e.screen);
  if (!m || !(DESKTOP_ONLY as readonly string[]).includes(m[1]!)) return null;
  try {
    return { place: m[1] as PlaceId, hash: decodeURIComponent(m[2]!) };
  } catch {
    return { place: m[1] as PlaceId, hash: "" };
  }
}

/** What the assistant is asked about: the item the link named, else the place and its screen. */
export function chatAboutOf(place: PlaceId, hash: string): AskAbout {
  const t = parseHash(hash);
  if (t.subject) return { kind: t.subject.type, id: t.subject.id };
  return { kind: place, id: t.screen ?? (hash.trim() === "" ? place : hash.replace(/^#/, "")) };
}

/** The one line a Chat-about-it screen says. */
export function desktopLine(place: PlaceId): string {
  return place === "console"
    ? "The Console opens on a computer. You can chat about it here."
    : "Automations open on a computer. You can chat about them here.";
}

/** The phone screen for an item a place opened: an item of a desktop-only kind gets the Chat-about-it screen. */
export function subjectEntry(tab: TabId, subject: { type: string; id: string }): Entry {
  const away = DESKTOP_KINDS[subject.type];
  if (away) return desktopEntry(away, formatHash({ subject }));
  return { tab, screen: `${subject.type}:${subject.id}` };
}

/** The screens that are an Ask link: the Chats place resolves them to the Ask thread, which then takes this screen's place in the history. */
export const isAskEntry = (e: Entry): boolean => e.screen.startsWith("ask:");

/** The phone screen for a place and hash. Never null: a place the phone does not have is the Chat-about-it screen. */
export function entryFor(place: PlaceId, hash: string): Entry {
  if ((DESKTOP_ONLY as readonly string[]).includes(place) && place !== "automations") return desktopEntry(place, hash);
  if (place === "apps") return { tab: "you", screen: `apps:${encodeURIComponent(hash)}`, title: "Apps" };
  if (place === "vault") return { tab: "you", screen: `vault:${encodeURIComponent(hash)}`, title: "Vault" };
  const t = parseHash(hash);
  if (t.subject && DESKTOP_KINDS[t.subject.type]) return subjectEntry(tabOf(place), t.subject);
  // an Ask link (chats.conversation or chats.ask with an agent): the hash is the whole route, so it is kept as it is
  if (place === "chats" && (t.screen === "chats.conversation" || t.screen === "chats.ask") && !t.subject)
    return { tab: "chats", screen: `ask:${encodeURIComponent(hash)}`, title: "Chief of Staff" };
  // an agent's page is a screen of its own on the Chats tab, so it has the shell's Back bar like every other opened thing (the owner: "no place to go back from when you open agent details")
  if (place === "chats" && t.screen === "chats.agent-page" && t.args.agentId)
    return { tab: "chats", screen: `agent:${t.args.agentId}`, title: "Agent" };
  // Tasks lives in Chats: the list and every task sit on the Chats tab's history
  if (t.screen === "tasks.my-work") return { tab: "chats", screen: "tasks:list", title: "Tasks" };
  if (t.screen === "tasks.page" && t.args.taskId) return { tab: "chats", screen: `task:${t.args.taskId}` };
  // the replies I follow sit on the Chats tab's history, like Tasks (a link to the old Threads page arrives here too)
  if (t.screen === "inbox.replies") return { tab: "chats", screen: "replies:list", title: "Replies" };
  // New project (the Projects + in Chats, Search) keeps its request on the phone too: Records opens on Projects with a new row (owner walk review O3)
  if (place === "records" && t.screen === "records.projects")
    return { tab: "records", screen: `rscreen:${encodeURIComponent(hash)}`, title: "Projects" };
  if (t.subject) return { tab: tabOf(place), screen: `${t.subject.type}:${t.subject.id}` };
  // a link to a view of a tab's place (the Inbox's Unmatched list, Meetings, a filter): the screen keeps the whole hash, so the place opens on that view. It used to be dropped, and a phone landed on the place's list.
  if ((TAB_PLACES as readonly string[]).includes(place) && (t.screen || Object.keys(t.args).length > 0))
    return { tab: place as TabId, screen: `${TAB_VIEW}:${place}:${encodeURIComponent(hash)}` };
  if ((TAB_PLACES as readonly string[]).includes(place)) return { tab: place as TabId, screen: place };
  // a link to one page of Settings keeps its hash, so the phone opens that page and not the list
  if (place === "settings") return { tab: "you", screen: hash ? `${SETTINGS_SCREEN}:${encodeURIComponent(hash)}` : SETTINGS_SCREEN, title: "Settings" };
  if (place === "automations") return { tab: "you", screen: "you:automations", title: "Automations" };
  return { tab: "you", screen: "you" };
}

/** Where the phone starts for a place and hash: a tab's own screen is that tab, anything else opens on top of the Chats tab. */
export function phoneStart(place: PlaceId, hash: string): { initialTab: TabId; initialEntry?: Entry } {
  const e = entryFor(place, hash);
  return e.screen === e.tab ? { initialTab: e.tab } : { initialTab: "chats", initialEntry: e };
}

/** The place and hash that draw a phone screen. */
export function placeOf(e: Entry): { place: PlaceId; hash: string } | null {
  const i = e.screen.indexOf(":");
  const kind = i < 0 ? e.screen : e.screen.slice(0, i);
  if (i < 0) return (TAB_PLACES as readonly string[]).includes(kind) ? { place: kind as PlaceId, hash: "" } : null;
  if (kind === "desktop") return null;
  if (kind === TAB_VIEW) {
    const m = new RegExp(`^${TAB_VIEW}:([a-z]+):(.*)$`).exec(e.screen);
    if (m && (TAB_PLACES as readonly string[]).includes(m[1]!)) {
      try {
        return { place: m[1] as PlaceId, hash: decodeURIComponent(m[2]!) };
      } catch {
        return { place: m[1] as PlaceId, hash: "" };
      }
    }
    return null;
  }
  if (kind === "apps" || kind === "vault") {
    try {
      return { place: kind, hash: decodeURIComponent(e.screen.slice(i + 1)) };
    } catch {
      return null;
    }
  }
  if (kind === "rscreen") {
    try {
      return { place: "records", hash: decodeURIComponent(e.screen.slice(i + 1)) };
    } catch {
      return null;
    }
  }
  if (kind === "ask") {
    try {
      return { place: "chats", hash: decodeURIComponent(e.screen.slice(i + 1)) };
    } catch {
      return null;
    }
  }
  if (kind === "agent")
    return {
      place: "chats",
      hash: formatHash({ screen: "chats.agent-page", args: { agentId: e.screen.slice(i + 1) } }),
    };
  if (kind === "tasks") return { place: "chats", hash: formatHash({ screen: "tasks.my-work", args: {} }) };
  if (kind === "replies" || kind === "threads")
    return { place: "inbox", hash: formatHash({ screen: "inbox.replies", args: {} }) };
  if (kind === "you") {
    const what = e.screen.slice(i + 1);
    if (isSettings(e.screen)) {
      try {
        return { place: "settings", hash: decodeURIComponent(what.slice("settings:".length)) };
      } catch {
        return { place: "settings", hash: "" };
      }
    }
    if (what === "automations") return { place: "automations", hash: "" };
    return { place: "chats", hash: "screen=tasks.my-work" };
  }
  const place = placeForSubject(kind);
  return place
    ? { place: place as PlaceId, hash: formatHash({ subject: { type: kind, id: e.screen.slice(i + 1) } }) }
    : null;
}

/** Screens that draw their own top bar, so the shell's ("< You") is not drawn above it: an Apps page that is open on something, and Settings (its list has its own title, a page has its back and title). */
export const ownsHeaderScreen = (screen: string, hash: string | undefined): boolean =>
  (screen.startsWith("apps:") && hash !== "") || isSettings(screen);
