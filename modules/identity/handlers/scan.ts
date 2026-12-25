// Letting a phone in by a scan. The computer shows a picture for a minute, the phone that scans it shows a number, the person types that number on the computer, and only then can that phone fetch
// its sign-in. Until the yes the phone gets nothing. One wrong number or a second phone ends the try: a stranger who was faster shows another number than the phone in the person's hand.
import type { IdentityCtx, SignInOut } from "../projections.ts";
import {
  accountById,
  currentSessionId,
  deviceLine,
  issueSession,
  me,
  nid,
  onlyFromComputer,
  raise,
  randomBytes,
  sessionLive,
  sha,
  sha256hex,
} from "../projections.ts";
import { sameMac } from "../../../kernel/src/seal/index.ts";

export const SCAN_TTL_MS = 60_000;
export const CLAIMED_TTL_MS = 120_000;
export const COLLECT_TTL_MS = 60_000;
/** The computer shows it beside "Let this phone in?", so there is no room for a stranger to write a sentence. */
const NAME_MAX = 40;
const KEEP_MS = 24 * 3_600_000;

type State = "waiting" | "claimed" | "approved" | "done" | "ended";
type Reason = "expired" | "wrong_number" | "second_phone" | "cancelled";
type Scan = {
  id: string;
  person_id: string;
  session_id: string;
  device_id: string;
  state: State;
  reason: Reason | null;
  challenge: string | null;
  number: string | null;
  phone_name: string | null;
  expires_at: number;
};

/** The row as it stands now: past its time, or with its computer signed out or removed, it has ended, whatever was written last. */
function found(ctx: IdentityCtx, by: "id" | "secret_hash", value: string): Scan | undefined {
  const row = ctx.db.all(`SELECT * FROM identity_scans WHERE ${by} = ?`, value)[0] as Scan | undefined;
  if (!row || row.state === "done" || row.state === "ended") return row;
  if (row.expires_at <= ctx.now()) return { ...row, state: "ended", reason: "expired" };
  if (!sessionLive(ctx, row.person_id, row.device_id, row.session_id))
    return { ...row, state: "ended", reason: "cancelled" };
  return row;
}

const ended = (s: Scan) => ({ state: "ended" as const, reason: s.reason ?? ("cancelled" as const) });

/** Moves on only from the state that was read, so two calls at the same moment cannot both win. */
function move(ctx: IdentityCtx, s: Scan, to: State, reason: Reason | null, expiresAt = s.expires_at): boolean {
  return (
    ctx.db.run(
      `UPDATE identity_scans SET state = ?, reason = ?, expires_at = ? WHERE id = ? AND state = ?`,
      to,
      reason,
      expiresAt,
      s.id,
      s.state,
    ).changes === 1
  );
}

/** The picture belongs to the sign-in that made it. Anyone else's is told it does not exist. */
function own(ctx: IdentityCtx, scanId: string): Scan {
  const a = me(ctx);
  const s = found(ctx, "id", scanId);
  if (!s || s.person_id !== a.person_id || s.session_id !== currentSessionId(ctx, a.person_id))
    raise(ctx.trace.traceId, "validation.not_found");
  return s;
}

export async function scanStart(ctx: IdentityCtx, _input: Record<string, never>) {
  const a = me(ctx);
  const deviceId = ctx.device ?? ctx.session?.deviceId;
  const sessionId = currentSessionId(ctx, a.person_id);
  if (!deviceId || !sessionId) raise(ctx.trace.traceId, "auth.unauthenticated");
  onlyFromComputer(ctx, a.person_id);
  ctx.db.run(
    `UPDATE identity_scans SET state = ?, reason = ? WHERE session_id = ? AND state != ? AND state != ?`,
    "ended",
    "cancelled",
    sessionId,
    "done",
    "ended",
  );
  ctx.db.run(`DELETE FROM identity_scans WHERE expires_at < ?`, ctx.now() - KEEP_MS);
  const scanId = nid("scn");
  const secret = randomBytes(32).toString("base64url");
  const expiresAt = ctx.now() + SCAN_TTL_MS;
  ctx.db.run(
    `INSERT INTO identity_scans (id, secret_hash, person_id, session_id, device_id, state, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    scanId,
    sha(`scan:${secret}`),
    a.person_id,
    sessionId,
    deviceId,
    "waiting",
    expiresAt,
  );
  return { scanId, secret, expiresAt };
}

/** The number is not in here: the computer only asks for it, so nobody can type what the screen already says. */
export async function scanStatus(ctx: IdentityCtx, input: { scanId: string }) {
  const s = found(ctx, "id", input.scanId);
  if (!s) raise(ctx.trace.traceId, "validation.not_found");
  return {
    ...(s.state === "ended" ? ended(s) : { state: s.state }),
    ...(s.phone_name ? { deviceName: s.phone_name } : {}),
    expiresAt: s.expires_at,
  };
}

export async function scanClaim(ctx: IdentityCtx, input: { secret: string; challenge: string; deviceName: string }) {
  const s = found(ctx, "secret_hash", sha(`scan:${input.secret}`));
  if (!s) raise(ctx.trace.traceId, "auth.invalid_code");
  if (s.state === "ended") return { scanId: s.id, ...ended(s) };
  const challenge = input.challenge.toLowerCase();
  if (s.state === "waiting") {
    const number = String(10 + (randomBytes(4).readUInt32BE() % 90));
    const expiresAt = ctx.now() + CLAIMED_TTL_MS;
    const got = ctx.db.run(
      `UPDATE identity_scans SET state = ?, challenge = ?, number = ?, phone_name = ?, expires_at = ? WHERE id = ? AND state = ?`,
      "claimed",
      challenge,
      number,
      deviceLine(input.deviceName, NAME_MAX),
      expiresAt,
      s.id,
      "waiting",
    );
    if (got.changes === 1) return { scanId: s.id, state: "claimed" as const, number, expiresAt };
    raise(ctx.trace.traceId, "auth.invalid_code");
  }
  // the same phone asks again: its first answer got lost on the way
  if (s.challenge === challenge && s.number && s.state !== "done")
    return { scanId: s.id, state: s.state, number: s.number, expiresAt: s.expires_at };
  // before the yes nobody can tell which phone is the person's; after it the first phone was, and the late one changes nothing
  if (s.state === "claimed") move(ctx, s, "ended", "second_phone");
  return { scanId: s.id, state: "ended" as const, reason: "second_phone" as const };
}

/** A wrong number is an answer and not an error, so that ending the try is kept. */
export async function scanApprove(ctx: IdentityCtx, input: { scanId: string; number: string }) {
  const s = own(ctx, input.scanId);
  if (s.state === "ended") return ended(s);
  if (s.state === "waiting") raise(ctx.trace.traceId, "validation.precondition_failed", "no phone has scanned yet");
  if (s.state !== "claimed") return { state: s.state };
  if (input.number !== s.number) {
    move(ctx, s, "ended", "wrong_number");
    return { state: "ended" as const, reason: "wrong_number" as const };
  }
  if (!move(ctx, s, "approved", null, ctx.now() + COLLECT_TTL_MS))
    raise(ctx.trace.traceId, "validation.precondition_failed");
  return { state: "approved" as const };
}

export async function scanCancel(ctx: IdentityCtx, input: { scanId: string }) {
  const s = own(ctx, input.scanId);
  if (s.state !== "ended" && s.state !== "done") move(ctx, s, "ended", "cancelled");
  return { ok: true } as const;
}

export async function scanCollect(ctx: IdentityCtx, input: { scanId: string; verifier: string }): Promise<SignInOut> {
  const tid = ctx.trace.traceId;
  const s = found(ctx, "id", input.scanId);
  if (!s?.challenge || !sameMac(await sha256hex(input.verifier), s.challenge)) raise(tid, "auth.invalid_code");
  if (s.state === "ended" && s.reason === "expired") raise(tid, "auth.expired");
  // read again after the wait above; spent before the session is opened, so it opens one at most
  const now = found(ctx, "id", input.scanId);
  if (now?.state !== "approved" || !move(ctx, now, "done", null)) raise(tid, "auth.invalid_code");
  const a = accountById(ctx, now.person_id);
  if (!a) raise(tid, "auth.invalid_code");
  return await issueSession(ctx, a, { deviceName: now.phone_name || "Phone", deviceClass: "phone" }, "pair", {
    letInBy: now.device_id,
  });
}
