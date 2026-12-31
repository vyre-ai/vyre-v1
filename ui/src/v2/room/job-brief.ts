// The job an automation gave an agent, at the top of that job's chat: the job in one line, the rest closed. The message holds the whole brief, which only the agent needs as it is.
import { readBrief } from "../../../../lib/job-brief.ts";
import type { Message } from "./queries.ts";
import { vakCard } from "./vak.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export type BriefMessage = Extract<Message, { k: "brief" }>;

export function briefView(m: BriefMessage, face: VNode, open: boolean): VNode {
  const { goal, details } = readBrief(m.text, m.goal);
  return vakCard({
    cls: "job set",
    data: { key: m.id, mk: m.id },
    face,
    title: "Job from an automation",
    sub: "What the agent was asked to do",
    body: [h("span", { cls: "jb" }, goal), open && details ? h("span", { cls: "jb js" }, details) : null],
    buttons: details ? [h("button", { cls: "undo", act: "note", data: { id: m.id }, attrs: { type: "button", "aria-expanded": String(open) } }, open ? "Hide details" : "Details")] : [],
  });
}
