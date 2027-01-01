// The top of Home: one sentence on how things stand, and the first-run checklist as one line. Pure markup.
import { state } from "./tile.ts";
import type { Ask, Checklist, FileLine, Project } from "./types.ts";
import { esc, ic } from "./util.ts";

const COUNT = ["", "One thing", "Two things", "Three things", "Four things", "Five things", "Six things"];
/* the states in which work is going on; anything else, also a word this does not know, is not called moving */
const MOVING = /^(Running|On pace|Behind|Moving|Improving|Waiting on them|Holding|Too early to call)$/;
/* what the tile says of a job that is not going on, whatever its trend: a repeating job whose last run failed is one */
const HALTED = new Set(["Failed", "Missed", "Stuck", "Stopped"]);

export interface Headline {
  needs: number;
  projects: Project[];
  /** How many asks are set aside: with nothing else waiting, this is the way to them. */
  aside?: number | undefined;
}

/** The part you can act on is the part you can press. It only says "moving" when every unfinished project is. */
export function headlineHtml({ needs, projects, aside = 0 }: Headline): string {
  const open = projects.filter((p) => p.trend !== "Done");
  /* "everything else" is what does not wait for the person */
  const rest = needs > 0 ? open.filter((p) => !p.ask && p.trend !== "Needs you") : open;
  const moving = rest.length > 0 && rest.every((p) => !p.paused && MOVING.test(p.trend) && !HALTED.has(state(p)));
  if (needs > 0) {
    const more = moving ? " <span>Everything else is moving.</span>" : "";
    return `<h1 class="x7-say"><button data-act="tray">${esc(COUNT[needs] ?? `${needs} things`)}</button> ${needs === 1 ? "needs" : "need"} you.${more}</h1>`;
  }
  const all = open.length === 1 ? "Your project is moving." : `All ${open.length} projects are moving.`;
  return `<h1 class="x7-say">Nothing needs you.${moving ? ` <span>${all}</span>` : ""}${aside > 0 ? ` <button class="x7-asidew" data-act="tray">${aside} set aside</button>` : ""}</h1>`;
}

const DID: Record<FileLine["state"], string> = { working: "is working on", changed: "changed", answered: "answered about", failed: "could not finish on" };
export const fileSays = (l: FileLine): string => `${l.agent || "Your agent"} ${DID[l.state]} ${l.name || "your file"}`;
/** One line about the file an agent was asked about; pressing it opens the file. */
export function fileLineHtml(l: FileLine): string {
  return `<div class="x7-first"><p class="x7-firsth"><button class="x7-next" data-act="open-tool" data-k="file" data-p="${esc(l.file)}">${esc(fileSays(l))}</button></p></div>`;
}

/** The first steps of a new owner, in sentences, and where each is done. The words are ours; which steps exist and which are done is the product's (home.checklist).
 *  Only a step a person can really do from here is listed: a photo, a mailbox and an import have no screen yet. */
export const CHECK_STEPS: Record<string, { text: string; open: { kind: string; id?: string; view?: string; title?: string } }> = {
  enter_license: { text: "Enter your license code in Settings, under General. No agent works without one.", open: { kind: "settings", view: "general" } },
  // its words are the license's own, with the day and how long is left: they come from home.checklist
  license_grace: { text: "", open: { kind: "settings", view: "general" } },
  connect_ai_account: { text: "Connect an AI account. Your agents need one to work.", open: { kind: "settings", id: "ai" } },
  meet_assistant: { text: "Meet your agent and say what you want done.", open: { kind: "chat", id: "assistant", title: "Your agent" } },
  open_first_project: { text: "Open your first project.", open: { kind: "goal", view: "new" } },
  invite_someone: { text: "Invite someone to your company.", open: { kind: "settings", view: "team" } },
};

type Item = Checklist["items"][number];
/** A line to read, with nothing to press: the person who can enter the code is somebody else. Its words name them, so they come from home.checklist. */
const TOLD = "license_other";
/** A line above the steps with one press, not a step: nothing is to be ticked off. */
const GRACE = "license_grace";
const sentence = (i: Item): string => CHECK_STEPS[i.key]?.text ?? i.title;
/** The next step in its first sentence, without the full stop. */
const short = (i: Item): string => (sentence(i).split(". ")[0] ?? "").replace(/\.$/, "");

function row(i: Item): string {
  return i.done
    ? `<li class="done"><span class="ck">${ic("check")}</span><span>${esc(sentence(i))}</span></li>`
    : `<li><button data-act="ck-step" data-key="${esc(i.key)}"><span class="ck"></span><span>${esc(sentence(i))}</span>${ic("right")}</button></li>`;
}

/** The steps without which no agent works. On an empty Home these are the only ones said: the rest wait for the first project. */
const BLOCKS = new Set(["enter_license", "connect_ai_account"]);
export function blockingHtml(c: Checklist | null): string {
  if (!c?.visible) return "";
  const told = c.items.find((i) => i.key === TOLD);
  const press = c.items.filter((i) => i.key === GRACE || (BLOCKS.has(i.key) && !i.done));
  const said = (told ? `<p class="x7-firsth"><span>${esc(told.title)}</span></p>` : "")
    + press.map((i) => `<p class="x7-firsth"><button class="x7-next" data-act="ck-step" data-key="${esc(i.key)}">${esc(i.key === GRACE ? i.title : sentence(i))}</button></p>`).join("");
  return said && `<section class="x7-first" aria-label="Getting started">${said}</section>`;
}

export function checklistHtml(c: Checklist | null, open: boolean): string {
  const items = c?.visible ? c.items.filter((i) => i.key !== GRACE && Object.hasOwn(CHECK_STEPS, i.key)) : [];
  const next = items.find((i) => !i.done);
  const told = c?.visible ? c.items.find((i) => i.key === TOLD) : undefined;
  const box = (body: string): string => `<section class="x7-first" aria-label="Getting started">${body}</section>`;
  const ending = c?.visible ? c.items.find((i) => i.key === GRACE) : undefined;
  const said = (told ? `<p class="x7-firsth"><span>${esc(told.title)}</span>${told.ask ? ` <button class="x7-next" data-act="ask-owner" data-id="${esc(told.ask)}">Ask ${esc(told.askName?.split(" ")[0] || "the owner")}</button>` : ""}</p>` : "")
    + (ending ? `<p class="x7-firsth"><button class="x7-next" data-act="ck-step" data-key="${GRACE}">${esc(ending.title)}</button></p>` : "");
  // the license line alone (a hidden checklist) is not a list of steps: no count, nothing to hide
  if (c?.items.length === 1 && next?.key === "enter_license") return box(`<p class="x7-firsth"><button class="x7-next" data-act="ck-step" data-key="enter_license">${esc(sentence(next))}</button></p>`);
  if (!next) return said && box(said);
  const done = items.filter((i) => i.done).length;
  return box(`${said}<p class="x7-firsth"><span>Getting started. ${done} of ${items.length} done.</span> `
    + `<button class="x7-next" data-act="ck-step" data-key="${esc(next.key)}">${esc(short(next))}</button> `
    + `<button class="w" data-act="ck-all" aria-expanded="${open}">${open ? "See less" : "See all"}</button> `
    + `<button class="w" data-act="ck-hide">Hide this</button></p>${open ? `<ul>${items.map(row).join("")}</ul>` : ""}`);
}

/** Each card with what waits for the person in it: asked for the goal itself, else in a chat of its project. */
export const withRequests = (cards: readonly Project[], asks: readonly Ask[]): Project[] =>
  cards.map((p) => ({ ...p, ask: asks.find((a) => a.project === p.id) ?? asks.find((a) => !!a.project && a.project === p.projectId) ?? p.ask }));
