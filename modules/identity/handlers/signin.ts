import { sameMac } from "../../../kernel/src/seal/index.ts";
import { currentSignInPolicy, assertSignInPolicy } from "../policy.ts";
import { carriedFor } from "./carry.ts";
// Sign-in, second factor, GitHub, pairing, sessions and the TOTP factor (spec 3.13, 2.25). Passkeys are deferred (fork F-A); SSO is reserved.
import type { Account, Device, IdentityCtx, SignInOut } from "../projections.ts";
import {
  ENROL_TTL_MS,
  PAIR_TTL_MS,
  accountById,
  accountByName,
  burnVerify,
  checkVerifier,
  currentSessionId,
  onlyFromComputer,
  endSessionRow,
  issueSession,
  lockedFor,
  matchTotp,
  me,
  newChallenge,
  newTotpSecret,
  nid,
  noteFail,
  normCode,
  pairCode,
  peekCode,
  putCode,
  raise,
  sessionLive,
  sha,
  sha256hex,
  spendCode,
  USERNAME,
} from "../projections.ts";

type SpaceRow = {
  name: string;
  logo_file_id: string | null;
  fingerprint: string;
  github: number;
  second_factor_required: number;
  sso_json: string;
};
const ok = { ok: true } as const;

/** Nobody owns the Space while a claim link is unused and unexpired and its person has no account. A stale row (an owner who got an account another way, a restore, an upgrade) never hides the sign-in form. */
function unclaimed(ctx: IdentityCtx): boolean {
  const rows = ctx.db.all(
    `SELECT person_id, expires_at FROM identity_codes WHERE kind = ? AND used_at IS NULL`,
    "claim",
  ) as { person_id: string; expires_at: number }[];
  return rows.some((r) => r.expires_at > ctx.now() && !accountById(ctx, r.person_id));
}

export async function signInOptions(ctx: IdentityCtx, _input: Record<string, never>) {
  const row = ctx.db.all(
    `SELECT name, logo_file_id, fingerprint, github, second_factor_required, sso_json FROM identity_space WHERE id = ?`,
    ctx.space,
  )[0] as SpaceRow | undefined;
  if (!row) raise(ctx.trace.traceId, "validation.not_found", "this Space is not set up");
  const policy = currentSignInPolicy(ctx);
  return {
    name: row.name,
    ...(row.logo_file_id ? { logoFileId: row.logo_file_id } : {}),
    fingerprint: row.fingerprint,
    password: policy.allowPassword && !policy.requireSso,
    github: !!ctx.github && policy.allowGithub && !policy.requireSso,
    sso: ctx.sso ? ctx.sso.providers() : [],
    secondFactorRequired: policy.secondFactor === "required",
    ...(unclaimed(ctx) ? { unclaimed: true } : {}),
  };
}

export async function usernameAvailable(ctx: IdentityCtx, input: { username: string }) {
  const name = input.username.trim().toLowerCase();
  return { available: USERNAME.test(name) && !accountByName(ctx, name) };
}

/** After the first factor: a second factor is owed when the person has TOTP set. */
async function afterFirstFactor(
  ctx: IdentityCtx,
  a: Account,
  dev: Device,
  method: "password" | "github" | "sso",
  provider?: string,
): Promise<SignInOut> {
  assertSignInPolicy(ctx, a, method);
  if (a.totp_secret) return { status: "second_factor_required", challengeId: newChallenge(ctx, a.person_id, method) };
  return await issueSession(ctx, a, dev, method, provider ? { provider } : {});
}

/** Check a TOTP code and burn its step so it cannot be replayed. */
async function takeTotp(ctx: IdentityCtx, a: Account, code: string): Promise<boolean> {
  if (!a.totp_secret) return false;
  const step = await matchTotp(a.totp_secret, code, ctx.now(), a.totp_last_step);
  if (step === null) return false;
  const got = ctx.db.run(
    `UPDATE identity_accounts SET totp_last_step = ? WHERE person_id = ? AND totp_last_step < ?`,
    step,
    a.person_id,
    step,
  );
  return got.changes === 1;
}

export async function signIn(
  ctx: IdentityCtx,
  input: Device & { username: string; password: string; totp?: string },
): Promise<SignInOut> {
  const a = accountByName(ctx, input.username);
  const name = input.username.trim().toLowerCase();
  if (!a) {
    await burnVerify(input.password);
    noteFail(ctx, undefined, name, "bad_credentials");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (lockedFor(a, ctx.now()) > 0) {
    await burnVerify(input.password);
    noteFail(ctx, a, name, "locked");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (!(await checkVerifier(input.password, a.verifier))) {
    noteFail(ctx, a, name, "bad_credentials");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (a.totp_secret && input.totp !== undefined) {
    if (!(await takeTotp(ctx, a, input.totp))) {
      noteFail(ctx, a, name, "bad_code");
      raise(ctx.trace.traceId, "auth.invalid_code");
    }
    return await issueSession(ctx, a, input, "password");
  }
  return await afterFirstFactor(ctx, a, input, "password");
}

export async function verifySecondFactor(
  ctx: IdentityCtx,
  input: Device & { challengeId: string; code: string },
): Promise<SignInOut> {
  const c = ctx.db.all(
    `SELECT id, person_id, method, expires_at, used_at, tries FROM identity_challenges WHERE id = ?`,
    input.challengeId,
  )[0] as
    | {
        id: string;
        person_id: string;
        method: "password" | "github" | "sso";
        expires_at: number;
        used_at: number | null;
        tries: number;
      }
    | undefined;
  if (!c || c.used_at !== null) raise(ctx.trace.traceId, "auth.invalid_code");
  if (c.expires_at <= ctx.now()) raise(ctx.trace.traceId, "auth.expired");
  const a = accountById(ctx, c.person_id);
  if (!a) raise(ctx.trace.traceId, "auth.invalid_code");
  if (lockedFor(a, ctx.now()) > 0 || c.tries >= 5) {
    noteFail(ctx, a, a.username, "locked");
    raise(ctx.trace.traceId, "auth.invalid_code");
  }
  ctx.db.run(`UPDATE identity_challenges SET tries = ? WHERE id = ?`, c.tries + 1, c.id);
  if (!(await takeTotp(ctx, a, input.code))) {
    noteFail(ctx, a, a.username, "bad_code");
    raise(ctx.trace.traceId, "auth.invalid_code");
  }
  ctx.db.run(`UPDATE identity_challenges SET used_at = ? WHERE id = ?`, ctx.now(), c.id);
  return await issueSession(ctx, a, input, c.method);
}

export async function githubSignIn(ctx: IdentityCtx, input: Device & { code: string }): Promise<SignInOut> {
  if (!ctx.github) raise(ctx.trace.traceId, "internal.unavailable", "GitHub sign-in isn't set up on this server");
  const space = ctx.db.all(`SELECT github FROM identity_space WHERE id = ?`, ctx.space)[0] as
    | { github: number }
    | undefined;
  if (!space || space.github !== 1)
    raise(ctx.trace.traceId, "validation.unsupported", "GitHub sign-in is off for this Space");
  const gh = await ctx.github.resolve(input.code).catch(() => undefined);
  if (!gh) {
    noteFail(ctx, undefined, "github", "bad_credentials");
    raise(ctx.trace.traceId, "auth.invalid_code");
  }
  const a = ctx.db.all(`SELECT * FROM identity_accounts WHERE github_id = ?`, gh.id)[0] as Account | undefined;
  if (!a) {
    noteFail(ctx, undefined, gh.login, "bad_credentials");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (lockedFor(a, ctx.now()) > 0) {
    noteFail(ctx, a, a.username, "locked");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  const out = await afterFirstFactor(ctx, a, input, "github");
  if (out.status !== "second_factor_required") await ctx.github.signedIn?.(gh.id, a.person_id).catch(() => undefined); // signing in with GitHub connects it too
  return out;
}

/** A signed-in person starts proving a provider identity is theirs: the owner does this before everyone must use it, so the rule cannot lock them out. The address opens in any browser; the sign-in that comes back is bound to them. */
export async function ssoLink(ctx: IdentityCtx, input: { provider: string }): Promise<{ start: string }> {
  const person = ctx.principal;
  if (!ctx.sso?.offer || !ctx.sso.providers().some((p) => p.key === input.provider))
    raise(ctx.trace.traceId, "validation.unsupported", "That sign-in is not set up for this Space");
  if (person?.kind !== "person")
    raise(ctx.trace.traceId, "permission.role_lacks_permission", "A person proves their own sign-in.");
  return {
    start: `/auth/sso/${encodeURIComponent(input.provider)}/start?link=${encodeURIComponent(ctx.sso.offer(person.id))}`,
  };
}

export async function ssoSignIn(
  ctx: IdentityCtx,
  input: Device & { provider: string; code: string; state: string },
): Promise<SignInOut> {
  if (!ctx.sso || !ctx.sso.providers().some((p) => p.key === input.provider))
    raise(ctx.trace.traceId, "validation.unsupported", "That sign-in is not set up for this Space");
  // the ticket names a verified address at the firm's domain; who it is, and whether they have an account here, is decided now
  const person = ctx.sso.resolve(input.provider, input.code);
  const a = person
    ? (ctx.db.all(`SELECT * FROM identity_accounts WHERE person_id = ?`, person)[0] as Account | undefined)
    : undefined;
  if (!a) {
    noteFail(ctx, undefined, input.provider, "bad_credentials");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (lockedFor(a, ctx.now()) > 0) {
    noteFail(ctx, a, a.username, "locked");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  return await afterFirstFactor(ctx, a, input, "sso", input.provider);
}

export async function signOut(ctx: IdentityCtx, input: { sessionId?: string }) {
  const a = me(ctx);
  const target = input.sessionId ?? currentSessionId(ctx, a.person_id);
  if (!target) return ok;
  endSessionRow(ctx, a.person_id, target);
  ctx.keyring?.clear(a.person_id); // signing out locks their Mine items on this node (ruling 62)
  ctx.keyring?.closeWrap?.(a.person_id); // and the server's wrap no longer reopens for a password sign-in that has not unlocked (ruling 87)
  return ok;
}

export async function whoami(ctx: IdentityCtx, _input: Record<string, never>) {
  const a = me(ctx);
  const dir = ctx.directory?.of(a.person_id) ?? { roles: [], groups: [] };
  const mailRow = ctx.db.all("SELECT email, verified FROM identity_emails WHERE person_id = ?", a.person_id)[0] as
    | { email: string; verified: number }
    | undefined;
  // an address nobody proved is not shown as who the person is
  const mail = mailRow !== undefined && Number(mailRow.verified) === 1 ? mailRow.email : undefined;
  return {
    principal: { kind: "person" as const, id: a.person_id },
    name: a.name,
    ...(mail ? { email: mail } : {}),
    emailVerified: mail !== undefined,
    roles: dir.roles,
    groups: dir.groups,
    ...(dir.permissions ? { permissions: dir.permissions } : {}),
    ...((ctx.session?.deviceId ?? ctx.device) ? { deviceId: (ctx.session?.deviceId ?? ctx.device) as string } : {}),
    epoch: a.epoch,
    spaceId: ctx.space,
  };
}

/** My sign-in here: when the password last changed (the day I joined, until it has), the linked GitHub account, the authenticator app and the passkeys (none until they ship). */
export async function securityGet(ctx: IdentityCtx, _input: Record<string, never>) {
  const a = me(ctx);
  const changed = ctx.db.all(`SELECT changed_at FROM identity_password_changed WHERE person_id = ?`, a.person_id)[0] as
    | { changed_at: number }
    | undefined;
  const carried = carriedFor(ctx, a.person_id);
  return {
    passwordChangedAt: changed?.changed_at ?? a.created_at,
    ...(a.github_id && a.github_login ? { github: a.github_login } : {}),
    totp: !!a.totp_secret,
    passkeys: [] as string[],
    username: a.username,
    ...(carried.length ? { carried } : {}),
  };
}

// ---- pairing: one stack for the app, the extension and the daemon
/** What a pair code may become. Never a phone: whoever saw the code first would be in, so a phone comes in by a scan and the number it shows (scan.ts). */
const PAIR_CLASSES: Record<string, readonly string[]> = {
  extension: ["extension"],
  daemon: ["daemon"],
  app: ["desktop", "web"],
};

/** A code made for the extension may be bound to a value only that extension holds: the code is kept with the hash of it, and redeeming needs the value itself. Someone who reads the code off a screen cannot use it. */
const BOUND = "#";

export async function pairCreate(
  ctx: IdentityCtx,
  input: { purpose: "app" | "phone" | "extension" | "daemon"; challenge?: string },
) {
  const a = me(ctx);
  onlyFromComputer(ctx, a.person_id);
  if (input.purpose === "phone")
    raise(
      ctx.trace.traceId,
      "validation.precondition_failed",
      "A phone is let in with Add your iPhone: scan the picture, then type the number the phone shows.",
    );
  const code = pairCode();
  if (input.challenge !== undefined && input.purpose !== "extension")
    raise(ctx.trace.traceId, "validation.bad_input", "only a code for the extension is bound to a value");
  const stored = input.challenge ? `${input.purpose}${BOUND}${input.challenge.toLowerCase()}` : input.purpose;
  const expiresAt = putCode(ctx, "pair", a.person_id, normCode(code), PAIR_TTL_MS, stored);
  const [sessionId, deviceId] = [currentSessionId(ctx, a.person_id), ctx.device ?? ctx.session?.deviceId];
  if (sessionId && deviceId)
    ctx.db.run(
      `INSERT INTO identity_code_makers (code_hash, session_id, device_id) VALUES (?, ?, ?)`,
      sha(`pair:${normCode(code)}`),
      sessionId,
      deviceId,
    );
  return { code, expiresAt };
}

export async function pairRedeem(
  ctx: IdentityCtx,
  input: Device & { code: string; verifier?: string },
): Promise<SignInOut> {
  let spent: { personId: string; purpose: string | null };
  let letInBy: string | undefined;
  try {
    // the purpose is checked before the code is spent: a code for one kind of device is refused for another, and stays good for the right one
    const peeked = peekCode(ctx, "pair", normCode(input.code));
    const [purpose, bound] = peeked.purpose === null ? [null, null] : peeked.purpose.split(BOUND);
    if (
      input.deviceClass === "phone" ||
      (purpose !== null && !(PAIR_CLASSES[purpose] ?? []).includes(input.deviceClass))
    )
      raise(ctx.trace.traceId, "auth.invalid_code");
    // a bound code opens only for the one who holds the value it was bound to; a wrong or missing value spends nothing, so the real extension can still redeem it
    if (bound) {
      const given = typeof input.verifier === "string" ? await sha256hex(input.verifier) : "";
      if (given.length !== 64 || !sameMac(given, bound.padEnd(64, "0").slice(0, 64)))
        raise(ctx.trace.traceId, "auth.invalid_code");
    }
    // a code ends with the sign-in that made it
    const maker = ctx.db.all(
      `SELECT session_id, device_id FROM identity_code_makers WHERE code_hash = ?`,
      sha(`pair:${normCode(input.code)}`),
    )[0] as { session_id: string; device_id: string } | undefined;
    if (maker && !sessionLive(ctx, peeked.personId, maker.device_id, maker.session_id))
      raise(ctx.trace.traceId, "auth.invalid_code");
    letInBy = maker?.device_id;
    spent = spendCode(ctx, "pair", normCode(input.code));
  } catch (e) {
    noteFail(ctx, undefined, "pair", "bad_code");
    throw e;
  }
  const a = accountById(ctx, spent.personId);
  if (!a) raise(ctx.trace.traceId, "auth.invalid_code");
  // a code opens a session on a trusted device, so no second factor is asked; the code itself came from a signed-in device
  return await issueSession(ctx, a, input, "pair", letInBy ? { letInBy } : {});
}

// ---- TOTP
export async function totpBegin(ctx: IdentityCtx, _input: Record<string, never>) {
  const a = me(ctx);
  if (a.totp_secret) raise(ctx.trace.traceId, "validation.precondition_failed", "a second factor is already set");
  const secret = newTotpSecret();
  const id = nid("enr");
  ctx.db.run(
    `INSERT INTO identity_enrolments (id, person_id, secret, expires_at, used_at) VALUES (?, ?, ?, ?, ?)`,
    id,
    a.person_id,
    secret,
    ctx.now() + ENROL_TTL_MS,
    null,
  );
  const setupUri = `otpauth://totp/Vyre:${encodeURIComponent(a.username)}?secret=${secret}&issuer=Vyre&algorithm=SHA1&digits=6&period=30`;
  return { setupUri, enrolmentId: id };
}

export async function totpConfirm(ctx: IdentityCtx, input: { enrolmentId: string; code: string }) {
  const a = me(ctx);
  const e = ctx.db.all(
    `SELECT id, secret, expires_at, used_at FROM identity_enrolments WHERE id = ? AND person_id = ?`,
    input.enrolmentId,
    a.person_id,
  )[0] as { id: string; secret: string; expires_at: number; used_at: number | null } | undefined;
  if (!e || e.used_at !== null) raise(ctx.trace.traceId, "auth.invalid_code");
  if (e.expires_at <= ctx.now()) raise(ctx.trace.traceId, "auth.expired");
  const step = await matchTotp(e.secret, input.code, ctx.now(), 0);
  if (step === null) raise(ctx.trace.traceId, "auth.invalid_code");
  ctx.db.run(`UPDATE identity_enrolments SET used_at = ? WHERE id = ?`, ctx.now(), e.id);
  ctx.db.run(
    `UPDATE identity_accounts SET totp_secret = ?, totp_last_step = ? WHERE person_id = ?`,
    e.secret,
    step,
    a.person_id,
  );
  ctx.emit("factor.enrolled", a.person_id, { personId: a.person_id, kind: "totp" });
  return ok;
}

export async function totpRemove(ctx: IdentityCtx, input: { password: string }) {
  const a = me(ctx);
  if (!(await checkVerifier(input.password, a.verifier))) {
    noteFail(ctx, a, a.username, "bad_credentials");
    raise(ctx.trace.traceId, "auth.bad_credentials");
  }
  if (currentSignInPolicy(ctx).secondFactor === "required")
    raise(ctx.trace.traceId, "validation.precondition_failed", "this Space requires a second factor");
  if (!a.totp_secret) raise(ctx.trace.traceId, "validation.precondition_failed", "no second factor is set");
  ctx.db.run(`UPDATE identity_accounts SET totp_secret = NULL, totp_last_step = 0 WHERE person_id = ?`, a.person_id);
  ctx.emit("factor.removed", a.person_id, { personId: a.person_id, kind: "totp" });
  return ok;
}

export async function passkeyRegister(
  ctx: IdentityCtx,
  _input: { attestation: unknown; name: string },
): Promise<never> {
  raise(ctx.trace.traceId, "internal.not_implemented", "passkeys ship in 1.1.0 (fork F-A)");
}
export async function passkeyRemove(ctx: IdentityCtx, _input: { name: string }): Promise<never> {
  raise(ctx.trace.traceId, "internal.not_implemented", "passkeys ship in 1.1.0 (fork F-A)");
}

// ---- GitHub link
export async function githubLink(ctx: IdentityCtx, input: { code: string }) {
  const a = me(ctx);
  if (!ctx.github) raise(ctx.trace.traceId, "internal.unavailable", "GitHub sign-in isn't set up on this server");
  // a ticket the host minted when the person connected their GitHub stands for a code that was already spent
  const gh =
    ctx.github.redeem && input.code.startsWith("vyre-gh-link.")
      ? (ctx.github.redeem(input.code) ?? undefined)
      : await ctx.github.resolve(input.code).catch(() => undefined);
  if (!gh) raise(ctx.trace.traceId, "auth.invalid_code");
  const other = ctx.db.all(`SELECT person_id FROM identity_accounts WHERE github_id = ?`, gh.id)[0] as
    | { person_id: string }
    | undefined;
  if (other && other.person_id !== a.person_id)
    raise(ctx.trace.traceId, "validation.duplicate", "that GitHub account is linked to someone else");
  ctx.db.run(
    `UPDATE identity_accounts SET github_id = ?, github_login = ? WHERE person_id = ?`,
    gh.id,
    gh.login,
    a.person_id,
  );
  ctx.emit("github.linked", a.person_id, { personId: a.person_id, login: gh.login });
  return { login: gh.login };
}
export async function githubUnlink(ctx: IdentityCtx, _input: Record<string, never>) {
  const a = me(ctx);
  ctx.db.run(`UPDATE identity_accounts SET github_id = NULL, github_login = NULL WHERE person_id = ?`, a.person_id);
  ctx.emit("github.unlinked", a.person_id, { personId: a.person_id });
  return ok;
}
