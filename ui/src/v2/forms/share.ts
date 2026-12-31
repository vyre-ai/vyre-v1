// What a write says back to a person, and how the link of a live form is fetched and copied.
import { linkOrigin } from "../sign/draft.ts";
import type { SurfaceCtx } from "../surface.ts";
import { heldTask, wholeLink } from "./model.ts";
import type { Published } from "./queries.ts";
import type { Note } from "./views.ts";

export const NO_LINK = "This Space has no public address yet, so there is no link to give. Set one under Console, Network, then copy again.";
export const WAITING = "is waiting for a yes before it happens.";
export type Links = { link: string; embed: string };

/** What a refusal says to a person, and where to look when it waits for one. */
export const refusal = (e: unknown): Note => {
  const x = e as { sentence?: unknown; code?: unknown } | null;
  const text = typeof x?.sentence === "string" && x.sentence ? x.sentence : "That did not work. Try again.";
  return x?.code === "permission.needs_approval" ? { text, bad: true, task: "" } : { text, bad: true };
};

/** The link of a live form is the publish answer again. The clipboard is handed the words while they are still on their way, so call this straight from the press. */
export async function copyLink(ctx: SurfaceCtx, formId: string, what: keyof Links, known: Links | null): Promise<{ link: Links | null; note: Note }> {
  let stop: Note | null = null;
  const got: Promise<Links> = known
    ? Promise.resolve(known)
    : ctx.data.act("forms.publish", { formId }).then((out) => {
        const task = heldTask(out);
        const whole = task ? null : wholeLink(out as Published, linkOrigin());
        if (whole) return whole;
        stop = task ? { text: `Getting the link ${WAITING}`, task } : { text: NO_LINK, bad: true };
        throw new Error("no link");
      });
  const copied = ctx.copy ? ctx.copy(got.then((l) => l[what])).then(() => true, () => false) : Promise.resolve(false);
  const ok = await copied;
  try {
    const link = await got;
    return { link, note: { text: ok ? (what === "link" ? "Link copied." : "Embed code copied.") : "It could not be copied for you. Select it below and copy it." } };
  } catch (e) {
    return { link: null, note: stop ?? refusal(e) };
  }
}
