// The writes that take more than one call.
import { deviceZone } from "../../../../lib/zones.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Designer } from "./design.ts";
import { heldTask } from "./model.ts";
import type { Asked } from "./queries.ts";
import { WAITING } from "./share.ts";
import type { Note } from "./views.ts";

/** What changed on an open form: its name, its questions, then its design. */
export async function saveForm(ctx: SurfaceCtx, formId: string, o: { name: string | null; fields: Asked[] | null; design: Designer }): Promise<Note[]> {
  const said: Note[] = [];
  if (o.name !== null) {
    const task = heldTask(await ctx.data.act("forms.update", { formId, name: o.name }));
    if (task) said.push({ text: `The new name ${WAITING}`, task });
  }
  if (o.fields) {
    const task = heldTask(await ctx.data.act("forms.fields_set", { formId, fields: o.fields }));
    if (task) said.push({ text: `The change to the questions ${WAITING}`, task });
  }
  said.push(...(await o.design.save(formId, (cap, input) => ctx.data.act(cap, input))));
  return said;
}

/** A booking page is hosted by whoever makes it, in their own time zone. */
export async function bookingInput(ctx: SurfaceCtx, o: { name: string; recordType: string; lengthMinutes: number; bufferMinutes: number; idempotencyKey: string }): Promise<unknown> {
  const me = (await ctx.data.get("session.me")) as { id: string } | null;
  return { ...o, hostIds: me ? [me.id] : [], timeZone: deviceZone() };
}
