// Work found in the person's old chats, on Home. An outline until the person makes it a project: nothing starts by itself.
// Markup, but for the last function: the offer at the top, one card for each piece, and the page a card opens. Every value from data goes through esc().
import { dayWord, deviceZone } from "../../../../lib/zones.ts";
import type { App } from "./app.ts";
import type { MadeProject } from "./first-project.ts";
import { esc, ic } from "./util.ts";

export interface OldChat {
  conversationId: string;
  at: number;
  provider: string;
  say: string;
}

export interface OldWork {
  name: string;
  /** What finished looks like. */
  done?: string | undefined;
  next?: string | undefined;
  last: number;
  quiet: boolean;
  chats: OldChat[];
}

export interface OldState {
  work: OldWork[];
  /** The piece whose page is open. */
  open: string | null;
  /** What the person wrote behind "Done when", by piece, until it is a project. */
  done: Record<string, string>;
  /** The project a piece already became, by piece, while its card could not be put away yet. */
  made: Record<string, MadeProject>;
  /** Projects are being made, or a chat is being opened. */
  busy: boolean;
  error: string;
}

export const noOldWork = (): OldState => ({ work: [], open: null, done: {}, made: {}, busy: false, error: "" });

const DAY = 86_400_000;
const APPS: Record<string, string> = { claude_code: "Claude Code", codex: "Codex", cowork: "Cowork", grok: "Grok", opencode: "OpenCode", pi: "Pi", hermes: "Hermes", chatgpt: "ChatGPT", claude_ai: "Claude" };

/** The AI may name a piece differently next time; its newest chat stays the same. */
export const idOfWork = (w: OldWork): string => w.chats[0]?.conversationId ?? w.name;
export const openWork = (s: OldState): OldWork | undefined => (s.open === null ? undefined : s.work.find((w) => idOfWork(w) === s.open));

/** "today", "yesterday", "Mon" within the week, else "Fri 4 Dec". The page is the person's own, so the day is theirs. */
export function dayOf(at: number, now: number, zone: string = deviceZone()): string {
  const day = dayWord(Math.min(at, now), now, zone);
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
}

const POINTS = 12;
const WIDE = 28 * DAY;
/** Today stands here, a little before the edge of the card, as on a project. */
const TODAY = 87.4;
/** The line on a card is real: its chats so far, over the last four weeks. */
export function curveOf(chats: readonly Pick<OldChat, "at">[], now: number): Array<[number, number]> {
  const step = WIDE / (POINTS - 1);
  const v = Array.from({ length: POINTS }, (_, i) => chats.filter((c) => c.at <= now - WIDE + step * i).length);
  const most = Math.max(1, ...v);
  return v.map((y, i) => [(i * TODAY) / (POINTS - 1), 81 - (y / most) * 44]);
}

function road(w: OldWork, now: number): string {
  const line = curveOf(w.chats, now).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return `<span class="x7-road" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="0,100 ${line} ${TODAY},100"/><polyline points="${line}"/></svg></span>`;
}

const chatsOf = (w: OldWork, now: number): string => `${w.chats.length} old chat${w.chats.length === 1 ? "" : "s"}, ${w.quiet ? "quiet since" : "last"} ${dayOf(w.last, now)}`;

/** The cards, for the same grid the projects stand in. `hole` adds the one that starts something new. */
export function oldCardsHtml(s: OldState, now: number, hole: boolean): string {
  if (!s.work.length) return "";
  return s.work.map((w) => `<div class="x7-wg p"><button class="x7-panel x7-c2 x7-was" data-act="old-open" data-id="${esc(idOfWork(w))}"><span class="x7-pn">${esc(w.name)}</span><span class="x7-pline">${esc(chatsOf(w, now))}</span>${road(w, now)}</button></div>`).join("")
    + (hole ? '<div class="x7-wg p"><button class="x7-panel x7-c2 x7-was x7-hole" data-act="add-project"><span class="x7-pn">New project</span><span class="x7-pline">Say what should get done</span></button></div>' : "");
}

const failed = (s: OldState): string => (s.error ? `<p class="x7-firsth x7-olderr" role="alert">${esc(s.error)}</p>` : "");

/** The top of a Home that has old work and no project yet. */
export function oldOfferHtml(s: OldState): string {
  const ask = s.work.length === 1 ? "Make it a project?" : "Make them projects?";
  return `<h1 class="x7-say">Your work is here. <button data-act="old-all"${s.busy ? " disabled" : ""}>${s.busy ? "Making" : ask}</button></h1>${failed(s)}`;
}

/** Making them all stopped short while projects already stand on Home, so the offer is gone: what went wrong, and the way to go on. */
export function oldLeftHtml(s: OldState): string {
  return s.error ? `<p class="x7-firsth x7-olderr" role="alert">${esc(s.error)} <button class="w" data-act="old-all">Try again</button></p>` : "";
}

/** One piece of old work, in place of the cards. */
export function oldPageHtml(w: OldWork, s: OldState, now: number): string {
  const id = idOfWork(w);
  const off = s.busy ? " disabled" : "";
  const row = (k: string, v: string): string => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const chat = (c: OldChat): string => {
    const say = c.say || "Old chat";
    return `<li title="${esc(APPS[c.provider] ?? "")}"><p>${esc(say)}</p><button data-act="old-continue" data-id="${esc(c.conversationId)}" aria-label="Continue: ${esc(say)}"${off}>Continue</button><time>${dayOf(c.at, now)}</time></li>`;
  };
  return `<section class="x7-old" aria-label="${esc(w.name)}"><button class="x7-oldback" data-act="old-back">${ic("back")}Back</button>`
    + `<h1 class="x7-say">${esc(w.name)}. <span>Not a project yet.</span></h1>`
    + `<dl>${row("Done when", `<textarea class="x7-olddone" aria-label="Done when" rows="1" maxlength="2000" placeholder="Say what finished looks like">${esc(s.done[id] ?? w.done ?? "")}</textarea>`)}${w.next ? row("Next", esc(w.next)) : ""}</dl>`
    + `<button class="x7-oldgo" data-act="old-make"${off}>Make it a project</button>${failed(s)}`
    + `<h2>From these chats</h2><ul>${w.chats.map(chat).join("")}</ul></section>`;
}

/** In a company: where the person's own old chats are. Said once. */
export const oldChatsHtml = (spaceId: string): string =>
  `<section class="x7-first" data-oldchats aria-label="Your old chats"><p class="x7-firsth"><span>Your old chats are yours alone. You find them in Personal, on this computer.</span> <button class="x7-next" data-act="space" data-id="${esc(spaceId)}">Open Personal</button></p></section>`;

/** Said once: the app remembers it when Home is on the screen, not while a window covers it. */
export function chatsSeen(app: App): void {
  const { S } = app;
  const covered = S.stage.panes.length > 0 && !S.stage.wallOver;
  if (S.chatsTold || covered || !app.flIn.querySelector("[data-oldchats]")) return;
  S.chatsTold = true;
  app.ctx.onAction({ type: "old-chats-told" });
}
