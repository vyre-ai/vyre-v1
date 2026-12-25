// The tabs of a Space browser profile in the live view (view.ts): everybody who watches hears which are open, and a person who has the controls opens, closes and switches them.
//   viewer -> view   {t:"tab",do:"new",seq} {t:"tab",do:"use"|"close",id,seq}
//   view -> viewer   {t:"tabs",tabs:[{id,title,front}]}   the front one first, when a view opens and whenever the list changes
import { AgentError } from "../../agent-computer/agentd/errors.ts";
import { shown } from "./page.ts";

/** A tab as a viewer sees it. `title` is "" for the start page and anything else that is no web page. */
export interface TabAt {
  id: string;
  title: string;
  front: boolean;
}
export type TabMove = { do: "new" } | { do: "use" | "close"; id: string };
type OpenTab = { id: string; url: string; title: string };

const MAX_TITLE = 200;
/** The moves of one profile that may wait for each other. A person presses far fewer. */
const MAX_WAITING = 20;
export type MakeTabMove = (m: TabMove, viewed: () => boolean) => Promise<void>;

/** The site of a page: all that is told of one without a title. The browser then gives its address as the title, and an address can carry a key. */
function named(t: OpenTab): { site: string; title: string } {
  const at = shown(t.url);
  if (!at) return { site: "", title: "" };
  const site = new URL(at).host.replace(/^www\./, "");
  const bare = t.title.replace(/^https?:\/\//i, "").replace(/^[^/@]*@/, "").replace(/^www\./i, "").toLowerCase();
  // a name like bücher.example stands in the address in another spelling than in the title: read as an address, both are the same
  const asAddress = `http://${bare}`;
  const untitled = bare === "" || bare === site || (URL.canParse(asAddress) && new URL(asAddress).host === site) || [":", "/", "?", "#"].some((c) => bare.startsWith(site + c));
  return { site, title: untitled ? site : t.title.slice(0, MAX_TITLE) };
}

/** The list for who has the controls. */
export const tabsAt = (open: OpenTab[]): TabAt[] => open.map((t, i) => ({ id: t.id, title: named(t).title, front: i === 0 }));
/** The list for who only watches: they see the page in front, so its title; of the others only the site. */
export const tabsForWatcher = (open: OpenTab[]): TabAt[] => open.map((t, i) => ({ id: t.id, title: i === 0 ? named(t).title : named(t).site, front: i === 0 }));

/** The move in a viewer's message, or null when it is none. */
export function tabMoveOf(m: { do?: unknown; id?: unknown }): TabMove | null {
  if (m.do === "new") return { do: "new" };
  if ((m.do === "use" || m.do === "close") && typeof m.id === "string" && m.id !== "" && m.id.length <= 100) return { do: m.do, id: m.id };
  return null;
}

/** The moves of one profile, one after the other. `tool` is the browser's own chrome_tabs, called for the person; `turn` is the time at the controls that runs now, a new one each time somebody takes them, or null; `start` is the address of the start page.
 *  A move counts only for the turn it was sent in and while its view is open (`viewed`): what still waits after that is dropped, or it would run under whoever has the controls next. */
export function createTabMoves(d: { tool(args: Record<string, unknown>): Promise<Record<string, unknown>>; turn(): object | null; start(): string }): MakeTabMove {
  const tabsIn = (turn: object | null, viewed: () => boolean) => async (args: Record<string, unknown>): Promise<string[]> => {
    // asked before every step of a move: given back between two of them, the rest would count as the agent's own
    if (turn === null || d.turn() !== turn || !viewed()) throw new AgentError("paused", "You do not have the controls any more.");
    return ((await d.tool(args))["tabs"] as Array<{ tabId: string }>).map((t) => t.tabId);
  };
  const run = async (m: TabMove, tabs: ReturnType<typeof tabsIn>): Promise<void> => {
    if (m.do === "new") return void (await tabs({ action: "new", url: d.start() }));
    if (m.do === "use") return void (await tabs({ action: "use", tabId: m.id }));
    const before = await tabs({ action: "list" });
    // without a tab the browser has nothing to show, and it may stop
    if (before.length === 1 && before[0] === m.id) await tabs({ action: "new", url: d.start() });
    const left = await tabs({ action: "close", tabId: m.id });
    // which tab the browser shows next is its own choice: a tab that does not show sends no picture
    if (before.length > 1 && before[0] === m.id && left[0]) await tabs({ action: "use", tabId: left[0] });
  };
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return (m, viewed) => {
    if (waiting >= MAX_WAITING) return Promise.reject(new AgentError("unavailable", "The browser is still busy with your last tabs."));
    waiting += 1;
    const tabs = tabsIn(d.turn(), viewed);
    const mine = last.then(() => run(m, tabs)).finally(() => (waiting -= 1)).catch((e: unknown) => {
      throw e instanceof AgentError && e.code === "not_found" ? new AgentError("not_found", "That tab is not open any more.") : e;
    });
    last = mine.catch(() => undefined); // standard-ok: whoever asked hears of the failure; the next move only waits for the end
    return mine;
  };
}
