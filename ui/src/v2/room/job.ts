// A job an agent made in the chat (an Automation): its card says what it does and whether it is on, with Turn on, Test and Open. A new job starts switched off, so this card is how a person learns that.
import { UNTIL_ON } from "../../../../lib/describe-flow.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Message } from "./queries.ts";
import { vakCard } from "./vak.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export type JobMessage = Extract<Message, { k: "job" }>;
export type JobPress = "job-on" | "job-test" | "job-open";

const SAYS: Record<NonNullable<JobMessage["status"]>, string> = {
  draft: "Not turned on yet. Nothing runs until you turn it on.",
  off: "Off. Nothing runs until you turn it on.",
  paused: "Paused. Nothing runs until you turn it on.",
  on: "On.",
};

const press = (act: JobPress, id: string, label: string, cls: string): VNode => h("button", { cls, act, data: { id }, attrs: { type: "button" } }, label);

export function jobView(m: JobMessage, face: VNode): VNode {
  const off = m.status !== undefined && m.status !== "on";
  const body = m.status === "on" ? m.body.replaceAll(UNTIL_ON, "") : m.body;
  return vakCard({
    cls: "job" + (off ? "" : " set"),
    data: { key: m.id },
    ...(m.by ? { by: m.by } : {}),
    face,
    title: m.name,
    sub: "Automation",
    body: [body ? h("span", { cls: "jb" }, body) : null, m.status ? h("span", { cls: "js", attrs: { role: "status" } }, SAYS[m.status]) : null],
    buttons: [...(off ? [press("job-on", m.id, "Turn on", "do")] : []), ...(m.status ? [press("job-test", m.id, "Test", "undo")] : []), press("job-open", m.id, "Open", "undo")],
  });
}

/** What a press does. Test shows its result on the job's own page, so it opens that. The message is marked on at once; the next read says what is true. */
export async function pressJob(ctx: SurfaceCtx, m: JobMessage, act: JobPress): Promise<void> {
  if (act === "job-on") {
    await ctx.data.act("room.job.on", { job: m.job });
    m.status = "on";
    return;
  }
  if (act === "job-test") await ctx.data.act("room.job.test", { job: m.job });
  ctx.onOpen({ kind: "loop", id: m.job, title: m.name });
}
