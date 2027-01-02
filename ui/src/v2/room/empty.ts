// A chat nobody has written in yet: who gets the first message, so nobody writes into the dark. The server decides who answers (modules/chat/handlers/no-lead.ts); this says the same beforehand.
import type { SurfaceData } from "../surface.ts";
import { unsent } from "../outbox.ts";
import { face, nameOf, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";

const START = "No messages yet. Start with the box below.";

/** Read, open for writing, and with not one word in it: not sent, not on its way, not being written. */
function untouched(s: RoomState): boolean {
  const v = s.view;
  if (!v || s.opening || v.messages.length > 0 || v.live || s.live || unsent(v.thread.id, s.me).length > 0) return false;
  return !s.threads.some((t) => t.id === v.thread.id && t.status === "done");
}

/** A paused project, or one not started, answers nobody: the line above the box says so. */
const still = (s: RoomState): boolean => s.pause?.paused === true || s.pause?.draft === true;

const needsMine = (s: RoomState): boolean => untouched(s) && !s.guest && !still(s) && s.project !== null && s.composer !== null && !s.composer.lead && !s.composer.to;

/** In a project nobody leads, the writer's own agent answers: read who that is, only when the page has to say it. */
export async function readMine(data: SurfaceData, s: RoomState, repaint: () => void): Promise<void> {
  if (s.mine !== undefined || !needsMine(s)) return;
  type Asked = { known: true; who: { agentId: string; name: string } | null } | { known: false };
  const asked: Asked = await data.get("room.assistant", undefined).then((who) => ({ known: true, who: who as { agentId: string; name: string } | null }), () => ({ known: false }));
  // not known: nothing is said, and the next chat asks again
  if (!asked.known) return;
  s.mine = asked.who;
  repaint();
}

const page = (who: VNode | null, line: string, more: string): VNode =>
  h("div", { cls: "rm-first" }, who, line ? h("b", null, line) : null, h("span", null, more));

export function emptyView(s: RoomState): VNode | null {
  if (!untouched(s)) return null;
  if (s.guest) return s.guest === "reply" ? page(null, "", START) : null;
  if (still(s)) return page(null, "", "No messages yet.");
  const c = s.composer;
  if (!c) return null;
  if (c.to) return page(face(s, c.to, 44), `${nameOf(s, c.to)} gets your message.`, START);
  if (c.lead) return page(face(s, c.lead, 44), `${nameOf(s, c.lead)} will answer.`, START);
  if (!s.project) return page(null, "", "No messages yet. Write @ and a name to ask someone.");
  if (s.mine === undefined) return null;
  // a goal is led in its own chat: its lead does not read this one
  const leads = s.project.goalLead && s.people.has(s.project.goalLead) ? nameOf(s, s.project.goalLead) : "";
  if (s.mine === null) return page(null, leads ? `${leads} leads the goal, in the goal’s own chat.` : "Nobody leads this project yet.", `Write @ and a name to ask someone${leads ? " here" : ""}.`);
  const why = !leads ? "Nobody leads this project yet, so your own agent does." : s.mine.agentId === s.project.goalLead ? START : `${leads} leads the goal, in the goal’s own chat. Here your own agent answers.`;
  return page(face(s, s.mine.agentId, 44), `${s.mine.name} will answer.`, why);
}
