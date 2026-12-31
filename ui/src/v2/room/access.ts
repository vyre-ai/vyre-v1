// Somebody asks for access in a chat: the card for the one who may decide. Who asks, for what and how much is read from the server's request, never from the message, because an agent can write a message.
// Everybody else reads one quiet line that does not name the thing: they may not know it is there. The name in the message is not used, not even there.
import type { SurfaceCtx } from "../surface.ts";
import { withTask } from "./away.ts";
import { createFollows } from "./follow.ts";
import type { AccessNeed, Message } from "./queries.ts";
import { unseenLine } from "./unseen.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Base = { id: string; day: string; at: string; ts?: number };

/** The card a request for access adds, or none for a block without a request. */
export function accessMessage(block: { type: string; data?: unknown }, base: Base, by: string): Ask | null {
  const id = (block.data as { requestId?: unknown } | undefined)?.requestId;
  if (block.type !== "access_request" || typeof id !== "string" || !id) return null;
  return { ...base, k: "ask", id: "access:" + id, by, question: unseenLine({ type: block.type }) ?? "", what: "", yes: "Allow", no: "Don't allow", task: id, access: true };
}

const TO: Record<AccessNeed["level"], string> = { view: "see", use: "use", edit: "change", manage: "manage" };

export function createAccess(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const follows = createFollows(ctx, "room.need.access", alive);
  const show = (ask: Ask) => (n: AccessNeed | null): void => {
    const id = ask.task ?? "";
    const plain = { question: ask.question, what: "", to: [], rows: [] };
    if (n?.mine && n.state === "waiting") state.holds[id] = withTask({ ...plain, access: n }, n, `access to the ${n.kind} ${n.name}`);
    else {
      const result = !n || n.state === "waiting" ? ask.question : `${n.state === "granted" ? "Access given" : "Access not given"}: ${n.name}`;
      state.holds[id] = { ...plain, closed: true, result };
    }
    delete state.checking[id];
    repaint();
  };
  const of = (ask: Ask) => follows.of<AccessNeed>(ask.task ?? "", show(ask));
  return {
    load: (ask: Ask): Promise<void> => of(ask).load(),
    read(ask: Ask): void {
      const id = ask.task ?? "";
      if (follows.has(id)) return;
      state.checking[id] = true;
      of(ask).start();
    },
    /** Allow gives what the card says and no more. */
    async answer(ask: Ask, yes: boolean): Promise<null> {
      const id = ask.task ?? "";
      const n = state.holds[id]?.access;
      if (!n) return null;
      try {
        await ctx.data.act(yes ? "room.access.give" : "room.access.no", yes ? { id, level: n.level } : { id });
      } catch (e) {
        // decided by somebody else while this press was away: the card says so, not the refusal
        await of(ask).load(true);
        if (state.holds[id]?.access) throw e;
        return null;
      }
      await of(ask).load(true);
      return null;
    },
    stop: follows.stop,
  };
}

export function accessView(a: Ask, n: AccessNeed, who: string, face: VNode): VNode {
  const button = (cls: string, answer: string, text: string): VNode => h("button", { cls, act: "answer", data: { id: a.id, answer }, attrs: { type: "button" } }, text);
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    face,
    h("div", null, h("b", null, `${who} asks to ${TO[n.level]} the ${n.kind} ${n.name}`), n.note ? h("span", null, n.note) : null, h("div", { cls: "prb" }, button("do", "yes", a.yes), button("undo", "no", a.no))),
  );
}
