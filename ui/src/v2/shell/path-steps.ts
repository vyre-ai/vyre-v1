// What the breadcrumb of a conversation window says, from what the window knows. Pure, so the rules are tested without a browser.
import { pathHtml, type Step } from "./path.ts";
import type { Pane } from "./stage.ts";
import type { Project } from "./types.ts";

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

export function convPathHtml(p: Pane, project: Project | undefined, i: number): string {
  const c = convPath(p, project, i);
  return `<span class="x7-capslot">${pathHtml(c.steps, c.after, !project)}</span>`;
}
