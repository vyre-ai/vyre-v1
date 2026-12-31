// The edit of a held message (lane l-chrome2a). A hold is the exact call that will be made when the person approves, and the approval is bound to a hash of it, so changing what a held message says
// means changing the stored call and making the hash again; the card (a task) changes with it. Only a person who may handle the hold edits it, never the agent that made it, and only what can be said:
// a message, an email, a text, a post. What is sent after Approve is the edited text, and the Gate's event says who edited it.
import { isAddress, outwardOf, withBody, withTitle } from "../../../lib/outward.ts";
import type { MailEdit } from "../../../lib/outward.ts";
import { formattedOf, hasWords, wordsOf } from "../../../lib/clean-mail.ts";
import { sameAsRead } from "./approve.ts";
import { unnamedReceiver } from "../unnamed.ts";
import { holdNamesOf, titleAgain } from "./hold.ts";
import { linkedHold } from "./linked.ts";
import { matterLine, matterMove } from "./matter.ts";
import { standsFor } from "../stands.ts";
import { getHold, mayHandle, payloadHasher, previewBlocks, raise, reviseHoldInput, sha, withAbout } from "../projections.ts";
import { actOf } from "../projections.ts";
import type { GateCtx } from "../projections.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function holdsRevise(ctx: GateCtx, input: In): Promise<unknown> {
  const h = await linkedHold(ctx, input.holdId, input.taskId);
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.no_grant", "Only a person edits what is about to be sent for them.");
  if (!mayHandle(ctx, h)) raise(ctx, "permission.no_grant", "That is not yours to edit.");
  if (h.state !== "held")
    raise(ctx, "validation.precondition_failed", `This hold is ${h.state} already.`, {
      reason: "not_held",
      state: h.state,
    });
  if (h.sendingAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This is being sent right now.", { reason: "sending" });
  const was = outwardOf(h.capName, h.input);
  if (!was)
    raise(
      ctx,
      "validation.precondition_failed",
      "Only a message or a calendar event can be edited before it is sent.",
      { reason: "not_a_message" },
    );
  const mail = mailEdit(ctx, was!.channel, input);
  const body = mail.html !== undefined ? wordsOf(mail.html) : String(input.body ?? "");
  // a calendar event may have no agenda; a message needs its words
  if (!hasWords(body) && !was!.event)
    raise(ctx, "validation.precondition_failed", "A message needs words. Use Don't send to stop it.", {
      reason: "empty",
    });
  const title = typeof input.title === "string" ? input.title.trim() : undefined;
  if (title !== undefined && (!was!.event || title === ""))
    raise(ctx, "validation.precondition_failed", "An event needs a title.", { reason: "empty_title" });
  const withWords = withBody(h.capName, h.input, body, mail);
  const next = title !== undefined && withWords ? withTitle(h.capName, withWords, title) : withWords;
  const hash = payloadHasher();
  if (!next || !hash || !ctx.call)
    raise(ctx, "internal.unavailable", "Editing is not available right now.", { service: "payload_hash" });
  const inputHash = await sha(next);
  const payloadHash = (hash as NonNullable<typeof hash>)(h.capName, h.capVersion, next, h.principal, h.actingFor);
  // an edit is of what was read: if anything the call carries changed since the card was drawn, the card is drawn again and the edit is refused
  const read = await sameAsRead(ctx, h);
  const at = ctx.now();
  const a = actOf(h.act);
  /* The stored call first, then the card: a yes given to the old words then no longer opens it, and a send that has already started keeps the hold as it is. */
  const before = { input: h.input, inputHash: h.inputHash, payloadHash: h.payloadHash };
  const moveBack = await matterMove(ctx, h, next);
  if (!reviseHoldInput(ctx.db, h, next, inputHash, payloadHash)) {
    moveBack();
    const now = getHold(ctx, h.id);
    raise(ctx, "validation.precondition_failed", now.state !== "held" ? `This hold is ${now.state} already.` : now.sendingAt !== undefined ? "This is being sent right now." : "Someone else just changed this. Read it again.", {
      reason: now.state !== "held" ? "not_held" : now.sendingAt !== undefined ? "sending" : "changed",
    });
  }
  let stands: Awaited<ReturnType<typeof standsFor>>;
  let saved = false;
  let heading: string | undefined;
  try {
    // a mail held from a saved draft sends that draft, so the edit is saved into it before anything is read again
    if (was!.channel === "email" && typeof next!["draftId"] === "string") await saveDraft(ctx, next!, `revise:${h.id}:${inputHash}:${at}`).then(() => void (saved = true));
    stands = await standsFor(ctx, h.capName, next, h);
    // a file put into the draft while it was being saved was on no card
    if (JSON.stringify(stands.files) !== JSON.stringify(read.files))
      raise(ctx, "validation.precondition_failed", "This changed while you edited it. Read it again.", { reason: "changed" });
    heading = await titleAgain(ctx, h, next, stands.files);
    await (ctx.call as NonNullable<typeof ctx.call>)("tasks.held_revise", {
      taskId: h.taskId,
      ...(heading === undefined ? {} : { title: heading }),
      blocks: withAbout(
        previewBlocks(
          a,
          h.capName,
          next,
          { by: ctx.principal.id, at },
          h.id,
          h.principal.kind === "agent" ? await holdNamesOf(ctx, h.capName, next) : undefined,
          h.possiblySent,
          h.step ? unnamedReceiver(next, h.capName, h.step.filled === true) : undefined,
        ),
        stands.about,
        await matterLine(ctx, h, next),
      ),
      payloadHash,
    });
  } catch (e) {
    moveBack();
    reviseHoldInput(ctx.db, h, before.input, before.inputHash, before.payloadHash);
    // the draft is what a yes sends, so it gets its old words back; if it will not take them, the next yes sees it changed and draws the card again
    if (saved) await saveDraft(ctx, before.input as Record<string, unknown>, `revise:${h.id}:back:${at}`).catch(() => ctx.db.run("UPDATE gate_holds SET error = ? WHERE id = ?", "The draft kept the edited words. Read it again before you allow it.", h.id));
    throw e;
  }
  // the first edit keeps what the agent wrote; a later one must not put the person's own words in its place
  ctx.db.run("UPDATE gate_holds SET stands = ?, summary = ?, edited = 1, first_words = COALESCE(first_words, ?) WHERE id = ?", stands.mark, heading ?? h.summary, was!.body ?? "", h.id);
  ctx.emit(
    "gate.revised",
    `task/${h.taskId}`,
    {
      holdId: h.id,
      act: h.act,
      taskId: h.taskId,
      by: ctx.principal.id,
      was: was!.body ?? "",
      now: body,
    },
    { vis: "participants" },
  );
  return { ok: true, edited: at };
}

/** The recipients, subject and formatted words of an email edit, checked. Only an email has them. */
function mailEdit(ctx: GateCtx, channel: string, input: In): MailEdit {
  const given = ["to", "cc", "subject", "html"].filter((k) => input[k] !== undefined);
  if (given.length && channel !== "email")
    raise(ctx, "validation.precondition_failed", "Only an email has these.", { reason: "not_an_email" });
  const list = (v: unknown): string[] => (v as unknown[]).map((x) => String(x).trim());
  const mail: MailEdit = {};
  if (input.to !== undefined) mail.to = list(input.to);
  if (input.cc !== undefined) mail.cc = list(input.cc);
  const bad = [...(mail.to ?? []), ...(mail.cc ?? [])].find((a) => !isAddress(a));
  if (bad !== undefined)
    raise(ctx, "validation.precondition_failed", `${bad || "That"} is not an email address.`, { reason: "bad_address" });
  if (mail.to && mail.to.length === 0)
    raise(ctx, "validation.precondition_failed", "An email needs someone to go to.", { reason: "no_recipient" });
  if (input.subject !== undefined) mail.subject = String(input.subject);
  // twice, so that what is stored is a form that stays the same when it is written out again at Send
  if (input.html !== undefined) mail.html = formattedOf(formattedOf(String(input.html)));
  return mail;
}

async function saveDraft(ctx: GateCtx, call: Record<string, unknown>, key: string): Promise<void> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Editing is not available right now.", { service: "call" });
  const { mailboxId, draftId, to, cc, subject, text, html } = call;
  await (ctx.call as NonNullable<typeof ctx.call>)("mail.draft", {
    mailboxId,
    draftId,
    to,
    cc: cc ?? [],
    subject,
    text,
    ...(html !== undefined ? { html } : {}),
    idempotencyKey: key,
  });
}
