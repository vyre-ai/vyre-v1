// What the breadcrumb of a conversation window says, from what the window knows. Pure, so the rules are tested without a browser.
import { esc } from "../esc.ts";
import { sparkPoints } from "../room/model.ts";
import { arrow, pathHtml, type Step } from "./path.ts";
import type { Pane } from "./stage.ts";
import type { Project } from "./types.ts";
import { ic, stackHtml } from "./util.ts";

/** A chat nobody gave a topic yet is only who it is with. */
const UNNAMED = "New chat";

export interface ConvPath {
  steps: Step[];
  after?: string | undefined;
}

/** `i`: the window the rename press belongs to. */
export function convPath(p: Pane, project: Project | undefined, i: number): ConvPath {
  const under = p.under;
  const replies: Step | undefined = under ? { name: "Replies" } : undefined;
  if (project) {
    const inside = "in:" + project.id;
    const onMain = !p.view || p.chatMain === true;
    const home: Step = { name: project.title, menu: "root", act: onMain && !replies ? "overview" : "path-home", id: project.id };
    if (replies) return { steps: [home, { ...replies, menu: inside }] };
    const chat = !onMain && p.chatName ? p.chatName : "";
    return chat ? { steps: [home, { name: chat, menu: inside }] } : { steps: [home], after: inside };
  }
  if (replies && under) return { steps: [{ name: under.title, menu: "root", act: "path-chat", id: under.id }, replies] };
  const who = p.withAgent;
  const topic: Step = { name: p.title, ...(p.renamable ? { act: "retitle", id: String(i) } : {}) };
  if (!who) return { steps: [{ ...topic, menu: "root" }] };
  const agent: Step = { name: who.name, menu: "root", act: "crumb-agent", id: who.id };
  const theirs = "with:" + who.id;
  if (who.main) return { steps: [agent], after: theirs };
  if (p.title === who.name || p.title === UNNAMED) return { steps: [agent] };
  return { steps: [agent, { ...topic, menu: theirs }] };
}

/** The pill of a project's main chat, in the prototype's markup (tw-cap): faces, the goal's short name, how far it is and how it goes. What a project lacks is left out. */
export function pillHtml(p: Project): string {
  const num = p.draft ? "" : (p.word ?? (p.num ? `${p.num} ${p.of}`.trim() : ""));
  const t = p.traj ?? [];
  const parts =
    `<span class="x7-capnm"><b class="tw-proj"><bdi>${esc(p.short || p.title)}</bdi></b></span>` +
    (num ? `<span class="x7-capn">${esc(num)}</span>` : "") +
    (num && p.trend ? `<span class="x7-capt">${esc(p.trend)}</span>` : "") +
    (num && t.length > 1 ? `<span class="x7-caps"><svg class="x7-capsp" viewBox="0 0 44 16" width="44" height="16" aria-hidden="true"><polyline points="${sparkPoints(t, 44, 16)}"/></svg></span>` : "");
  return (
    `<button class="x7-cap vg tw-cap x7-crumb" data-act="overview" data-id="${esc(p.id)}" title="${esc("Open " + p.title)}" aria-current="page">` +
    (p.team.length ? stackHtml(p.team.slice(0, 3), 20) : "") +
    (p.team.length > 3 ? `<span class="x7-capmore">+${p.team.length - 3}</span>` : "") +
    `<span class="x7-capx">${parts}</span>${ic("down")}</button>`
  );
}

/** A one-to-one chat with an agent wears the pill a project's chat wears: its face, its name and what it is doing. Pressing it lists the chats with that agent. */
export function agentPillHtml(who: NonNullable<Pane["withAgent"]>): string {
  const word = who.state === "working" ? "Working" : who.state === "needs" ? "Needs you" : "";
  return (
    `<button class="x7-cap vg tw-cap x7-crumb x7-dm" data-act="path-menu" data-id="${esc("with:" + who.id)}" aria-haspopup="menu" aria-expanded="false" title="${esc("Chats with " + who.name)}">` +
    stackHtml([{ id: who.id, name: who.name, ...(who.state === "working" ? { state: "working" } : {}) }], 20) +
    `<span class="x7-capx"><span class="x7-capnm"><b class="tw-proj"><bdi>${esc(who.name)}</bdi></b></span>${word ? `<span class="x7-capn">${word}</span>` : ""}</span>${ic("down")}</button>`
  );
}

export function convPathHtml(p: Pane, project: Project | undefined, i: number): string {
  const c = convPath(p, project, i);
  // the project's own main chat: the pill stands where the breadcrumb would; a thread or a reply beside it keeps the breadcrumb
  // The two arrow menus of the path stay beside the pill, seen when the pointer is on the top line.
  if (project && c.steps.length === 1) {
    const inside = c.after ? arrow(c.after, "Go to something in " + c.steps[0]!.name) : "";
    return `<span class="x7-capslot mid"><nav class="x7-path tw-pillpath" aria-label="Where you are">${arrow(c.steps[0]!.menu, "Go to")}${pillHtml(project)}${inside}</nav></span>`;
  }
  if (!project && p.withAgent && c.steps.length === 1) return `<span class="x7-capslot mid"><nav class="x7-path tw-pillpath" aria-label="Where you are">${agentPillHtml(p.withAgent)}</nav></span>`;
  return `<span class="x7-capslot">${pathHtml(c.steps, c.after, !project)}</span>`;
}
