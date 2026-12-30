// "Make a project" under the old words of a brought chat: the AI proposes, the person reads the list, one press makes it (Only me). Nothing starts.
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";
import type { LiveMap } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

export interface ProjectList {
  name: string;
  goals: { title: string; done: string }[];
  tasks: string[];
  files: string[];
}

/** Where the person is on the way, for one brought chat. */
export interface Making {
  chat: string;
  step: "reading" | "list" | "making" | "made" | "failed";
  list?: ProjectList;
  projectId?: string;
  why?: string;
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const proposeMap: LiveMap = {
  cap: "sessions.propose_project",
  input: (i) => ({ conversationId: str(obj(i)["conversationId"]) }),
  out: (a) => a,
};
export const makeMap: LiveMap = {
  cap: "sessions.make_project",
  input: (i) => {
    const x = obj(i);
    return { conversationId: str(x["conversationId"]), agentId: str(x["agentId"]), name: str(x["name"]), goals: x["goals"], tasks: x["tasks"], files: x["files"] };
  },
  out: (a) => ({ projectId: str(obj(a)["projectId"]) }),
};

export function createMaking(ctx: () => SurfaceCtx, s: RoomState, repaint: () => void, alive: () => boolean): { press(kind: string): Promise<void> } {
  const set = (m: Making | null): void => {
    if (!alive()) return;
    s.making = m;
    repaint();
  };
  const sentence = (e: unknown, or: string): string => str(obj(e)["sentence"]) || or;

  async function propose(chat: string): Promise<void> {
    set({ chat, step: "reading" });
    try {
      const got = (await ctx().data.act("room.project.propose", { conversationId: chat })) as ProjectList & { made?: string };
      if (got.made) return set({ chat, step: "made", projectId: got.made, list: got });
      set({ chat, step: "list", list: got });
    } catch (e) {
      set({ chat, step: "failed", why: sentence(e, "The chat could not be read just now.") });
    }
  }

  async function make(chat: string, list: ProjectList): Promise<void> {
    set({ chat, step: "making", list }); // at once: a second press finds no button
    try {
      const who = (await ctx().data.get("room.assistant", undefined)) as { agentId: string } | null;
      if (!who) throw Object.assign(new Error("no assistant"), { sentence: NO_AGENT_LINE });
      const { projectId } = (await ctx().data.act("room.project.make", { conversationId: chat, agentId: who.agentId, ...list })) as { projectId: string };
      set({ chat, step: "made", list, projectId });
    } catch (e) {
      // the list stays: pressing again finishes the same project
      set({ chat, step: "list", list, why: sentence(e, "The project was not made.") });
    }
  }

  return {
    async press(kind) {
      const chat = s.view?.thread.oldChat ?? "";
      if (!chat) return;
      const m = s.making?.chat === chat ? s.making : null;
      if (kind === "cancel") return set(null);
      if (kind === "open" && m?.projectId) return void ctx().onOpen({ kind: "project", id: m.projectId, title: m.list?.name ?? "" });
      if (kind === "propose" && (!m || m.step === "failed")) return propose(chat);
      if (kind === "make" && m?.step === "list" && m.list) return make(chat, m.list);
    },
  };
}

const button = (words: string, kind: string, cls: string): VNode => h("button", { cls, act: "make-project", data: { kind }, attrs: { type: "button", id: "rm-mp-" + kind } }, words);
const part = (title: string, rows: VNode[], ordered = false): VNode | null =>
  rows.length ? h("div", { cls: "rm-mp-part" }, h("div", { cls: "rm-mp-h" }, title), h(ordered ? "ol" : "ul", null, rows)) : null;

/** What stands under the old words, for the chat this screen shows. */
export function makingView(s: RoomState): VNode | null {
  const chat = s.view?.thread.oldChat;
  if (!chat) return null;
  const m = s.making?.chat === chat ? s.making : null;
  const box = (...kids: (VNode | null)[]): VNode => h("div", { cls: "rm-mp", attrs: { role: "status" } }, kids);
  if (!m) return box(button("Make a project", "propose", "rm-mp-start"));
  if (m.step === "reading") return box(h("p", null, "Reading the chat..."));
  if (m.step === "failed") return box(h("p", null, m.why ?? ""), button("Try again", "propose", "rm-mp-start"));
  const p = m.list!;
  if (m.step === "made") return box(h("p", null, "This chat is a project now. Only you can see it."), button("Open the project", "open", "rm-mp-go"));
  return box(
    h("div", { cls: "rm-mp-name" }, p.name),
    part("Goals, in order", p.goals.map((g) => h("li", null, g.title, g.done ? h("span", null, g.done) : null)), true),
    part("Open tasks", p.tasks.map((t) => h("li", null, t))),
    part("Files", p.files.map((f) => h("li", null, f))),
    h("p", null, "Only you will see it. The goals are drafts, so nothing starts."),
    m.why ? h("p", { cls: "rm-mp-why" }, m.why) : null,
    m.step === "making"
      ? h("p", null, "Making the project...")
      : h("div", { cls: "rm-mp-acts" }, button("Make the project", "make", "rm-mp-go"), button("Cancel", "cancel", "rm-mp-start")),
  );
}
