// esign: the mail to the next signer. A signature opens the turn (tokens.ts openTurn) and the host calls esign.invite_next as the sender with the one-time pass. It mails only the people the sender agreed to,
// from the mailbox the first mails left from, with everything checked again just before each mail. A mail that may have gone out is never sent twice: the sender is told, and can remind.
// @reads ../migrations/0005_esign_turn.sql

import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { isHostService } from "../../../lib/trust.ts";
import { fail, isNull, many, mustEnvelope, num, one, rec, reqStr, soft, str, tellThread } from "./send.ts";
import { agreedHash, newToken, sha256Hex } from "./tokens.ts";
import { event, invite, isWaiting, linkOf, plain, spaceInfo } from "./vyre.ts";
import type { SpaceInfo } from "./vyre.ts";

type Row = Record<string, unknown>;
type Outcome = "mailed" | "skip" | "no_email" | "blocked" | "changed" | "unsure";
/** how long a turn may stay open before the sender is told that its mail may not have gone out */
const LOST_MS = 10 * 60_000;

const envelope = (ctx: Ctx, id: string): Row | undefined => one(ctx, "SELECT * FROM esign_envelope WHERE id = ?", id);
const isOpen = (r: Row | undefined): boolean => str(r?.status) === "sent" || str(r?.status) === "viewed";
const running = (ctx: Ctx, env: Row | undefined): boolean => isOpen(env) && num(env?.expires_at) >= ctx.now();

/** The people whose turn it is and who have no mail about it yet: neither the first one nor the sender's own reminder since the turn came. */
function pending(ctx: Ctx, env: Row): Row[] {
  const open = many(ctx, "SELECT * FROM esign_vsigner WHERE envelope_id = ? ORDER BY order_no, idx", env.id).filter(
    isOpen,
  );
  return open.filter(
    (s) =>
      s.order_no === open[0]?.order_no &&
      !one(
        ctx,
        "SELECT seq FROM esign_event WHERE envelope_id = ? AND signer_idx = ? AND (kind = ? OR (kind = ? AND at >= ?))",
        env.id,
        s.idx,
        "mailed",
        "reminded",
        num(env.turn_at),
      ),
  );
}

const WORDS: Record<Exclude<Outcome, "mailed" | "skip">, (who: string, title: string) => string> = {
  no_email: (who, title) => `It is ${who}'s turn to sign ${title}. There is no email for them, so send them their link.`,
  blocked: (who, title) => `It is ${who}'s turn to sign ${title}. They could not be emailed, so send them their link.`,
  changed: (who, title) => `${title} changed after you sent it, so ${who} was not emailed. Check it before you go on.`,
  unsure: (who, title) => `The email may not have reached ${who}. It is their turn to sign ${title}. You can remind them.`,
};
/** Tells the sender, in Needs you and in the chat it was sent from, who still waits for a link and why: one line for each reason. */
async function tell(ctx: Ctx, envId: string, signers: Row[], outcomes: Outcome[]): Promise<void> {
  const env = mustEnvelope(ctx, envId);
  const to = str(envelope(ctx, envId)?.created_by);
  for (const why of ["no_email", "blocked", "changed", "unsure"] as const) {
    const who = signers.filter((_, i) => outcomes[i] === why);
    if (who.length === 0) continue;
    const title = WORDS[why](who.map((s) => plain(str(s.name))).join(", "), plain(env.title));
    const key = `sig-turn-${why}-${num(who[0]?.order_no)}`;
    if (to.startsWith("usr_"))
      await soft(ctx, "telling the sender whose turn it is", () =>
        ctx.call("notifications.send", {
          to,
          kind: "unblock.requested",
          subject: { type: "file", id: env.fileId },
          title,
          collapseKey: `esign:${key}:${envId}`,
        }),
      );
    await tellThread(ctx, env, title, key);
  }
}

/** Is this person still allowed to send from this mailbox: they work here, and the mailbox is there and theirs to use. */
async function maySend(ctx: Ctx, person: string, mailboxId: string): Promise<{ provider?: string } | null> {
  try {
    const who = (await ctx.call("access.principals.get", { principal: { kind: "person", id: person } })) as {
      principal?: { status?: unknown };
    };
    if (who.principal?.status !== "active") return null;
    const r = (await ctx.call("comms.senders.list", { channel: "email" })) as {
      senders?: { id: string; usable?: boolean; provider?: string }[];
    };
    return (r.senders ?? []).find((s) => s.id === mailboxId && s.usable === true) ?? null;
  } catch (e) {
    ctx.log.warn("esign: the sender could not be checked", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

async function mailOne(ctx: Ctx, envId: string, s: Row, claim: string, space: SpaceInfo): Promise<Outcome> {
  if (isNull(s.email)) return "no_email";
  const token = newToken();
  const mark = await sha256Hex(token);
  const took = ctx.db.run(
    "UPDATE esign_vsigner SET mail_hash = ? WHERE envelope_id = ? AND idx = ? AND mail_hash IS NULL AND status IN (?, ?)",
    mark,
    envId,
    s.idx,
    "sent",
    "viewed",
  );
  if (took.changes !== 1) return "skip";
  /** Nothing was sent: the link nobody has stops working. */
  const stop = (why: Outcome): Outcome => {
    ctx.db.run("UPDATE esign_vsigner SET mail_hash = NULL WHERE mail_hash = ?", mark);
    return why;
  };
  // the turn is still this one, the time has not run out and this person has not been reminded, signed or stopped meanwhile
  const stands = (): boolean => {
    const env = envelope(ctx, envId);
    const now = one(ctx, "SELECT * FROM esign_vsigner WHERE mail_hash = ?", mark);
    return running(ctx, env) && env?.turn_hash === claim && isOpen(now) && !isWaiting(ctx, envId, num(now?.order_no));
  };
  if (!stands()) return stop("skip");
  const env = envelope(ctx, envId) as Row;
  const link = linkOf(num(s.idx), str(s.name), str(s.email), token);
  if (isNull(env.mailbox_id) || !link.url) return stop("blocked");
  const mailbox = await maySend(ctx, str(env.created_by), str(env.mailbox_id));
  if (mailbox === null) return stop(stands() ? "blocked" : "skip");
  // what is mailed is read together with what is compared, and nothing waits between the last look and the mail
  const e = envelope(ctx, envId) as Row;
  const to = one(ctx, "SELECT name, email FROM esign_vsigner WHERE envelope_id = ? AND idx = ?", envId, s.idx) as Row;
  const agreed = await agreedHash(ctx, envId);
  if (!stands()) return stop("skip");
  if (agreed !== e.agreed_sha256) return stop("changed");
  const ok = await invite(
    ctx,
    { mailboxId: str(e.mailbox_id), ...(mailbox.provider ? { provider: mailbox.provider } : {}) },
    {
      id: envId,
      title: str(e.title),
      message: isNull(e.message) ? null : str(e.message),
      expiresAt: num(e.expires_at),
      senderName: str(e.sender_name) || "Someone",
      fileId: str(e.file_id),
      kind: "request",
    },
    space,
    { name: str(to.name), email: str(to.email) },
    link,
    `esign-turn-${envId}-${num(s.idx)}`,
  );
  if (!ok) return "unsure";
  event(ctx, envId, num(s.idx), "mailed");
  return "mailed";
}

/** esign.invite_next: called by the host after a signature, as the sender. When that call is refused the host calls as itself, and then nobody is mailed: the sender is told whose turn it is. */
export async function inviteNext(ctx: Ctx, input: unknown): Promise<{ mailed: number }> {
  const o = rec(ctx, input);
  const envId = reqStr(ctx, o, "envelopeId");
  const hash = await sha256Hex(reqStr(ctx, o, "pass"));
  const refuse = (): never => fail(ctx, "permission.no_grant", "Only the server can send this mail.");
  const host = isHostService(ctx.principal);
  const env = envelope(ctx, envId);
  const sender = ctx.principal.kind === "person" && !ctx.actingFor && ctx.principal.id === env?.created_by;
  if (!env || (!host && !sender)) return refuse();
  const claim = `claimed:${hash}`;
  const took = ctx.db.run(
    "UPDATE esign_envelope SET turn_hash = ? WHERE id = ? AND turn_hash = ?",
    claim,
    envId,
    hash,
  );
  if (took.changes !== 1) return refuse();
  const outcomes: Outcome[] = [];
  let people: Row[] = [];
  if (running(ctx, env)) {
    people = pending(ctx, env);
    const space = await spaceInfo(ctx);
    for (const s of people)
      outcomes.push(host ? (isNull(s.email) ? "no_email" : "blocked") : await mailOne(ctx, envId, s, claim, space));
    await tell(ctx, envId, people, outcomes);
  }
  ctx.db.run("UPDATE esign_envelope SET turn_hash = NULL WHERE id = ? AND turn_hash = ?", envId, claim);
  return { mailed: outcomes.filter((x) => x === "mailed").length };
}

/** The clock: a turn whose mail was never finished (the server stopped in between) is closed and told to the sender, once. Nothing is mailed from here. */
export async function turnsLost(ctx: Ctx): Promise<{ told: number }> {
  let told = 0;
  for (const env of many(
    ctx,
    "SELECT * FROM esign_envelope WHERE turn_hash IS NOT NULL AND turn_at < ?",
    ctx.now() - LOST_MS,
  )) {
    const closed = ctx.db.run(
      "UPDATE esign_envelope SET turn_hash = NULL WHERE id = ? AND turn_hash = ?",
      env.id,
      env.turn_hash,
    );
    if (closed.changes !== 1 || !running(ctx, env)) continue;
    const people = pending(ctx, env);
    await tell(ctx, str(env.id), people, people.map((s) => (isNull(s.email) ? "no_email" : "unsure")));
    told++;
  }
  return { told };
}
