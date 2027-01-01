// Markup for the shell's panels: the account menu, the need-you panel, search, and the history list. Pure functions; every value from data goes through esc().
import { stillReading } from "../still-reading.ts";
import { clockIn, dayWord, deviceZone } from "../../../../lib/zones.ts";
import { archiveButton } from "./chat-archive.ts";
import { missedHtml } from "./missed.ts";
import type { MissedState } from "./missed.ts";
import { stoppedSaid } from "./stopped.ts";
import { groupsOf, late as isLate, notDone, short } from "./tray-list.ts";
import type { Agent, Ask, CatchUp, Hit, Person, Project, SpaceRef } from "./types.ts";
import { ago } from "../ago.ts";
import { knownName } from "../faces/shapes.ts";
import type { LookSign } from "../look.ts";
import { esc, faceHtml, ic, personHtml } from "./util.ts";

export interface AccountOpts {
  me: Person;
  spaces: SpaceRef[];
  away: boolean;
  /** Since when the person is Away, as the app says it. */
  awaySince?: string | undefined;
  /** The person's role here, when the product says. */
  role?: string | undefined;
  email?: string | undefined;
  /** Light, dark or auto (as the computer is): the one that is marked. */
  look?: LookSign | undefined;
}
/** The account menu: Spaces with a plus, the places, then one row of small signs (Customize, Settings, the look, your iPhone, Away, Feedback) with Sign out at the far end, as drawn. No sign is drawn twice. */
export function accountHtml(o: AccountOpts): string {
  const row = (act: string, attrs: string, icon: string, label: string, end = "", role = "menuitem"): string => `<button data-act="${act}" ${attrs} role="${role}">${ic(icon)}${esc(label)}${end}</button>`;
  const spaces = o.spaces
    .map((s) => `<button data-act="space" data-id="${esc(s.id)}" role="menuitemradio" aria-checked="${s.active}">${s.active ? ic("check") : '<span class="x7-nock"></span>'}${esc(s.name)}${s.signIn ? ' <span class="dim">Sign in again</span>' : ""}</button>`)
    .join("");
  /* the small row at the foot: one press, each named for a screen reader and on hover */
  const icon = (act: string, attrs: string, sign: string, label: string, role = "menuitem"): string => `<button data-act="${act}" ${attrs} role="${role}" aria-label="${esc(label)}" title="${esc(label)}">${ic(sign)}</button>`;
  const dark = o.look === "dark" || ((o.look ?? "device") === "device" && globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches === true);
  const away = o.away ? `Away, on${o.awaySince ? ` since ${o.awaySince}` : ""}` : "Away";
  return (
    `<div class="sg-menu x7-acct" role="menu" aria-label="Account"><div class="sg-mh">${personHtml(o.me, 32)}<span><b>${esc(o.me.name)}</b><span class="dim">${esc([o.role, o.email ?? o.me.email].filter(Boolean).join(" \u00b7 "))}</span></span></div>` +
    `<div class="x7-ml"><span>Spaces</span><button class="ib" data-act="space-add" aria-label="New space" title="New space">${ic("plus")}</button></div>${spaces}` +
    `<i class="sep"></i>${row("open-tool", 'data-k="team"', "person", "Team")}${row("open-tool", 'data-k="computers"', "monitor", "Compute Manager")}${row("open-tool", 'data-k="ai"', "gauge", "AI accounts")}${row("open-tool", 'data-k="skills"', "plug", "Skills & Connectors")}` +
    `<i class="sep"></i><div class="x7-icons" role="group" aria-label="Settings and you">${icon("open-tool", 'data-k="customize"', "sliders", "Customize")}${icon("open-tool", 'data-k="settings"', "gear", "Settings")}${icon("look", `data-k="${dark ? "light" : "dark"}"`, dark ? "sun" : "moon", dark ? "Light" : "Dark")}` +
    `${icon("add-phone", "", "phone", "Add your iPhone")}${icon("away-toggle", `class="x7-awayb${o.away ? " on" : ""}" aria-checked="${o.away}"`, "cup", away, "menuitemcheckbox")}${icon("report", "", "flag", "Feedback")}` +
    `<span class="x7-grow"></span>${icon("signout", "", "signout", "Sign out")}</div></div>`
  );
}

/** The panel's head says the same words as the top line that opened it. */
export const trayHead = (n: number, catchup: boolean): string => (catchup ? "While you were away" : n === 0 ? "Nothing needs you" : `${n} ${n === 1 ? "needs" : "need"} you`);

const CHEV = '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5L10 8l-3.5 3.5"/></svg>';
/** "Was due today 10:00", in the device's own time. */
export const wasDue = (due: number, now: number, zone: string = deviceZone()): string => {
  const day = dayWord(due, now, zone);
  return `Was due ${/^(Today|Yesterday)$/.test(day) ? day.toLowerCase() : day} ${clockIn(due, zone)}`;
};
const SHOWN = 3;
const waitedFor = (since: number, now: number): string => (now - since < 7 * 86_400_000 ? ago(since, now, { short: true }) : `${Math.floor((now - since) / 86_400_000)} d`);

export interface TrayOpts {
  asks: Ask[];
  projects: Project[];
  dark: boolean;
  away: boolean;
  /** Set when the person has just come back: the panel reads as the one catch-up. */
  catchup?: CatchUp | null;
  /** The catch-up items undone just now: the server keeps them in the list, so the panel says it. */
  undone?: ReadonlySet<string> | undefined;
  /** The app's clock, for how long each one has waited. */
  now?: number | undefined;
  /** The choice picked on each question, not yet approved. */
  picked?: Record<string, string[]> | undefined;
  /** The words written on each question, not yet sent. */
  typed?: Record<string, string> | undefined;
  /** The answer being given to a goal that missed its date. */
  missed?: MissedState;
  /** What this person set aside, and whether that line is open. */
  aside?: Ask[] | undefined;
  asideOpen?: boolean | undefined;
}

/** The asks set aside, folded under one quiet line. */
function asideHtml(asks: Ask[], open: boolean): string {
  if (!asks.length) return "";
  const row = (a: Ask): string => {
    const name = a.chat ? `<button class="x7-see" data-act="see-chat" data-id="${esc(a.chat)}" title="Open the chat">${esc(a.text)}</button>` : esc(a.text);
    return `<div class="x7-catch-r"><span>${name}</span><button class="x7-catch-u" data-act="ask-back" data-ask="${esc(a.id)}">Bring back</button></div>`;
  };
  return `<button class="x7-asidef" data-act="aside-fold" aria-expanded="${open}">Set aside, ${asks.length}${CHEV}</button>${open ? asks.map(row).join("") : ""}`;
}

/** The need-you panel: one card per question, in one form: a face, the question, the project it belongs to, what waiting costs, then Approve and the project. */
export function trayHtml(o: TrayOpts): string {
  const agentOf = (a: Ask): Agent | undefined => {
    if (!a.by) return undefined;
    const name = knownName(a.by) ?? o.projects.flatMap((p) => p.team).find((x) => x.id === a.by && x.name !== x.id)?.name;
    return name ? { id: a.by, name } : undefined;
  };
  const card = (a: Ask, pos: string): string => {
      const p = o.projects.find((x) => x.id === a.project);
      const ag = agentOf(a);
      const face = ag ? faceHtml({ ...ag, state: "needs" }, 32) : "";
      const where = `${ag ? esc(ag.name) + " &middot; " : ""}${esc(p?.title ?? "")}`;
      /* say it once: the line under the question is only there when it adds something, and the project line only when it names something else */
      const same = (x: string): boolean => !!x && (a.text.toLowerCase().includes(x.trim().toLowerCase()) || x.trim().toLowerCase().includes(a.text.toLowerCase()));
      const extra = a.detail && !same(a.detail) ? a.detail : "";
      const showWhere = !!p && !same(p.title);
      const waited = a.waited ?? (a.since !== undefined && o.now !== undefined ? waitedFor(a.since, o.now) : "");
      // past its time, when it was due says more than how long it has sat
      const late = a.due !== undefined && o.now !== undefined && a.due < o.now ? wasDue(a.due, o.now) : "";
      const stopped = a.stoppedAt !== undefined && o.now !== undefined ? stoppedSaid(a.stoppedAt, o.now, deviceZone()) : "";
      /* a plan's steps stand on their own lines, so who waits is said below them, with no word in front that would read as one more step */
      const steps = a.steps && extra ? `<p class="x7-steps${face ? " f" : ""}">${esc(extra)}</p>` : "";
      /* work nobody did says only that; a warning or a piece of work says one line, and its whole text is where it opens. What is said yes to is shown whole. */
      const undone = notDone(a) && isLate(a, o.now);
      const brief = a.kind === "work" || a.kind === "unblock" || !!a.opens;
      const under = steps || undone ? "" : brief ? short(extra) : extra;
      const long = late ? (undone ? `${late}, not done` : late) : stopped ? stopped : ag && waited ? `${steps ? "" : "Blocking "}${esc(ag.name)}, ${esc(waited)}` : waited ? `Waiting ${esc(waited)}` : "";
      const wait = [a.urgent ? "Urgent" : "", long].filter(Boolean).join(" &middot; ");
      const said = brief ? short(a.text, 140) : a.text;
      const g = a.goes;
      const goes = g ? `<details class="x7-goes" data-act="peek"><summary>${esc(g.line)}</summary><div>${g.to ? `<p class="dim">To ${esc(g.to)}</p>` : ""}${g.subject ? `<p><b>${esc(g.subject)}</b></p>` : ""}<p class="x7-goes-b">${esc(g.body)}</p></div></details>` : "";
      /* the choices are picked, then sent as the answer. Only a choice the agent itself named stands picked beforehand, until the person picks or writes */
      const chosen = o.picked?.[a.id] ?? (a.suggested ? [a.suggested] : []);
      const picked = (a.choices ?? []).map((c) => c.key).filter((k) => chosen.includes(k));
      const says = (key: string): string => (a.suggested === key && ag ? `<em class="x7-sug">${faceHtml({ ...ag }, 14)}${esc(ag.name)} suggests</em>` : "");
      const written = a.words ? (o.typed?.[a.id] ?? "") : "";
      const answers = !!(a.choices || a.words);
      const list = a.choices ? `<div class="x7-picks${a.multi ? " many" : ""}" role="${a.multi ? "group" : "radiogroup"}" aria-label="Choices">${a.choices.map((c) => `<button class="btn q line" role="${a.multi ? "checkbox" : "radio"}" aria-checked="${picked.includes(c.key)}" data-act="pick" data-ask="${esc(a.id)}" data-pick="${esc(c.key)}"><b>${esc(c.label)}${says(c.key)}</b>${c.detail ? `<span class="dim">${esc(c.detail)}</span>` : ""}</button>`).join("")}</div>` : "";
      const hint = a.choices ? "Your own answer" : "Your answer";
      const box = a.words ? `<input class="x7-own" type="text" data-ask="${esc(a.id)}" data-stop="1" value="${esc(written)}" placeholder="${hint}" aria-label="${hint}" autocomplete="off">` : "";
      const picks = list + box;
      const yes = answers ? `data-pick="${esc(picked.join(" "))}"${picked.length || written.trim() ? "" : " disabled"}` : "";
      const press = (act: string, cls: string, label: string, more = ""): string => `<button class="btn ${cls} big2" data-act="${act}" data-ask="${esc(a.id)}" ${more}>${esc(label)}</button>`;
      /* a question with choices can be talked over in its chat first, and says why it is asked */
      const reply = answers && a.see ? `<button class="btn q line big2" data-act="see-chat" data-id="${esc(a.see)}">Reply</button>` : "";
      const why = a.why ? `<details class="x7-why" data-act="peek"><summary>Why am I seeing this</summary><p>${esc(a.why)}</p></details>` : "";
      const main = press("approve", "wkp", answers ? "Answer" : a.action, yes);
      const no = a.link || a.start || (a.yes && !a.no) || (a.kind === "work" && a.readIn) ? "" : press("reject", "q", a.no?.label ?? "No");
      /* "Done" would claim what nobody did: the person's own is put off or dropped, an agent's is looked at or dropped. Only the person a task waits on may put it off. */
      const buttons = !undone ? main + reply + no : `${a.yes ? press("snooze", "wkp", "Snooze a day") : main}${press("drop", "q line", "Drop")}`;
      const opens = p && !undone ? ` data-act="open-card" data-open="${esc(p.id)}"` : a.kind && !a.start && !a.link ? ` data-act="open-task" data-id="${esc(a.id)}"` : "";
      return `<div class="dcard n" data-id="${esc(a.id)}"${opens}><div class="dc-h">${face}<div class="dc-t"><b>${a.see ? `<button class="x7-see" data-act="see-chat" data-id="${esc(a.see)}" title="Open the chat">${esc(said)}</button>` : esc(said)}</b>${showWhere && p ? `<button class="dc-j" data-act="open-project" data-id="${esc(p.id)}">${where}${CHEV}</button>` : ""}</div>${pos}${a.kind && !a.start && !a.missed && !a.shared && !undone ? `<button class="ib" data-act="ask-aside" data-ask="${esc(a.id)}" aria-label="Set aside" title="Set aside">${ic("close")}</button>` : ""}</div>${steps}${under || wait ? `<span class="cost n${face ? " f" : ""}"><i></i>${[under ? esc(under) : "", wait].filter(Boolean).join(" ")}</span>` : ""}${goes}${picks}${a.missed ? missedHtml("tray", a.missed, o.missed, o.now ?? 0) : `<div class="nacts">${buttons}${why}</div>`}</div>`;
  };
  const fold = (key: string, line: string, inside: string): string => `<details class="x7-fold" data-fold="${esc(key)}"><summary>${esc(line)}</summary><div class="nlist">${inside}</div></details>`;
  /* one cause, one card: the first stands, the others are one press under it */
  const group = (g: Ask[], pos: string): string => {
    const [first, ...rest] = g as [Ask, ...Ask[]];
    const who = agentOf(first)?.name;
    return card(first, pos) + (rest.length ? fold(`c:${first.cause}`, `${rest.length} more ${who ? `from ${who}` : "like this"}`, rest.map((a) => card(a, "")).join("")) : "");
  };
  const { fresh, aside } = groupsOf(o.asks, o.now);
  const sat = aside.reduce((n, g) => n + g.length, 0);
  const cards = fresh.map((g, i) => group(g, fresh.length > 1 ? `<span class="dn-pos">${i + 1} of ${fresh.length}</span>` : "")).join("") + (sat ? fold("aside", `${sat} waiting for days`, aside.map((g) => group(g, "")).join("")) : "");
  const row = (t: CatchUp["did"][number], undo: boolean): string => {
    const p = o.projects.find((x) => x.id === t.project);
    const gone = undo && !!o.undone?.has(t.id);
    const words = `${esc(short(t.text))}${p ? `<span class="dim"> ${esc(p.short)}</span>` : ""}`;
    const line = t.open ? `<button class="x7-catch-o" data-act="open-line" data-k="${esc(t.open.kind)}" data-id="${esc(t.open.id ?? "")}">${words}</button>` : `<span>${words}</span>`;
    return `<div class="x7-catch-r">${line}${undo ? `<button class="x7-catch-u" data-act="undo" data-id="${esc(t.id)}"${gone ? " disabled>Undone" : ">Undo"}</button>` : ""}</div>`;
  };
  const c = o.catchup;
  /* one short note: what is stuck, then what finished; three lines each, the rest one press away */
  const part = (key: string, head: string, lines: CatchUp["did"], undo: boolean): string => {
    if (!lines.length) return "";
    const rows = (l: CatchUp["did"]): string => l.map((t) => row(t, undo)).join("");
    /* a fold for one line would take the place the line needs */
    const cut = lines.length > SHOWN + 1 ? SHOWN : lines.length;
    return `<h5 class="x7-catch-h">${head}</h5>${rows(lines.slice(0, cut))}${cut < lines.length ? fold(`u:${key}`, `${lines.length - cut} more`, rows(lines.slice(cut))) : ""}`;
  };
  const more = c ? part("stuck", "Stuck", c.stuck ?? [], false) + part("did", "Done without asking", c.did, true) + part("changed", "What changed", c.changed, false) : "";
  const waiting = o.asks.length || more ? `${o.asks.length ? `<div class="nlist">${cards}</div>` : ""}${more}` : '<p class="x7-scre">Nothing is waiting for you.</p>';
  const body = waiting + asideHtml(o.aside ?? [], !!o.asideOpen);
  return `<div class="sg-trayscrim" data-act="tray"></div><aside class="sg-tray vg" role="dialog" data-closes aria-modal="true" aria-label="${esc(trayHead(o.asks.length, !!o.catchup))}"><div class="sg-trh">${ic("inbox")}<b>${esc(trayHead(o.asks.length, !!o.catchup))}</b><span class="sp"></span><button class="ib" data-act="tray" data-shut aria-label="Close" title="Close">${ic("close")}</button></div><div class="sg-trb"><div class="wkhost vwk${o.dark ? " dark" : ""}" data-theme="${o.dark ? "dark" : "light"}">${body}</div></div></aside>`;
}

export interface PaletteOpts { only?: boolean | undefined; failed?: boolean | undefined; oldFailed?: boolean | undefined;
  q: string;
  hits: Hit[];
  sel: number;
  reading?: number | undefined;
}
/** Search (Cmd K): ask anyone or go anywhere. Return takes the lit row; a typed sentence can always be asked. */
export function paletteHtml(o: PaletteOpts): string {
  const pic = (h: Hit): string => (h.agent ? faceHtml(h.agent, 24) : h.person ? personHtml(h.person, 24) : `<span class="pi">${ic(h.icon ?? "proj")}</span>`);
  const row = (h: Hit, i: number): string => {
    const lit = i === o.sel;
    if (h.fold) return `<button class="pal-put${lit ? " on" : ""}" data-act="pal-go" data-i="${i}" aria-expanded="${h.fold.open}">Archived, ${h.fold.n}</button>`;
    const one = `<button class="pal-r${h.before ? " bef" : ""}${lit ? " on" : ""}" data-act="pal-go" data-i="${i}" role="option" aria-selected="${lit}">${h.before ? "" : pic(h)}<b>${esc(h.title)}</b><span class="dim">${esc(h.sub)}</span>${lit ? "<kbd>Return</kbd>" : ""}</button>`;
    if (h.put) return `<div class="pal-w put">${one}<button class="pal-back" data-act="chat-back" data-id="${esc(h.id)}">Bring back</button></div>`;
    return h.arch ? `<div class="pal-w">${one}${archiveButton(h.id, "pal-x")}</div>` : one;
  };
  const rows = o.hits
    .map((h, i) => `${h.group && h.group !== o.hits[i - 1]?.group ? `<h5 role="presentation">${h.group}</h5>` : ""}${row(h, i)}`)
    .join("");
  /* the "Archived" line is not a chat: with it alone, the list still says nothing was found */
  const found = o.hits.some((h) => !h.fold);
  const onlyPut = !o.q.trim() && o.hits.some((h) => h.fold);
  const none = !o.only || found || (onlyPut && !o.failed) ? "" : `<p class="pal-none dim">${o.failed ? "Your chats could not be read. Close this and try again." : o.q.trim() ? "No chat is called that." : "No chats yet."}</p>`;
  const lost = o.only && o.oldFailed ? `<p class="pal-none dim">Imported chats could not be read.</p>` : "";
  const ask = o.q.trim() && !o.only ? `<button class="pal-r ask" data-act="pal-ask">${ic("up")}<b>Ask: ${esc(o.q)}</b></button>` : "";
  return `<div class="scrim" data-act="pal-close" data-testid="pal-veil"></div><div class="pal" role="dialog" data-closes='[data-act="pal-close"]' aria-modal="true" aria-label="${o.only ? "Chats" : "Search"}"><label class="pal-f">${ic("search")}<input class="x7-palq" placeholder="${o.only ? "Search chats" : "Ask anyone, or go anywhere"}" value="${esc(o.q)}" autocomplete="off" aria-label="${o.only ? "Search chats" : "Search"}"></label><div class="pal-l" role="listbox">${o.reading ? `<p class="pal-none dim" role="status">${esc(stillReading(o.reading))}</p>` : ""}${none}${rows}${lost}${ask}</div></div>`;
}

/** The last places looked at, under the back or forward arrow. */
/** What + on Home offers. */
export function addMenuHtml(x: number, y: number, dashboard = false, screens = true): string {
  const row = (act: string, icon: string, label: string): string => `<button data-act="${act}" role="menuitem">${ic(icon)}<span>${label}</span></button>`;
  return `<div class="sg-menu x7-addm" role="menu" aria-label="Add" style="left:${Math.round(x)}px;top:${Math.round(y)}px;right:auto">${row("add-project", "plus", "New project")}${screens ? row("add-screen", "panes", "New screen") : ""}${dashboard ? "" : row("add-dashboard", "panes", "Dashboard")}</div>`;
}

/** The chats with something not read, under the envelope. Their numbers add up to the one on it; a chat with only new replies has none. */
export function unreadMenuHtml(rows: ReadonlyArray<{ threadId: string; title: string; unread: number }>, x: number, y: number): string {
  const body = rows.map((r) => `<button data-act="open-unread" data-id="${esc(r.threadId)}" data-title="${esc(r.title)}" role="menuitem"><span>${esc(r.title)}</span>${r.unread > 0 ? `<b>${r.unread}</b>` : ""}</button>`).join("");
  return `<div class="sg-menu x7-unread" role="menu" aria-label="New messages" style="left:${Math.round(x)}px;top:${Math.round(y)}px;right:auto">${body}</div>`;
}

export function historyHtml(items: Array<{ index: number; title: string; here: boolean }>, x: number, y: number): string {
  const rows = items.map((it) => `<button data-act="nav-to" data-i="${it.index}" role="menuitem">${it.here ? ic("check") : '<span class="x7-nock"></span>'}${esc(it.title)}</button>`).join("");
  return `<div class="sg-menu x7-hist" role="menu" aria-label="History" style="left:${Math.round(x)}px;top:${Math.round(y)}px;right:auto">${rows}</div>`;
}

/** The places of Vyre by name, in the order they are listed. */
export function placesHere(): Array<{ kind: string; name: string; icon: string }> {
  return SECTIONS.map(([kind, icon, name]) => ({ kind, name, icon }));
}
const SECTIONS: ReadonlyArray<readonly [string, string, string]> = [
  ["chats", "compose", "Chats"], ["files", "folder", "Files"], ["mail", "envelope", "Mail"], ["calendar", "clock", "Calendar"], ["tasks", "check", "Tasks"],
  ["data", "disk", "Data"], ["autos", "bolt", "Automations"], ["vault", "shield", "Vault"], ["team", "person", "Team"], ["settings", "gear", "Settings"],
];

/** The space-name nav menu: all sections by name, anchored to the button that opened it. */
export function navHtml(x: number, y: number): string {
  return `<div class="sg-menu x7-navm" role="menu" aria-label="Go to" style="left:${Math.round(x)}px;top:${Math.round(y)}px;right:auto">`
    + placesHere().map((p) => `<button data-act="open-tool" data-k="${p.kind}" role="menuitem">${ic(p.icon)}<span>${p.name}</span></button>`
      + (p.kind === "files" ? `<button data-act="open-folder" role="menuitem">${ic("folder")}<span>Open a folder</span></button>` : "")).join("")
    + `</div>`;
}
