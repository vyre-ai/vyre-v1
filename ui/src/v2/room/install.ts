// The card of an app or skill an agent read from a link and asks to install: what it is in a few words, what it needs, and Install or Not now. The plan is read by its id, so it is right after a reload.
import type { CapMap } from "../../../../generated/types.ts";
import { shownCommand } from "../../../../lib/shown-command.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { HoldView } from "./hold.ts";
import type { Message } from "./queries.ts";
import { unseenLine } from "./unseen.ts";
import { nameOf } from "./view.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
export type Plan = CapMap["install.get"]["out"]["plan"];

export function installMessage(block: { type: string; data?: unknown }, base: { id: string; day: string; at: string; ts?: number }, by: string): Ask | null {
  const d = block.data && typeof block.data === "object" ? (block.data as Record<string, unknown>) : {};
  const plan = d["planId"];
  if (block.type !== "install_plan" || typeof plan !== "string" || !plan) return null;
  return { ...base, k: "ask", id: "install:" + plan, by, question: unseenLine(block) ?? "", what: "", yes: d["update"] === true ? "Update" : "Install", no: "No", task: plan, install: true };
}

// these run beside one agent, so they go to the agent that asked; a skill goes to the person
const BESIDE: readonly string[] = ["plugin", "mcp_local", "mcp_remote"];
/** The agent it is installed for, if it is for one. An update stays where the old one is. */
const agentFor = (a: Ask, p: Plan): string | undefined => (a.yes === "Install" && BESIDE.includes(p.kind) && a.by.startsWith("agt_") ? a.by : undefined);
const what = (s: CardState, a: Ask, p: Plan): string => {
  const agent = agentFor(a, p);
  return agent ? `${p.name} for ${nameOf(s, agent)}` : p.name;
};

const list = (l: readonly string[] | undefined): string => (l && l.length ? l.join(", ") : "nothing");

export function installView(s: CardState, a: Ask, face: VNode | string | null): VNode {
  const p = s.plans?.[a.task!];
  const button = (cls: string, yes: boolean, text: string): VNode => h("button", { cls, act: "answer", data: { id: a.id, answer: yes ? "yes" : "no" }, attrs: { type: "button" } }, text);
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    face,
    h(
      "div",
      { cls: "qbody" },
      h("b", null, p ? `${a.yes} ${what(s, a, p)}?` : a.question),
      // the command is outside the box below: nothing may cut it or scroll it out of sight
      p?.runs ? h("div", { cls: "askrun" }, h("span", null, "It runs this command on the computer:"), h("code", null, shownCommand(p.runs))) : null,
      p
        // what it can touch comes first: the box scrolls, and a long summary must not push it out of sight
        ? h("div", { cls: "askwords whole" }, h("span", { cls: "cmd-on" }, `From ${p.repo}. It reaches ${list(p.needs.domains)} on the web and uses the keys: ${list(p.needs.vaultKeys)}.`), p.problems?.length ? h("span", { cls: "cmd-on" }, String(p.problems[0])) : null, h("span", { cls: "cmd-on askclamp", attrs: { tabindex: "0" } }, p.summary))
        : h("span", { attrs: { role: "status" } }, "Reading what it is…"),
      h("div", { cls: "prb" }, p ? button("do", true, a.yes) : null, button("undo", false, a.no)),
    ),
  );
}

// "Not now" lasts while this window is open; nothing is written down, so a new visit asks again
const later = new Set<string>();

export function createInstalls(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const seen = new Set<string>();
  const over = (a: Ask, result: string): void => {
    state.holds[a.task!] = { question: a.question, what: "", to: [], rows: [], closed: true, result } as HoldView;
  };
  return {
    read(a: Ask): void {
      const id = a.task!;
      if (seen.has(id)) return;
      seen.add(id);
      if (later.has(id)) return over(a, "Not installed.");
      void ctx.data.get("room.install.plan", { planId: id }).then(
        (got) => {
          if (!alive()) return;
          const p = got as Plan;
          (state.plans ??= {})[id] = p;
          if (p.state === "installed") over(a, `Installed ${p.name}.`);
          repaint();
        },
        () => {
          // not this person's to decide: only the line stays
          if (!alive()) return;
          over(a, a.question);
          repaint();
        },
      );
    },
    async press(a: Ask, yes: boolean): Promise<string | null> {
      const id = a.task!;
      const p = state.plans?.[id];
      if (!yes) {
        later.add(id);
        over(a, "Not installed.");
      } else {
        if (!p) return "Still reading what it is.";
        const agentId = agentFor(a, p);
        await ctx.data.act("room.install.apply", { planId: id, ...(agentId ? { agentId } : {}) });
        over(a, `Installed ${what(state, a, p)}.`);
      }
      repaint();
      return null;
    },
  };
}
