// "Send by itself" (modules/gate/handlers/offer.ts): after two sends a person allowed without changes, the chat asks the one who said yes whether the next may go without asking. It stands where an invitation link stands, because the card it follows has left.
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface SendOffer {
  agentId: string;
  act: "send" | "post";
  target: string;
  sender?: string;
}
/** By the task that was allowed, with the chat it was allowed in. `said`: pressed, and this is what is true now. */
export type SendOffers = Record<string, SendOffer & { thread: string; who: string; said?: string }>;

export const offerViews = (offers: SendOffers | undefined, thread: string): VNode[] =>
  Object.entries(offers ?? {})
    .filter(([, o]) => o.thread === thread)
    .map(([task, o]) => {
      const many = o.act === "post" ? "posts" : "messages";
      const button = (cls: string, label: string, keep: boolean): VNode => h("button", { cls, act: "send-offer", data: { id: task, ...(keep ? { keep: "1" } : {}) }, attrs: { type: "button" } }, label);
      return h("div", { cls: "askc", data: { ask: "offer:" + task, sendoffer: task }, attrs: { role: "status" } },
        h("div", null,
          h("b", null, o.said ?? `Send the next ${many} to ${o.target} without asking?`),
          o.said ? null : h("span", null, `You allowed ${o.who}'s last two without changes. This is only for ${o.who} ${o.act === "post" ? "posting" : "writing"} to ${o.target} from this chat. ${o.who} still asks before sending a file or a link. After reading an email or web page, ${o.who} asks again until you write here.`),
          o.said ? null : h("div", { cls: "prb" }, button("do", "Send by itself", false), button("undo", "Keep asking", true)),
        ),
      );
    });
