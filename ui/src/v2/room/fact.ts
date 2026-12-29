// What was asked and answered stays as one line where it was asked, with the answer and the time. A plan opens to its steps.
import type { Message } from "./queries.ts";
import { icon } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

export function factView(m: Ask, open: boolean): VNode {
  const said = m.answered === "yes" ? m.yes : m.no;
  const steps = m.plan?.steps;
  const head = [
    h("span", { cls: "g" }, icon(m.answered === "yes" ? "check" : "close")),
    h("span", { cls: "ft" }, said ? h("b", null, said, " ") : null, m.question),
    h("time", null, m.at),
  ];
  if (!steps?.length) return h("div", { cls: "fact" }, h("div", { cls: "fh" }, head));
  return h(
    "div",
    { cls: "fact" },
    h("button", { cls: "fh", act: "note", data: { id: m.id }, attrs: { type: "button", "aria-expanded": String(open) } }, head),
    open ? h("ol", { cls: "fold" }, steps.map((t) => h("li", null, t))) : null,
  );
}
