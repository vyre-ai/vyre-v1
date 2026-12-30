// A held mail is the mail itself. A call that only points at its words (a draft, a template) is written out when it is held: the card shows recipients, subject and text as they will go out, and the
// yes sends that copy. A draft changed while it waits writes the call out again, so the card comes back with the new words. Every held mail's words are then written out by Vyre (lib/clean-mail.ts).
import { cleanCall } from "../../lib/clean-mail.ts";
import type { PrincipalRef } from "./projections.ts";
import { holdNamesOf, titleAgain } from "./handlers/hold.ts";
import { matterLine, matterMove } from "./handlers/matter.ts";
import { actOf, payloadHasher, previewBlocks, reviseHoldInput, sha, withAbout } from "./projections.ts";
import type { GateCtx, Hold } from "./projections.ts";
import { standsFor } from "./stands.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const has = (v: unknown): boolean => typeof v === "string" && v !== "";
const SENDS_MAIL = new Set(["mail.send", "mail.send_as"]);

/** The call with its words written into it, or null to hold it as it came. `redrawn`: the draft changed while the call waited, so it is the draft that counts now. */
export async function asWritten(ctx: GateCtx, capName: string, input: unknown, redrawn = false): Promise<Obj | null> {
  const i = obj(input);
  if (!SENDS_MAIL.has(capName)) return null;
  let full: Obj | null = null;
  try {
    if (typeof i["draftId"] === "string") full = await ofDraft(ctx, capName, i, redrawn);
    else if (typeof i["templateKey"] === "string") full = await ofTemplate(ctx, i);
  } catch {
    full = null; // it cannot be read: the look at Allow finds that too, and nothing goes out
  }
  if (redrawn && !full) return null;
  const written = cleanCall(full ?? i);
  return written === i ? null : written;
}

async function ofDraft(ctx: GateCtx, capName: string, i: Obj, redrawn: boolean): Promise<Obj | null> {
  const out = obj(await ctx.call?.("mail.message.get", { messageId: i["draftId"] }));
  const m = obj(out["message"]);
  if (m["status"] !== "draft") return null;
  // an agent's draft goes out as it is stored, whatever the call says; a person's takes the words of the call, and the draft's only where the call has none
  const stored = capName === "mail.send" && typeof m["draftedByAgent"] === "string";
  // the files are always the draft's, because those are what a yes sends: the card names them and no others
  const { attachments: named, ...call } = i;
  const files = (Array.isArray(out["attachments"]) ? out["attachments"] : []).map((a) => obj(a)["fileId"]).filter(has);
  const carried = files.length ? { attachments: files } : {};
  if (!stored && !redrawn && (has(i["text"]) || has(i["html"])))
    return JSON.stringify(named ?? []) === JSON.stringify(files) ? null : { ...call, ...carried };
  const { to: _to, cc: _cc, bcc: _bcc, subject: _s, text: _t, html: _h, ...rest } = call;
  return {
    ...rest,
    ...carried,
    to: m["to"] ?? [],
    cc: m["cc"] ?? [],
    bcc: out["bcc"] ?? [],
    subject: m["subject"] ?? "",
    ...(has(out["text"]) ? { text: out["text"] } : {}),
    ...(has(out["html"]) ? { html: out["html"] } : {}),
    ...(typeof m["contactId"] === "string" ? { contactId: m["contactId"] } : {}),
  };
}

async function ofTemplate(ctx: GateCtx, i: Obj): Promise<Obj | null> {
  if (i["subject"] !== undefined || i["text"] !== undefined || i["html"] !== undefined) return null; // refused at send, in its own words
  const { templateKey, documentId, recordId, vars, ...rest } = i;
  const ask = { key: templateKey, ...(documentId ? { documentId } : {}), ...(recordId ? { recordId } : {}), ...(vars ? { vars } : {}) };
  const r = obj(await ctx.call?.("mail.template.preview", ask));
  if (typeof r["subject"] !== "string" || !Array.isArray(r["blanks"]) || r["blanks"].length > 0) return null;
  return { ...rest, subject: r["subject"], text: r["text"] ?? "", ...(has(r["html"]) ? { html: r["html"] } : {}) };
}

/** The approval is bound to a hash of the call, so a call written out again is hashed again. Null: it cannot be, and then the call stays as it is. */
export function rehash(capName: string, capVersion: number, next: unknown, principal: PrincipalRef, actingFor: string | undefined): string | null {
  return payloadHasher()?.(capName, capVersion, next, principal, actingFor) ?? null;
}

/** The draft of a held send changed: hold the new words instead, with the card drawn from them. False when that is not possible here. */
export async function rewriteHeld(ctx: GateCtx, h: Hold, note: string): Promise<boolean> {
  const next = await asWritten(ctx, h.capName, h.input, true);
  if (!next) return false;
  const payloadHash = rehash(h.capName, h.capVersion, next, h.principal, h.actingFor);
  if (!payloadHash) return false;
  const names = h.principal.kind === "agent" ? await holdNamesOf(ctx, h.capName, next) : undefined;
  // the changed draft may go to somebody else: the hold on the person moves with it, and the card says who else writes to them now
  const moveBack = await matterMove(ctx, h, next, "The draft was changed. Another agent is already writing to its new receiver about this, so nothing was sent.");
  try {
    const stands = await standsFor(ctx, h.capName, next, h);
    const title = await titleAgain(ctx, h, next, stands.files);
    const said = [await matterLine(ctx, h, next), note].filter((x) => x !== "").join("\n");
    await ctx.call?.("tasks.held_revise", { taskId: h.taskId, ...(title === undefined ? {} : { title }), blocks: withAbout(previewBlocks(actOf(h.act), h.capName, next, undefined, h.id, names, h.possiblySent), stands.about, said), payloadHash });
    if (title !== undefined) ctx.db.run("UPDATE gate_holds SET summary = ? WHERE id = ?", title, h.id);
  } catch (e) {
    moveBack();
    throw e;
  }
  reviseHoldInput(ctx.db, h, next, await sha(next), payloadHash, true);
  return true;
}
