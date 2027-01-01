// The ideas on Home that nobody asked for: the switch, the day's ideas with why and where from, the person's mark on each, and what it should have told them.
// One store and one markup for the computer and the phone. Its presses are its own (data-idea), so neither screen's click table has to know them.
import { dayIn, deviceZone } from "../../../../lib/zones.ts";
import { esc } from "../esc.ts";
import type { App } from "./app.ts";

export interface Idea { ideaId: string; text: string; why: string; url?: string; mark?: string }
export interface Look { available: boolean; /** a company Space: tasks and meetings only */ work?: boolean; on: boolean; hidden?: boolean; ideas: Idea[] }
/** What is open on the person's own screen: never sent anywhere. */
export interface Opened { /** this screen has a box an idea can be put in */ start?: boolean; sure?: boolean; all?: boolean; why?: ReadonlySet<string>; missed?: boolean; draft?: string; said?: string }

const MARKS: readonly (readonly [string, string])[] = [["useful", "Useful"], ["knew", "Knew it"], ["wrong", "Wrong"], ["no", "Don't care"]];
const b = (act: string, label: string, more = ""): string => `<button type="button" data-idea="${act}"${more}>${esc(label)}</button>`;

function one(i: Idea, open: boolean, start = false): string {
  const link = i.url && /^https?:\/\//i.test(i.url) && URL.canParse(i.url) ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(new URL(i.url).hostname)}</a>` : "";
  const marks = MARKS.map(([k, label]) => b("mark", label, ` class="mk" data-id="${esc(i.ideaId)}" data-mark="${k}" aria-pressed="${i.mark === k}"`)).join("");
  return `<li><p>${esc(i.text)}</p>${start ? b("start", "Start", ` class="id-start" data-id="${esc(i.ideaId)}"`) : ""}<div class="id-m">${b("why", "Why this?", ` data-id="${esc(i.ideaId)}" aria-expanded="${open}"`)}${link}<span class="id-marks" role="group" aria-label="Your mark">${marks}</span></div>${open ? `<p class="id-why">${esc(i.why)}</p>` : ""}</li>`;
}

export function ideasHtml(l: Look | null, o: Opened = {}): string {
  if (!l?.available) return "";
  const box = (body: string): string => `<section class="ideas${o.all ? " all" : ""}" aria-label="Ideas for you">${body}</section>`;
  if (!l.on) {
    if (l.hidden) return "";
    /* at work no agent and no AI reads anything, so the offer does not speak of one */
    const offer = l.work ? "Vyre can tell you each day what needs you here." : "Your agent can look ahead each day and tell you what you may have missed.";
    if (!o.sure) return box(`<p class="id-h"><span>${offer}</span> ${b("ask", "Turn on", ' class="go"')} ${b("hide", "Hide this")}</p>`);
    if (l.work) return box(`<p class="id-h"><span>Each day, when you first open Home, it reads your own tasks and meetings here and tells you what needs you. No AI account is used and nothing leaves Vyre.</span> ${b("on", "Turn on", ' class="go"')} ${b("not", "Not now")}</p>`);
    return box(`<p class="id-h"><span>Each day, when you first open Home, it reads your calendar and tasks for the next three weeks. To look things up, a place, a date and a short topic go to a search service, never the name of someone in your contacts. The topic can be personal, like a doctor’s visit. Your AI account is used.</span> ${b("on", "Turn on", ' class="go"')} ${b("not", "Not now")}</p>`);
  }
  /* a day with nothing worth saying shows nothing: only the way to say what it missed, and to turn it off */
  /* one idea until the rest are asked for: the card stands above the projects, and must not push them out of a short window */
  const rest = l.ideas.length - 1;
  const shown = o.all ? l.ideas : l.ideas.slice(0, 1);
  /* a window too short for a row of projects shows only the first line of the card (fit-rows.ts), with its own way to open it */
  const word = o.all ? "Show less" : `<span class="id-n">${rest} more</span><span class="id-t">Show ${l.ideas.length}</span>`;
  const more = `<button type="button" data-idea="all"${rest > 0 ? "" : ' class="id-solo"'} aria-expanded="${o.all === true}">${word}</button>`;
  const list = l.ideas.length ? `<div class="id-top"><h2>Ideas for you</h2>${more}</div><ul>${shown.map((i) => one(i, o.why?.has(i.ideaId) ?? false, o.start)).join("")}</ul>` : "";
  const foot = rest > 0 && !o.all && !o.missed && !o.said ? "" : `<p class="id-f">${o.missed ? "" : b("missed", "What should it have told you?")} ${b("off", "Turn off")}${o.said ? ` <span role="status">${esc(o.said)}</span>` : ""}</p>`;
  const missed = o.missed
    ? `<div class="id-miss"><textarea data-idea-words data-in="idea-words" rows="2" maxlength="500" aria-label="What it should have told you" placeholder="What it should have told you">${esc(o.draft ?? "")}</textarea><p>${b("save", "Save", ' class="go"')} ${b("missed", "Cancel")}</p></div>`
    : "";
  return box(`${list}${foot}${missed}`);
}

export interface IdeasHost {
  ctx: Pick<App["ctx"], "now" | "data">;
  renderWall(): void;
  /** Put an idea in this screen's box, ready to send or change. */
  start?(words: string): void;
}

export function ideas(app: IdeasHost, root: Pick<HTMLElement, "addEventListener" | "removeEventListener">): { html(): string; stop(): void } {
  let look: Look | null = null;
  let off: (() => void) | null = null;
  const open: Opened & { why: Set<string> } = { why: new Set() };
  const draw = (): void => app.renderWall();
  /* the first opening of Home each day asks for the look; Home does not wait for it, and the server makes one however many devices ask */
  let asked = -1;
  const daily = (): void => {
    /* the person's own calendar day */
    const day = dayIn(app.ctx.now(), deviceZone());
    if (!look?.available || !look.on || asked === day) return;
    asked = day;
    void app.ctx.data.act("shell.look.run", {}).catch(() => { asked = -1; });
  };
  let watching = false;
  const watch = (): void => {
    if (watching) return;
    watching = true;
    off = app.ctx.data.watch("shell.look", {}, (got) => {
      look = got as Look;
      /* an answer that comes while the screen is being drawn is drawn once that drawing is done */
      queueMicrotask(() => { draw(); daily(); });
    });
  };
  /* the press shows at once; a server that says no puts it back and says so */
  const send = (cap: string, input: Record<string, unknown>, then: (l: Look) => Look, done = ""): void => {
    const had = look;
    if (look) look = then(look);
    open.said = "";
    draw();
    void app.ctx.data.act(cap, input).then(
      () => { open.said = done; draw(); daily(); },
      () => { look = had; open.said = "That did not work. Try again."; draw(); },
    );
  };
  const press = (e: Event): void => {
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-idea]");
    if (!el) return;
    const act = el.dataset["idea"];
    const id = el.dataset["id"] ?? "";
    if (act === "ask") open.sure = true;
    else if (act === "not") open.sure = false;
    else if (act === "hide") return send("shell.look.set", { on: false, hide: true, zone: deviceZone() }, (l) => ({ ...l, hidden: true }));
    else if (act === "start") return app.start?.(look?.ideas.find((i) => i.ideaId === id)?.text ?? "");
    else if (act === "why") (open.why.has(id) ? open.why.delete(id) : open.why.add(id));
    else if (act === "all") open.all = !open.all;
    else if (act === "missed") open.missed = !open.missed;
    else if (act === "on" || act === "off") {
      open.sure = false;
      return send("shell.look.set", { on: act === "on", zone: deviceZone() }, (l) => ({ ...l, on: act === "on" }));
    } else if (act === "mark") {
      const mark = el.dataset["mark"] ?? "";
      return send("shell.look.mark", { ideaId: id, mark }, (l) => ({ ...l, ideas: l.ideas.map((i) => (i.ideaId === id ? { ...i, mark } : i)) }));
    } else if (act === "save") {
      const text = (open.draft ?? "").trim();
      if (!text) return;
      open.missed = false;
      return send("shell.look.missed", { text }, (l) => { open.draft = ""; return l; }, "Saved.");
    }
    draw();
  };
  const typed = (e: Event): void => {
    const el = e.target as (Element & { value?: string }) | null;
    if (el?.matches?.("[data-idea-words]")) open.draft = el.value ?? "";
  };
  root.addEventListener("click", press);
  root.addEventListener("input", typed);
  return {
    html() {
      watch();
      return ideasHtml(look, { ...open, start: !!app.start });
    },
    stop() {
      off?.();
      off = null;
      watching = false;
      look = null;
      root.removeEventListener("click", press);
      root.removeEventListener("input", typed);
    },
  };
}
