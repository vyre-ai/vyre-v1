// portal.file_link: a short-lived link to one file for one outside account (spec 3.6 Client portal: "short-lived scoped file links"; ARCH 7.6).
// Scope: the file must be named by a field of a record the account may see (its linked record, or rows that point at it), cut by the account's row rule.
// Nothing else is reachable: a file that no visible record names is "not found" to the account, however it was guessed. Confidential and Restricted files are never linked.
// Whoever made it must still see the file, and the public link setting must let them, at each opening.
// The link is a random 256-bit token; only its SHA-256 is stored, in portal_magic with the file and its maker in the purpose. Opening it is portal.file_open, which only the host calls, for /portal/files/<token>.
// @reads ../../migrations/0001_portal_accounts.sql

import type { Ctx } from "../../../../packages/contracts/src/ctx.ts";
import { isHostService } from "../../../../lib/trust.ts";
import { newToken, sha256hex } from "../accounts.ts";
import { fail, isNull, linkedAccount, num, one, rec, reqInt, reqStr, str, visibleRecords } from "./shared.ts";
import type { LinkedAccount } from "./shared.ts";

const MAX_MINUTES = 24 * 60;
const FILE_ID = /^fil_[a-z0-9_]+$/;
const PURPOSE = "file:";
/** Files labelled Confidential (2) or Restricted (3) are not given to outside accounts. */
const MAX_LABEL = 1;

function mentions(value: unknown, fileId: string, depth = 0): boolean {
  if (depth > 4) return false;
  if (value === fileId) return true;
  if (Array.isArray(value)) return value.some((v) => mentions(v, fileId, depth + 1));
  if (typeof value === "object" && value !== null) {
    const o = value as Record<string, unknown>;
    return o.fileId === fileId || o.id === fileId;
  }
  return false;
}

/** Who made a link, kept with its file so the same question can be asked when it is opened: `file:<fileId>|<maker>|<acting for>`. */
interface Maker {
  madeBy: string;
  actingFor: string | undefined;
}

const WHY = {
  sees: ["permission.no_grant", "Whoever made this link can no longer see that file."],
  label: ["permission.above_clearance", "That file is too sensitive to share with an outside account."],
  setting: ["permission.role_lacks_permission", "Only admins may make links for people outside this Space, or those links are off."],
} as const;

/** The file, if this account may be given it now: a record it sees names it, it is not deleted, its label allows it, and whoever makes or made the link may still hand it out. */
async function shareable(ctx: Ctx, acct: LinkedAccount, fileId: string, maker: Maker): Promise<{ name: string }> {
  const visible = await visibleRecords(ctx, acct);
  if (!visible.some((r) => Object.values(r.fields).some((v) => mentions(v, fileId)))) {
    fail(ctx, "permission.not_found", "That file is not available to this account.");
  }
  const got = (await ctx.call("files.get", { fileId })) as {
    file?: { name?: unknown; label?: unknown; deletedAt?: unknown };
  };
  const file = got.file;
  if (!file || (file.deletedAt !== undefined && file.deletedAt !== null))
    fail(ctx, "validation.not_found", "That file does not exist.");
  if (typeof file.label === "number" && file.label > MAX_LABEL)
    fail(ctx, "permission.above_clearance", "That file is too sensitive to share with an outside account.");
  // the label that really counts, the maker and the public link setting are access's to answer: a label set on a folder or a file there is not on the file row
  const may = (await ctx.call("access.client_link", {
    madeBy: maker.madeBy,
    ...(maker.actingFor === undefined ? {} : { actingFor: maker.actingFor }),
    target: { type: "file", id: fileId },
  })) as { ok?: unknown; why?: keyof typeof WHY };
  if (may.ok !== true) {
    const [code, message] = WHY[may.why ?? "sees"];
    fail(ctx, code, message);
  }
  return { name: str(file.name) };
}

async function fileLink(ctx: Ctx, input: unknown): Promise<{ url: string; expiresAt: number }> {
  const o = rec(ctx, input);
  const acct = linkedAccount(ctx, reqStr(ctx, o, "accountId"));
  const fileId = reqStr(ctx, o, "fileId");
  if (!FILE_ID.test(fileId)) fail(ctx, "validation.bad_input", "That is not a file id.", { field: "fileId" });
  const minutes = reqInt(ctx, o, "expiresInMinutes", 1, MAX_MINUTES);

  const maker: Maker = { madeBy: ctx.principal.id, actingFor: ctx.actingFor };
  await shareable(ctx, acct, fileId, maker);

  const now = ctx.now();
  const expiresAt = now + minutes * 60_000;
  const token = newToken();
  // Expired file links of this account are dropped here, so the table does not grow without bound.
  for (const m of ctx.db.all("SELECT * FROM portal_magic WHERE account_id = ?", acct.id) as Record<string, unknown>[]) {
    if (str(m.purpose).startsWith(PURPOSE) && num(m.expires_at) <= now)
      ctx.db.run("DELETE FROM portal_magic WHERE token_hash = ?", str(m.token_hash));
  }
  ctx.db.run(
    "INSERT INTO portal_magic (token_hash, account_id, purpose, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    await sha256hex(token),
    acct.id,
    `${PURPOSE}${fileId}|${maker.madeBy}|${maker.actingFor ?? ""}`,
    expiresAt,
    null,
    now,
  );
  return { url: `/portal/files/${token}`, expiresAt };
}

/**
 * Open a file link: returns the file and the account it was made for. Unknown, expired and wrong-purpose tokens, and links of an account that has since been
 * disabled or unlinked, are all the same refusal.
 */
export async function redeemFileLink(ctx: Ctx, token: string): Promise<{ fileId: string; accountId: string; maker: Maker }> {
  const bad = (): never => fail(ctx, "auth.invalid_code", "This link is wrong or has expired. Ask for a new one.");
  if (token.length === 0 || token.length > 200) return bad();
  const m = one(ctx, "SELECT * FROM portal_magic WHERE token_hash = ?", await sha256hex(token));
  if (!m || !str(m.purpose).startsWith(PURPOSE) || num(m.expires_at) <= ctx.now()) return bad();
  const a = one(ctx, "SELECT * FROM portal_account WHERE id = ?", str(m.account_id));
  if (!a || a.state !== "active" || isNull(a.record_id)) return bad();
  const [fileId = "", madeBy = "", actingFor = ""] = str(m.purpose).slice(PURPOSE.length).split("|");
  if (madeBy === "") return bad();
  return { fileId, accountId: str(a.id), maker: { madeBy, actingFor: actingFor === "" ? undefined : actingFor } };
}

/** The bytes behind a link, for the page the client opens. What the account may see is checked again now, not only when the link was made. */
async function fileOpen(ctx: Ctx, input: unknown): Promise<{ name: string; mime: string; base64: string }> {
  if (!isHostService(ctx.principal))
    fail(ctx, "permission.role_lacks_permission", "Only the server opens a file link.", { reason: "system_only" });
  const { fileId, accountId, maker } = await redeemFileLink(ctx, reqStr(ctx, rec(ctx, input), "token"));
  const { name } = await shareable(ctx, linkedAccount(ctx, accountId), fileId, maker);
  const got = (await ctx.call("files.read", { fileId, as: "base64" })) as { mime?: unknown; base64?: unknown };
  if (typeof got.base64 !== "string") fail(ctx, "validation.not_found", "That file does not exist.");
  return { name, mime: str(got.mime), base64: got.base64 };
}

export const fileLinkHandlers = {
  "portal.file_link": (ctx: Ctx, input: unknown) => fileLink(ctx, input),
  "portal.file_open": (ctx: Ctx, input: unknown) => fileOpen(ctx, input),
};
