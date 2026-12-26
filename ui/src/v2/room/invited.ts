// The link of an invitation an agent asked for. Whoever holds it can join, so it is on the screen of the person who pressed Allow and nowhere else: never in the chat, never saved, gone with Done or a reload.
import { inviteLink } from "../settings/people-words.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface Invited {
  link: string;
  email: string;
}
/** By the task that was allowed, with the chat it was allowed in. */
export type InvitedLinks = Record<string, Invited & { thread: string }>;

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/** The link in the answer to Allow, when what was allowed is an invitation. */
export function invitedOf(raw: unknown): { invited?: Invited } {
  const sent = obj(obj(obj(raw)["result"])["sent"]);
  const email = obj(sent["invite"])["email"];
  if (typeof sent["link"] !== "string" || typeof email !== "string") return {};
  return { invited: { link: inviteLink(sent["link"]), email } };
}

export const invitedViews = (links: InvitedLinks | undefined, thread: string): VNode[] =>
  Object.entries(links ?? {})
    .filter(([, i]) => i.thread === thread)
    .map(([task, i]) =>
      h("div", { cls: "askc", data: { invited: task }, attrs: { role: "status" } },
        h("div", null,
          h("b", null, i.email + " is invited"),
          h("span", null, "Send them this link now. Only you see it, and it is not shown again."),
          h("div", { cls: "prb" },
            h("code", { cls: "ilink" }, i.link),
            h("button", { cls: "do", act: "copy-code", attrs: { type: "button" } }, "Copy"),
            h("button", { cls: "undo", act: "invited-done", data: { id: task }, attrs: { type: "button" } }, "Done"),
          ),
        ),
      ),
    );
