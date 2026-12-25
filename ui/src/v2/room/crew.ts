// Who works under a chat (helpers and teammates): their faces and one quiet line above the box. A face opens that helper's own chat, where it is read, told and stopped.
import { h, type VNode } from "./vnode.ts";
import { face, type RoomState } from "./view.ts";
import type { CrewMember } from "./queries.ts";

const doing = (m: CrewMember): string => m.title + (m.state === "needs_you" ? ": needs you" : m.step ? ": " + m.step : "");

const one = (s: RoomState, m: CrewMember): VNode => {
  const inside = face(s, m.agent, 22, m.state === "needs_you" ? "needs" : "thinking");
  // only one with its own chat can be opened
  return m.chat
    ? h("button", { cls: "rm-crewf", act: "thread", data: { id: m.id }, attrs: { type: "button", title: doing(m), "aria-label": doing(m) } }, inside)
    : h("span", { cls: "rm-crewf", attrs: { title: doing(m) } }, inside);
};

export function crewView(s: RoomState): VNode | null {
  const c = s.crew;
  if (!c || (!c.working && !c.needs)) return null;
  const words = [
    c.working ? (c.working === 1 ? "1 helper working" : c.working + " helpers working") : "",
    c.done ? c.done + " of " + c.total + " done" : "",
    c.needs ? c.needs + (c.needs === 1 ? " needs you" : " need you") : "",
  ].filter(Boolean);
  return h(
    "div",
    { cls: "rm-crew", attrs: { role: "status" } },
    c.members.slice(0, 6).map((m) => one(s, m)),
    c.members.length > 6 ? h("span", { cls: "more" }, "+" + (c.members.length - 6)) : null,
    h("span", { cls: "words" }, words.join(", ")),
    c.working ? h("button", { cls: "link", act: "crew-stop", attrs: { type: "button" } }, "Stop") : null,
  );
}
