// Where the phone goes. The phone surface only says what was pressed (onOpen); this says which screen that is, and what address it has so a wide window shows the same place.
import { paneFor } from "../../../../ui/src/v2/shell/stage.ts";
import { targetOf } from "../../../../ui/src/v2/shell/place.ts";
import type { SurfaceTarget } from "../../../../ui/src/v2/surface.ts";

export interface PhoneScreen {
  /** "phone" is a view of the phone surface; any other name is a desktop surface shown full window over it, with a Back button. */
  surface: string;
  view: string;
  id: string;
}

export const PHONE_HOME: PhoneScreen = { surface: "phone", view: "home", id: "" };

/** Widest window that gets the phone. */
export const PHONE_QUERY = "(max-width: 640px)";

const own = (view: string, id = ""): PhoneScreen => ({ surface: "phone", view, id });

const VIEWS: Record<string, string> = {
  project: "threads",
  thread: "thread",
  ask: "ask",
  asks: "ask",
  mail: "mail",
  find: "find",
  loop: "running",
  running: "running",
  activity: "running",
  spent: "spent",
  huddle: "huddle",
  spaces: "account",
};

/** The screen a way back from an old page carries (older.ts), or null. */
export function screenFrom(search: string): PhoneScreen | null {
  const [surface = "", view = "", ...id] = (new URLSearchParams(search).get("phone") ?? "").split("~");
  return /^[a-z-]+$/.test(surface) ? { surface, view, id: id.join("~") } : null;
}

/** What a press opens: a screen, "back", or null when nothing can show it. */
export function phoneTarget(t: SurfaceTarget & { at?: string | undefined }): PhoneScreen | "back" | null {
  const kind = typeof t.kind === "string" ? t.kind : "";
  const id = typeof t.id === "string" ? t.id : "";
  if (kind === "back") return "back";
  if (kind === "home") return PHONE_HOME;
  // "Chats" is the search screen, listing chats alone
  if (kind === "chats") return own("find", "chats");
  // a chat of no project is the phone's own thread screen, under "c"
  if (kind === "chat") return id ? own("thread", `c:${id}`) : null;
  if (kind === "files" || kind === "data" || kind === "library") return { surface: kind, view: "", id };
  if (kind === "run") return own("running", "");
  // the count beside the mail icon: the shared Waiting list, which opens over the phone
  if (kind === "mail" && t.view === "wait") return { surface: "mail", view: "wait", id: "" };
  // Talk to and Message: the phone finds your chat with them, then shows it
  if ((kind === "agent" || kind === "person") && id) return own("talk", `${kind}:${id}`);
  // Add a goal: a project on the phone is a list with no message box, so its main chat is found, and the sentence is begun there
  if (kind === "project" && id && t.begin === "goal") return own("talk", `project:${id}`);
  // a task has no window of its own (shell/actions.ts): the tasks page shows it
  if (kind === "task" && id) return { surface: "tasks", view: "", id };
  if (kind === "file") return { surface: "view", view: "", id };
  if (kind === "table") return { surface: "data", view: "", id };
  // no run named: the whole record, as its icon in the dock opens it
  if (kind === "ledger") return { surface: kind, view: "", id: id || "all" };
  if (kind === "app" || kind === "vault") return { surface: kind, view: "", id };
  // the phone's own Account, Settings and Skills pages have no live data yet (phone/GAPS.md): the desktop's, which do, open over it
  // Team in the account sheet is the team page itself: the agents, the people and New agent
  if (kind === "settings" && id === "members") return { surface: "team", view: "", id: "" };
  // the people page of Settings, which the Team page calls "team"
  if (kind === "settings" && (t.view === "members" || t.view === "team")) return { surface: "settings", view: "members", id: "" };
  // one account (a refused key, an expired sign-in) opens on its own page of Settings, where it can be changed or removed. The view is named: the same surface may be on the list.
  if (kind === "settings" && id === "ai" && typeof t.at === "string" && t.at) return { surface: "settings", view: "settings", id: t.at };
  if (kind === "settings" && id === "ai") return { surface: "settings", view: "ai", id: "" };
  if (kind === "settings" && t.view === "spend") return { surface: "settings", view: "spend", id: "" };
  if (kind === "account" || kind === "space" || kind === "settings" || kind === "customize") return { surface: "settings", view: "", id: "" };
  if (kind === "skills") return { surface: "learn", view: "know", id: "" };
  // no phone screen of their own, and the desktop's fit a narrow window: they open over it too
  if (kind === "autos") return { surface: kind, view: "", id: "" };
  // an agent made from a chat keeps naming that chat, or the form opens empty
  if (kind === "team") return { surface: kind, view: id && (t.view === "work" || (id === "new" && t.view?.startsWith("chat:"))) ? (t.view as string) : "", id };
  if (kind === "apps") return { surface: "app", view: "", id: "" };
  // a huddle is the desktops own screen, which fits a narrow window: it starts the call and holds the microphone, the phones page can only read one
  if (kind === "huddle" && id && id !== "calls") return { surface: "huddle", view: "huddle", id };
  // one automation is the desktop's own page of it, which fits a narrow window; the phone's screen is the list
  const view = kind === "loop" && id ? undefined : VIEWS[kind];
  if (view) return own(view, id);
  // any other window the desktop has opens over the phone as it is, so none is Home by being forgotten
  const at = typeof t.at === "string" ? t.at : undefined;
  const pane = kind === "phone" || kind === "shell" ? null : paneFor({ kind, ...(id ? { id } : {}), ...(typeof t.view === "string" ? { view: t.view } : {}), at }, []);
  return pane ? { surface: pane.surface, view: pane.view ?? "", id: pane.at ?? pane.id ?? "" } : null;
}

/** Pages that open with what they found, not with their own name: the bar over them says where you are. */
const UNNAMED: ReadonlySet<string> = new Set(["files", "data", "ledger", "vault", "team", "computers", "calendar", "tasks", "autos", "settings", "library", "forum"]);

/** The name in the bar over a desktop page: the one its window has on a computer. "" where the page's own heading says it. */
export const barTitle = (s: PhoneScreen): string => {
  // the gallery is the "app" surface with no app picked; one app says its own name
  const kind = s.surface === "app" && !s.id ? "apps" : UNNAMED.has(s.surface) ? s.surface : "";
  return kind ? (paneFor({ kind }, [])?.title ?? "") : "";
};

/** The screen a shell address means on the phone ("" is Home, p/<project>, p/<project>/t/<thread>). */
export function screenOfPlace(place: string): PhoneScreen {
  // the shell's own reading of an address, which also survives a broken one
  const t = targetOf(place);
  if (t?.kind === "chat" && t.id) return own("thread", `c:${t.id}`);
  if (!t) return PHONE_HOME;
  if (t.kind !== "project" || !t.id) {
    const to = phoneTarget({ kind: t.kind, id: t.id ?? "", at: t.at, ...(t.kind === "team" && t.view ? { view: t.view } : {}) });
    return to && to !== "back" ? to : PHONE_HOME;
  }
  return t.view ? own("thread", `${t.id}:${t.view}`) : own("threads", t.id);
}

/** The shell place of a screen, or null when the address has no word for it and stays as it is. */
export function placeOfScreen(s: PhoneScreen): string | null {
  if (s.surface !== "phone") return null;
  if (s.view === "home") return "";
  const [project = "", thread = ""] = s.id.split(":").map((x) => encodeURIComponent(x));
  if (s.view === "thread" && project === "c" && thread) return `c/${thread}`;
  if (s.view === "threads" && project) return `p/${project}`;
  if (s.view === "thread" && project && thread) return `p/${project}/t/${thread}`;
  return null;
}
