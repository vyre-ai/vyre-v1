// google.dwd.*, google.health, google.receive_push and the Calendar, Drive, Sheets, Docs and Meet calls (spec 2.18, ARCH 8 and 8.1).
// Delegation setup maps Workspace users to Space members by email and, with auto-connect on (the default), creates a Pending mail
// connection and one notice for each mapped member through mail.auto_connect_members. Every call acts as a member, is logged per person
// and never reaches an excluded member.
import { fail } from "../../../host/src/routes/errors.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import {
  ADMIN_CONSOLE_URL,
  api,
  apiRaw,
  bad,
  bearer,
  CALENDAR,
  CONFIG_ID,
  config,
  DOCS,
  DRIVE,
  EMAIL,
  enc,
  ensure,
  EVENTS,
  first,
  forgetTokens,
  int,
  list,
  markWorking,
  MEET,
  needHost,
  newId,
  normalizeEmail,
  num,
  obj,
  pushToken,
  refusal,
  rowsOf,
  SHEETS,
  DIRECTORY_SCOPE,
  dataOf,
  scopesFor,
  str,
  strOrNull,
  subjectFor,
  text,
  codeOf,
  userAccountByEmail,
} from "../projections.ts";
import type { Call, DataChoice, GoogleCtx } from "../projections.ts";
import { ensureMailbox, pollInterval, pullMailbox } from "./gmail.ts";
import { userSigninLost } from "./personal.ts";
import { pullMeet } from "./meet.ts";
import { connectCalendar } from "./calendar.ts";
import type { Act } from "./gmail.ts";

const g = (
  ctx: GoogleCtx,
  a: Act,
  cap: string,
  scope: string,
  c: Omit<Call, "cap" | "connectionId" | "as" | "scope">,
): Promise<Record<string, unknown>> =>
  api(ctx, { cap, connectionId: a.connectionId, ...(a.as ? { as: a.as } : {}), scope, ...c });

const HANDLE = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;

// ---- delegation (Console > Integrations)

export async function dwdStatus(ctx: GoogleCtx) {
  ensure(ctx);
  const cfg = config(ctx);
  const members = rowsOf(ctx.db.all(`SELECT email, mapped, excluded FROM google_member`));
  const out: {
    configured: boolean;
    adminEmail?: string;
    domain?: string;
    lastProbeAt?: number;
    lastProbeOk?: boolean;
    autoConnect: boolean;
    mappedMembers: number;
    excluded: string[];
    pushToken?: string;
    data: DataChoice;
    keyStored: boolean;
    clientId?: string;
  } = {
    configured: num(cfg, "configured") === 1,
    data: dataOf(cfg),
    keyStored: !!strOrNull(cfg, "vaultItem"),
    autoConnect: cfg ? num(cfg, "autoConnect") === 1 : true,
    mappedMembers: members.filter((m) => num(m, "mapped") === 1 && num(m, "excluded") === 0).length,
    excluded: members
      .filter((m) => num(m, "excluded") === 1)
      .map((m) => str(m, "email"))
      .sort(),
  };
  if (strOrNull(cfg, "adminEmail")) out.adminEmail = str(cfg, "adminEmail");
  if (strOrNull(cfg, "domain")) out.domain = str(cfg, "domain");
  if (typeof cfg?.lastProbeAt === "number") out.lastProbeAt = cfg.lastProbeAt;
  if (typeof cfg?.lastProbeOk === "number") out.lastProbeOk = cfg.lastProbeOk === 1;
  // The secret that goes in the Pub/Sub push address (?token=): shown to the admin who sets it up, made when delegation is set up.
  const token = strOrNull(first(ctx.db.all(`SELECT token FROM google_push_secret WHERE id = ?`, CONFIG_ID)), "token");
  // the admin setting up Pub/Sub pastes it; a model never sees it
  if (token && out.configured && ctx.principal.kind === "person") out.pushToken = token;
  if (strOrNull(cfg, "clientId")) out.clientId = str(cfg, "clientId");
  return out;
}

export async function dwdScopes(ctx: GoogleCtx) {
  ensure(ctx);
  const out: { scopes: string[]; clientId?: string; adminConsoleUrl: string } = {
    scopes: scopesFor(dataOf(config(ctx))),
    adminConsoleUrl: ADMIN_CONSOLE_URL,
  };
  const clientId = strOrNull(config(ctx), "clientId");
  if (clientId) out.clientId = clientId;
  return out;
}

async function autoConnectPolicy(ctx: GoogleCtx): Promise<boolean> {
  try {
    const row = obj(obj(await ctx.call("settings.get", { key: "google.auto_connect" })).row);
    return row.value === false ? false : true;
  } catch {
    return true; // the policy defaults on
  }
}

/** A delegated sign-in for one address, proved read-only with whatever this company chose. Runs before the member map exists, so it is open. */
async function probeProfile(
  ctx: GoogleCtx,
  connectionId: string,
  email: string,
  cap: string,
): Promise<{ status: number; email?: string }> {
  const d = dataOf(config(ctx));
  const call = d.mail
    ? { scope: "gmail.modify", url: "https://gmail.googleapis.com/gmail/v1/users/me/profile" }
    : d.calendar
      ? { scope: "calendar", url: `${CALENDAR}/users/me/calendarList/primary` }
      : d.files
        ? { scope: "drive", url: `${DRIVE}/about?fields=user(emailAddress)` }
        : {
            scope: DIRECTORY_SCOPE,
            url: `https://admin.googleapis.com/admin/directory/v1/users/${enc(email)}?projection=basic`,
          };
  const r = await apiRaw(ctx, { cap, connectionId, as: email, scope: call.scope, open: true, url: call.url });
  const out: { status: number; email?: string } = { status: r.status };
  const said =
    text(r.json.emailAddress) ??
    text(obj(r.json.user).emailAddress) ??
    text(r.json.primaryEmail) ??
    (text(r.json.id) === email ? email : undefined);
  if (said) out.email = said;
  else if (r.status < 300) out.email = email;
  return out;
}

/** One person comes in: their mailbox, their calendar and the first pull, for what the company chose. Their Files come in the first time they open Files, as themselves (mounts.company_drive). */
async function connectMember(
  ctx: GoogleCtx,
  a: { connectionId: string; userId: string; email: string; key: string; wait: number },
): Promise<boolean> {
  const d = dataOf(config(ctx));
  let connected = false;
  if (d.mail) {
    const out = obj(
      await ctx.call("mail.auto_connect_members", {
        provider: "google",
        members: [{ userId: a.userId, email: a.email }],
        idempotencyKey: a.key,
      }),
    );
    connected = (int(out.created) ?? 0) > 0 || (int(out.skipped) ?? 0) > 0;
    ctx.db.run(`UPDATE google_member SET "mailboxState" = ? WHERE email = ?`, "pending", a.email);
    await queueFirstPull(ctx, a.connectionId, a.email, a.wait);
  }
  if (d.calendar) await connectCalendar(ctx, { connectionId: a.connectionId, userId: a.userId, email: a.email });
  return connected;
}

/** A queued call runs as whoever queued it, and only the host reads a mailbox for a named member (subjectFor). So a pull a person queued for someone else's mailbox (the admin pressing Connect) is left due, with no job: the host takes it over within a minute (adoptPolls). */
const ADOPT_AFTER = 2 * 60_000;
const HANDED_OFF = 0;

/** Whether this caller can run the pull of this mailbox itself: the host, or the mailbox's own person (a member's own Sync now). */
function pullsItself(ctx: GoogleCtx, email: string): boolean {
  if (isTrustedService(ctx.principal)) return true;
  const own = strOrNull(
    first(
      ctx.db.all(
        `SELECT email FROM google_member WHERE "userId" = ? AND mapped = ?`,
        ctx.actingFor ?? ctx.principal.id,
        1,
      ),
    ),
    "email",
  );
  return own === email;
}

/** Nothing else starts a member's mail: a push needs a watch, and a poll needs a pass before it. People are spaced out so a big company does not arrive at Google at once. */
async function queueFirstPull(ctx: GoogleCtx, connectionId: string, email: string, wait: number): Promise<void> {
  const at = ctx.now() + 1000 + wait * 2000;
  ensureMailbox(ctx, email, connectionId);
  if (
    num(first(ctx.db.all(`SELECT "nextPollAt" FROM google_mailbox WHERE email = ?`, email)), "nextPollAt") > ctx.now()
  )
    return; // one chain per mailbox
  if (!pullsItself(ctx, email)) {
    ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, HANDED_OFF, email);
    return;
  }
  ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, at, email);
  await ctx.schedule(at, "google.receive_push", { kind: "gmail", messageId: `first:${email}:${at}`, mailbox: email });
}

/**
 * Runs as the host every minute: every included member's mailbox whose poll is due and that no queued job will pull (handed off by a person, or a chain that died) gets a pull queued as the host, spaced out.
 * A chain the host runs moves its own time forward on every pass, so it is never taken over twice.
 */
export async function adoptPolls(ctx: GoogleCtx): Promise<{ adopted: number }> {
  ensure(ctx);
  const cfg = config(ctx);
  if (!cfg || num(cfg, "configured") !== 1 || !strOrNull(cfg, "connectionId") || !isTrustedService(ctx.principal))
    return { adopted: 0 };
  const now = ctx.now();
  const included = new Set(
    rowsOf(ctx.db.all(`SELECT email FROM google_member WHERE mapped = ? AND excluded = ?`, 1, 0)).map((r) =>
      str(r, "email"),
    ),
  );
  const due = rowsOf(ctx.db.all(`SELECT email, "nextPollAt" FROM google_mailbox ORDER BY email ASC`)).filter(
    (r) => typeof r.nextPollAt === "number" && r.nextPollAt <= now - ADOPT_AFTER && included.has(str(r, "email")),
  );
  for (const [i, r] of due.entries()) {
    const email = str(r, "email"),
      at = now + 1000 + i * 2000;
    ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, at, email);
    await ctx.schedule(at, "google.receive_push", { kind: "gmail", messageId: `adopt:${email}:${at}`, mailbox: email });
  }
  return { adopted: due.length };
}

/** A person stops: excluded, gone from the directory, or removed from the Space. What is already in Vyre stays theirs; nothing new comes in and nothing goes back to the provider. Each stop is best effort, because the exclusion row is what every call checks. */
export async function stopMember(
  ctx: GoogleCtx,
  a: { email: string; userId: string | null; connectionId: string | null },
): Promise<void> {
  ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ?, "watchExpiresAt" = ? WHERE email = ?`, null, null, a.email);
  ctx.db.run(
    `UPDATE google_member SET "mailboxState" = ?, updated_at = ? WHERE email = ?`,
    "paused",
    ctx.now(),
    a.email,
  );
  forgetTokens();
  await ctx
    .call("mail.member_pause", { provider: "google", address: a.email, paused: true })
    .catch((e: unknown) => ctx.log.warn("google member mailbox was not paused", { code: codeOf(e) }));
  await ctx
    .call("mounts.account_pause", { account: a.email, paused: true })
    .catch((e: unknown) => ctx.log.warn("google member mounts were not paused", { code: codeOf(e) }));
  if (a.connectionId && a.userId)
    await connectCalendar(ctx, { connectionId: a.connectionId, userId: a.userId, email: a.email, connected: false });
}

export async function dwdCheckKey(ctx: GoogleCtx, input: { vaultItem: string }) {
  ensure(ctx);
  return needHost(ctx).checkKey(ctx, input.vaultItem);
}

/** Everyone included comes in, now that a person chose who that is. Repeating it adds nobody twice. */
export async function dwdConnectAll(ctx: GoogleCtx, input: { idempotencyKey: string }) {
  ensure(ctx);
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  if (!cfg || num(cfg, "configured") !== 1 || !connectionId)
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "Google delegation is not set up." });
  const people = rowsOf(
    ctx.db.all(
      `SELECT email, "userId" FROM google_member WHERE mapped = ? AND excluded = ? AND "userId" IS NOT NULL ORDER BY email ASC`,
      1,
      0,
    ),
  );
  let connected = 0;
  for (const [i, m] of people.entries()) {
    if (
      await connectMember(ctx, {
        connectionId,
        userId: str(m, "userId"),
        email: str(m, "email"),
        key: `${input.idempotencyKey}:${str(m, "email")}`,
        wait: i,
      })
    )
      connected += 1;
  }
  return { connected, included: people.length };
}

export async function dwdSetup(
  ctx: GoogleCtx,
  input: {
    vaultItem: string;
    adminEmail: string;
    domain?: string;
    data?: DataChoice;
    hold?: boolean;
    idempotencyKey: string;
  },
) {
  ensure(ctx);
  if (!HANDLE.test(input.vaultItem ?? "")) bad(ctx, "The Vault item is not a valid handle.");
  const admin = normalizeEmail(input.adminEmail ?? "");
  if (!EMAIL.test(admin)) bad(ctx, "The admin address is not an email.");
  const domain = (input.domain ?? admin.slice(admin.indexOf("@") + 1)).trim().toLowerCase();
  if (!domain || /\s/.test(domain)) bad(ctx, "The domain is not valid.");
  const host = needHost(ctx);
  const account = await host.serviceAccount(ctx, input.vaultItem);

  const cfg = config(ctx);
  let connectionId = strOrNull(cfg, "connectionId");
  if (!connectionId) {
    const made = obj(
      obj(
        await ctx.call("connections.create", {
          connector: "google",
          title: "Google Workspace",
          ownerKind: "space",
          secrets: { Google_DWD: input.vaultItem },
          scopes: scopesFor(input.data ?? dataOf(cfg)),
          idempotencyKey: `${input.idempotencyKey}:connection`,
        }),
      ).connection,
    );
    connectionId = text(made.connectionId) ?? null;
    if (!connectionId)
      throw fail("internal.unexpected", ctx.trace.traceId, { message: "The connection was not created." });
  }
  const now = ctx.now();
  const autoConnect = await autoConnectPolicy(ctx);
  const data = input.data ?? dataOf(cfg);
  if (cfg) {
    ctx.db.run(
      `UPDATE google_config SET "connectionId" = ?, "vaultItem" = ?, "adminEmail" = ?, domain = ?, "clientId" = ?, "clientEmail" = ?, configured = ?, "autoConnect" = ?, updated_at = ? WHERE id = ?`,
      connectionId,
      input.vaultItem,
      admin,
      domain,
      account.clientId,
      account.clientEmail,
      0,
      autoConnect ? 1 : 0,
      now,
      CONFIG_ID,
    );
  } else {
    ctx.db.run(
      `INSERT INTO google_config (id, "connectionId", "vaultItem", "adminEmail", domain, "clientId", "clientEmail", configured, "autoConnect", "lastProbeAt", "lastProbeOk", updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      CONFIG_ID,
      connectionId,
      input.vaultItem,
      admin,
      domain,
      account.clientId,
      account.clientEmail,
      0,
      autoConnect ? 1 : 0,
      null,
      null,
      now,
    );
  }
  ctx.db.run(
    `UPDATE google_config SET "dataMail" = ?, "dataCalendar" = ?, "dataFiles" = ? WHERE id = ?`,
    data.mail ? 1 : 0,
    data.calendar ? 1 : 0,
    data.files ? 1 : 0,
    CONFIG_ID,
  );
  forgetTokens();
  pushToken(ctx); // the secret that proves a push came from Google exists from the moment delegation does

  // The probe proves the key, the delegation and the scopes before anyone is connected.
  const probe = await probeProfile(ctx, connectionId, admin, "google.dwd.setup").catch((e) => {
    ctx.db.run(`UPDATE google_config SET "lastProbeAt" = ?, "lastProbeOk" = ? WHERE id = ?`, now, 0, CONFIG_ID);
    throw e;
  });
  ctx.db.run(
    `UPDATE google_config SET "lastProbeAt" = ?, "lastProbeOk" = ? WHERE id = ?`,
    now,
    probe.status < 300 ? 1 : 0,
    CONFIG_ID,
  );
  // delegation passed its check: the connection is active now, not "pending" until some connector call that never comes
  if (probe.status < 300) await markWorking(ctx, connectionId, { force: true });
  if (probe.status >= 300) {
    throw fail("provider.auth_failed", ctx.trace.traceId, {
      message: "Google did not accept the delegated sign-in for the admin. Check the scopes in the Admin console.",
      details: { status: probe.status },
    });
  }

  // Members by email. An address already excluded stays excluded.
  const mapped: { userId: string; email: string }[] = [];
  for (const m of await host.memberEmails(ctx)) {
    const email = normalizeEmail(m.email);
    if (!EMAIL.test(email) || !email.endsWith(`@${domain}`)) continue; // only this Workspace's addresses can be delegated
    const prior = first(ctx.db.all(`SELECT excluded FROM google_member WHERE email = ?`, email));
    if (prior)
      ctx.db.run(
        `UPDATE google_member SET "userId" = ?, mapped = ?, updated_at = ? WHERE email = ?`,
        m.userId,
        1,
        now,
        email,
      );
    else
      ctx.db.run(
        `INSERT INTO google_member (email, "userId", mapped, excluded, "mailboxState", updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        email,
        m.userId,
        1,
        0,
        null,
        now,
      );
    if (!prior || num(prior, "excluded") === 0) mapped.push({ userId: m.userId, email });
  }

  // The admin address typed here is only who the setup checks act as. It is often a shared admin account, not the address of the person setting this up, so nobody is matched to it here: the owner
  // (who has no invitation) is matched to their own address when they sign in with Google once (matchProven), or by hand.

  let connected = 0;
  if (autoConnect && mapped.length > 0 && input.hold !== true) {
    if (data.mail) {
      const out = obj(
        await ctx.call("mail.auto_connect_members", {
          provider: "google",
          members: mapped,
          idempotencyKey: `${input.idempotencyKey}:members`,
        }),
      );
      connected = int(out.created) ?? 0;
      for (const [i, m] of mapped.entries()) {
        ctx.db.run(`UPDATE google_member SET "mailboxState" = ? WHERE email = ?`, "pending", m.email);
        await queueFirstPull(ctx, connectionId, m.email, i);
      }
    }
    if (data.calendar)
      for (const m of mapped) await connectCalendar(ctx, { connectionId, userId: m.userId, email: m.email }); // their calendars come in with their mail
  }
  ctx.db.run(`UPDATE google_config SET configured = ?, updated_at = ? WHERE id = ?`, 1, now, CONFIG_ID);
  ctx.emit("google.dwd_configured", "connector/google", {
    connector: "google",
    adminEmail: admin,
    mappedMembers: mapped.length,
    autoConnect,
  });
  return { configured: true, scopes: scopesFor(data), mappedMembers: mapped.length, connected };
}

export async function dwdProbe(ctx: GoogleCtx, input: { as?: string }) {
  ensure(ctx);
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  const admin = strOrNull(cfg, "adminEmail");
  if (!cfg || !connectionId || !admin)
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "Google delegation is not set up." });
  const named = input.as ? normalizeEmail(input.as) : admin;
  if (!EMAIL.test(named)) bad(ctx, "The address is not an email.");
  const who = subjectFor(ctx, { connectionId, as: named, open: true }); // an excluded member or a teammate stops here, before any token is made for them
  const host = needHost(ctx);
  const missing: string[] = [];
  for (const scope of scopesFor(dataOf(cfg))) {
    try {
      await host.mintToken(ctx, { connectionId, sub: who, scopes: [scope] });
    } catch (e) {
      if (codeOf(e) !== "provider.auth_failed") throw e;
      missing.push(scope);
    }
  }
  let email: string | undefined;
  let detail: string | undefined;
  if (missing.length === 0) {
    const p = await probeProfile(ctx, connectionId, who, "google.dwd.probe");
    if (p.status < 300) email = p.email;
    else detail = `Gmail answered ${p.status} for ${who}.`;
  } else {
    detail = "Add the missing scopes for the client id in the Google Admin console.";
  }
  const ok = missing.length === 0 && email !== undefined;
  ctx.db.run(
    `UPDATE google_config SET "lastProbeAt" = ?, "lastProbeOk" = ? WHERE id = ?`,
    ctx.now(),
    ok ? 1 : 0,
    CONFIG_ID,
  );
  const payload: { connector: "google"; ok: boolean; email?: string; scopesMissing: string[] } = {
    connector: "google",
    ok,
    scopesMissing: missing,
  };
  if (email) payload.email = email;
  ctx.emit("google.dwd_probed", "connector/google", payload);
  const out: { ok: boolean; email?: string; scopesMissing: string[]; detail?: string } = { ok, scopesMissing: missing };
  if (email) out.email = email;
  if (detail) out.detail = detail;
  return out;
}

export async function dwdMembers(ctx: GoogleCtx, input: { cursor?: string; limit?: number }) {
  ensure(ctx);
  const limit = input.limit ?? 100;
  const offset = input.cursor === undefined ? 0 : Number(input.cursor);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) bad(ctx, "Limit must be from 1 to 500.");
  if (!Number.isSafeInteger(offset) || offset < 0) bad(ctx, "Cursor is not valid.");
  const rows = rowsOf(ctx.db.all(`SELECT * FROM google_member ORDER BY email ASC`));
  const page = rows.slice(offset, offset + limit).map((r) => {
    const m: { email: string; userId?: string; mapped: boolean; excluded: boolean; mailboxState?: string } = {
      email: str(r, "email"),
      mapped: num(r, "mapped") === 1,
      excluded: num(r, "excluded") === 1,
    };
    if (strOrNull(r, "userId")) m.userId = str(r, "userId");
    if (strOrNull(r, "mailboxState")) m.mailboxState = str(r, "mailboxState");
    return m;
  });
  const out: { members: typeof page; next?: string; total: number } = { members: page, total: rows.length };
  if (offset + limit < rows.length) out.next = String(offset + limit);
  return out;
}

export async function dwdSetExcluded(ctx: GoogleCtx, input: { email: string; excluded: boolean }) {
  ensure(ctx);
  const email = normalizeEmail(input.email ?? "");
  if (!EMAIL.test(email)) bad(ctx, "The address is not an email.");
  if (typeof input.excluded !== "boolean") bad(ctx, "Excluded must be true or false.");
  const now = ctx.now();
  if (first(ctx.db.all(`SELECT email FROM google_member WHERE email = ?`, email))) {
    ctx.db.run(
      `UPDATE google_member SET excluded = ?, updated_at = ? WHERE email = ?`,
      input.excluded ? 1 : 0,
      now,
      email,
    );
  } else {
    ctx.db.run(
      `INSERT INTO google_member (email, "userId", mapped, excluded, "mailboxState", updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      email,
      null,
      0,
      input.excluded ? 1 : 0,
      null,
      now,
    );
  }
  forgetTokens();
  // An excluded member stops at once; including them again brings them back in.
  const member = first(ctx.db.all(`SELECT "userId", mapped FROM google_member WHERE email = ?`, email));
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  const userId = strOrNull(member, "userId");
  if (input.excluded)
    await stopMember(ctx, { email, userId: num(member, "mapped") === 1 ? userId : null, connectionId });
  else if (connectionId && userId && num(member, "mapped") === 1 && num(cfg, "autoConnect") === 1) {
    await ctx
      .call("mail.member_pause", { provider: "google", address: email, paused: false })
      .catch((e: unknown) => ctx.log.warn("google member mailbox was not resumed", { code: codeOf(e) }));
    await ctx
      .call("mounts.account_pause", { account: email, paused: false })
      .catch((e: unknown) => ctx.log.warn("google member mounts were not resumed", { code: codeOf(e) }));
    await connectMember(ctx, { connectionId, userId, email, key: `include:${email}:${ctx.now()}`, wait: 0 });
  }
  return {
    excluded: rowsOf(ctx.db.all(`SELECT email FROM google_member WHERE excluded = ?`, 1))
      .map((r) => str(r, "email"))
      .sort(),
  };
}

/**
 * Match a Google address to a person in the Space, or take the match away (no person). Setup matches people by the email their invitation went to; this is for the rest: the owner, someone
 * whose work address differs from their invitation. An address belongs to one person and a person to one address, so a clash is refused until the first match is taken away.
 */
export async function dwdMapMember(ctx: GoogleCtx, input: { email: string; userId?: string; idempotencyKey: string }) {
  ensure(ctx);
  const email = normalizeEmail(input.email ?? "");
  if (!EMAIL.test(email)) bad(ctx, "The address is not an email.");
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  const domain = strOrNull(cfg, "domain");
  if (!cfg || num(cfg, "configured") !== 1 || !connectionId)
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "Google delegation is not set up." });
  if (domain && !email.endsWith(`@${domain}`)) bad(ctx, `Only addresses at ${domain} can be matched.`);
  const now = ctx.now();
  const have = first(ctx.db.all(`SELECT "userId", mapped, excluded FROM google_member WHERE email = ?`, email));
  if (input.userId === undefined) {
    const was = strOrNull(have, "userId");
    if (have)
      ctx.db.run(
        `UPDATE google_member SET "userId" = ?, mapped = ?, "mailboxState" = ?, updated_at = ? WHERE email = ?`,
        null,
        0,
        null,
        now,
        email,
      );
    if (was) await connectCalendar(ctx, { connectionId, userId: was, email, connected: false });
    return { email, mapped: false, connected: false };
  }
  if (!/^usr_[a-z0-9]+$/.test(input.userId)) bad(ctx, "The person is a member id.");
  const holder = strOrNull(have, "userId");
  if (holder && holder !== input.userId && num(have, "mapped") === 1)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "That address is already matched to someone else. Take that match away first.",
    });
  const other = rowsOf(
    ctx.db.all(`SELECT email FROM google_member WHERE "userId" = ? AND mapped = ?`, input.userId, 1),
  ).find((r) => str(r, "email") !== email);
  if (other)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: `That person is already matched to ${str(other, "email")}. Take that match away first.`,
    });
  if (have)
    ctx.db.run(
      `UPDATE google_member SET "userId" = ?, mapped = ?, updated_at = ? WHERE email = ?`,
      input.userId,
      1,
      now,
      email,
    );
  else
    ctx.db.run(
      `INSERT INTO google_member (email, "userId", mapped, excluded, "mailboxState", updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      email,
      input.userId,
      1,
      0,
      null,
      now,
    );
  const excluded = num(have, "excluded") === 1;
  let connected = false;
  if (!excluded && num(cfg, "autoConnect") === 1)
    connected = await connectMember(ctx, {
      connectionId,
      userId: input.userId,
      email,
      key: `map:${email}:${input.userId}`,
      wait: 0,
    });
  return { email, userId: input.userId, mapped: true, connected };
}

/** Choose Mail, Calendar and Files separately, after setup too. What is turned off stops for everyone at once; what is turned on comes in for everyone who is included. The scopes in the Admin console do not change by themselves: a wider choice needs them added there, and the next probe says so. */
export async function dwdSetData(ctx: GoogleCtx, input: { data: DataChoice; idempotencyKey: string }) {
  ensure(ctx);
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  if (!cfg || num(cfg, "configured") !== 1 || !connectionId)
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "Google delegation is not set up." });
  const before = dataOf(cfg),
    next = input.data;
  ctx.db.run(
    `UPDATE google_config SET "dataMail" = ?, "dataCalendar" = ?, "dataFiles" = ?, updated_at = ? WHERE id = ?`,
    next.mail ? 1 : 0,
    next.calendar ? 1 : 0,
    next.files ? 1 : 0,
    ctx.now(),
    CONFIG_ID,
  );
  forgetTokens();
  const people = rowsOf(
    ctx.db.all(
      `SELECT email, "userId" FROM google_member WHERE mapped = ? AND excluded = ? AND "userId" IS NOT NULL`,
      1,
      0,
    ),
  );
  for (const [i, m] of people.entries()) {
    const email = str(m, "email"),
      userId = str(m, "userId");
    if (before.mail !== next.mail) {
      await ctx
        .call("mail.member_pause", { provider: "google", address: email, paused: !next.mail })
        .catch((e: unknown) => ctx.log.warn("google mailbox change failed", { code: codeOf(e) }));
      if (next.mail) {
        await ctx.call("mail.auto_connect_members", {
          provider: "google",
          members: [{ userId, email }],
          idempotencyKey: `${input.idempotencyKey}:${email}`,
        });
        await queueFirstPull(ctx, connectionId, email, i);
      } else ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, null, email);
    }
    if (before.calendar !== next.calendar)
      await connectCalendar(ctx, { connectionId, userId, email, connected: next.calendar });
    if (before.files !== next.files)
      await ctx
        .call("mounts.account_pause", { account: email, paused: !next.files })
        .catch((e: unknown) => ctx.log.warn("google mount change failed", { code: codeOf(e) }));
  }
  return { data: next, scopes: scopesFor(next) };
}

/** The removal wizard ended this person: nothing of theirs is read any more. */
export async function personLeft(ctx: GoogleCtx, event: { payload: { personId?: string } }): Promise<string[]> {
  const gone = event.payload.personId;
  if (typeof gone !== "string" || !/^usr_[a-z0-9]+$/.test(gone)) return [];
  ensure(ctx);
  const rows = rowsOf(ctx.db.all(`SELECT email FROM google_member WHERE "userId" = ? AND mapped = ?`, gone, 1)).map(
    (r) => str(r, "email"),
  );
  for (const email of rows) {
    ctx.db.run(
      `UPDATE google_member SET mapped = ?, "mailboxState" = ?, updated_at = ? WHERE email = ?`,
      0,
      "paused",
      ctx.now(),
      email,
    );
    ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, null, email);
  }
  if (rows.length) forgetTokens();
  return [];
}

/** Who reached whose Google data: newest first, a page at a time. `onBehalf` is the person an agent worked for. */
export async function accessLog(ctx: GoogleCtx, input: { cursor?: string; limit?: number; mailbox?: string }) {
  ensure(ctx);
  const limit = input.limit ?? 100;
  const offset = input.cursor === undefined ? 0 : Number(input.cursor);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) bad(ctx, "Limit must be from 1 to 500.");
  if (!Number.isSafeInteger(offset) || offset < 0) bad(ctx, "Cursor is not valid.");
  const mailbox = input.mailbox === undefined ? undefined : normalizeEmail(input.mailbox);
  const rows = rowsOf(
    mailbox
      ? ctx.db.all(
          `SELECT * FROM google_read_log WHERE subject = ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
          mailbox,
          limit + 1,
          offset,
        )
      : ctx.db.all(`SELECT * FROM google_read_log ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`, limit + 1, offset),
  );
  const entries = rows.slice(0, limit).map((r) => ({
    who: str(r, "actor"),
    ...(strOrNull(r, "onBehalf") ? { onBehalf: str(r, "onBehalf") } : {}),
    mailbox: str(r, "subject"),
    cap: str(r, "cap"),
    at: num(r, "at"),
  }));
  return { entries, ...(rows.length > limit ? { next: String(offset + limit) } : {}) };
}

export async function dwdDisable(ctx: GoogleCtx) {
  ensure(ctx);
  ctx.db.run(`UPDATE google_config SET configured = ?, updated_at = ? WHERE id = ?`, 0, ctx.now(), CONFIG_ID);
  ctx.db.run(`UPDATE google_member SET "mailboxState" = ?, updated_at = ? WHERE mapped = ?`, "paused", ctx.now(), 1);
  ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE "nextPollAt" IS NOT NULL`, null);
  forgetTokens();
  ctx.emit("google.dwd_revoked", "connector/google", { connector: "google", by: ctx.principal.id });
  return { disabled: true };
}

export async function health(ctx: GoogleCtx, input: { as?: string }) {
  ensure(ctx);
  const cfg = config(ctx);
  const connectionId = strOrNull(cfg, "connectionId");
  const admin = strOrNull(cfg, "adminEmail");
  if (!cfg || num(cfg, "configured") !== 1 || !connectionId || !admin)
    return { state: "healthy" as const, detail: "Google delegation is not set up yet." };
  const started = ctx.now();
  try {
    const p = await probeProfile(ctx, connectionId, input.as ? normalizeEmail(input.as) : admin, "google.health");
    const latencyMs = Math.max(0, ctx.now() - started);
    if (p.status < 300) return { state: "healthy" as const, latencyMs };
    if (p.status === 429 || p.status >= 500)
      return { state: "degraded" as const, detail: `Google answered ${p.status}.`, latencyMs };
    return {
      state: "down" as const,
      detail: "Google refused the delegated sign-in. Check the key and the scopes.",
      latencyMs,
    };
  } catch (e) {
    if (codeOf(e) === "provider.auth_failed")
      return { state: "down" as const, detail: "Google refused the delegated sign-in. Check the key and the scopes." };
    if (codeOf(e) === "provider.network" || codeOf(e) === "provider.unavailable")
      return { state: "degraded" as const, detail: "Google could not be reached." };
    throw e;
  }
}

// ---- push

export async function receivePush(
  ctx: GoogleCtx,
  input: {
    kind: "gmail" | "calendar" | "drive" | "meet";
    messageId: string;
    mailbox?: string;
    historyId?: string;
    channelId?: string;
    resourceState?: string;
    resourceId?: string;
  },
) {
  ensure(ctx);
  if (typeof input.messageId !== "string" || input.messageId.length === 0)
    bad(ctx, "A push notice needs its message id.");
  if (first(ctx.db.all(`SELECT "messageId" FROM google_push_seen WHERE "messageId" = ?`, input.messageId)))
    return { accepted: false };
  ctx.db.run(
    `INSERT INTO google_push_seen ("messageId", kind, at) VALUES (?, ?, ?)`,
    input.messageId,
    input.kind,
    ctx.now(),
  );
  const payload: Record<string, unknown> = { connector: "google", kind: input.kind, messageId: input.messageId };
  for (const k of ["mailbox", "historyId", "channelId", "resourceState", "resourceId"] as const)
    if (input[k] !== undefined) payload[k] = input[k];
  ctx.emit("google.push_received", "connector/google", payload);
  const pulled = input.kind === "gmail" && input.mailbox ? await pullAndSchedule(ctx, normalizeEmail(input.mailbox), input.messageId) : false;
  // a Drive change notice wakes the mounts that watch that channel; the first notice after a watch opens ("sync") only says the channel works
  if (input.kind === "drive" && input.channelId && input.resourceState !== "sync") {
    await ctx
      .call("mounts.nudge", { source: "google", channelId: input.channelId })
      .catch((e: unknown) => ctx.log.warn("google drive nudge failed", { code: codeOf(e) }));
  }
  return { accepted: true, ...(pulled ? { pulled } : {}) };
}

/** Pull one mailbox for a push notice or a poll, then keep exactly one future poll queued for it. A failed pull never fails the notice. True when it read to the end. */
async function pullAndSchedule(ctx: GoogleCtx, email: string, cause: string): Promise<boolean> {
  const cfg = config(ctx);
  const workspaceId = strOrNull(cfg, "connectionId");
  const member = first(ctx.db.all(`SELECT mapped, excluded FROM google_member WHERE email = ?`, email));
  const delegated =
    !!cfg &&
    num(cfg, "configured") === 1 &&
    !!workspaceId &&
    !!member &&
    num(member, "mapped") === 1 &&
    num(member, "excluded") !== 1;
  // an address the Workspace covers is read through the delegation; any other is a person's own sign-in (google.user.*), if there is one
  const own = delegated ? null : userAccountByEmail(ctx, email);
  const connectionId = delegated ? workspaceId! : own?.accountId;
  if (!connectionId) return false;
  const now = ctx.now();
  if (delegated && !pullsItself(ctx, email)) {
    // a poll a person queued for someone else's mailbox: the host takes the chain over, unless a newer poll is already waiting
    if (!(num(first(ctx.db.all(`SELECT "nextPollAt" FROM google_mailbox WHERE email = ?`, email)), "nextPollAt") > now))
      ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, HANDED_OFF, email);
    return false;
  }
  let delay: number;
  let read = false;
  try {
    const pull = await pullMailbox(ctx, { connectionId, mailbox: email });
    read = pull.complete;
    delay = pull.complete ? pull.nextPollMs : pollInterval(now, null, false);
    ctx.log.info("google pull", {
      mailbox: email,
      ingested: pull.ingested,
      deduped: pull.deduped,
      skipped: pull.skipped,
      complete: pull.complete,
      bootstrapped: pull.bootstrapped,
      cause,
    });
  } catch (e) {
    ctx.log.warn("google pull failed", { mailbox: email, code: codeOf(e), cause });
    // a person's own sign-in that the provider no longer accepts: say so once and stop polling (signing in again starts the chain)
    if (own && !delegated && codeOf(e) === "provider.auth_failed") {
      await userSigninLost(ctx, own);
      ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, null, email);
      return false;
    }
    delay = pollInterval(now, null, false);
  }
  // Meet transcripts ride on the same pass; a Meet failure never fails the mailbox pull. A person's own sign-in carries mail only.
  if (delegated) {
    await pullMeet(ctx, { connectionId, mailbox: email }).catch((e: unknown) =>
      ctx.log.warn("google meet pull failed", { mailbox: email, code: codeOf(e) }),
    );
  }
  const box = first(ctx.db.all(`SELECT "nextPollAt" FROM google_mailbox WHERE email = ?`, email));
  const queued = box && typeof box.nextPollAt === "number" ? box.nextPollAt : 0;
  if (queued > now) return read; // a poll is already waiting; a push or a manual sync does not start a second chain
  const at = now + delay;
  ensureMailbox(ctx, email, connectionId);
  ctx.db.run(`UPDATE google_mailbox SET "nextPollAt" = ? WHERE email = ?`, at, email);
  await ctx.schedule(at, "google.receive_push", { kind: "gmail", messageId: `poll:${email}:${at}`, mailbox: email });
  return read;
}

// ---- Calendar

const mapEvent = (e: Record<string, unknown>) => {
  const out: Record<string, unknown> = { id: text(e.id) ?? "", start: obj(e.start), end: obj(e.end) };
  for (const k of [
    "status",
    "summary",
    "location",
    "hangoutLink",
    "updated",
    "description",
    "recurringEventId",
  ] as const)
    if (text(e[k]) !== undefined) out[k] = text(e[k]);
  if (e.organizer && typeof e.organizer === "object") out.organizer = obj(e.organizer);
  if (e.conferenceData && typeof e.conferenceData === "object") out.conferenceData = obj(e.conferenceData);
  if (Array.isArray(e.attendees)) {
    out.attendees = e.attendees.map((x) => {
      const o = obj(x);
      const att: Record<string, unknown> = { email: text(o.email) ?? "" };
      if (text(o.responseStatus) !== undefined) att.responseStatus = text(o.responseStatus);
      if (typeof o.optional === "boolean") att.optional = o.optional;
      return att;
    });
  }
  return out;
};
const cal = (c: string): string => `${CALENDAR}/calendars/${enc(c)}`;

export async function calendarList(ctx: GoogleCtx, a: Act) {
  const r = await g(ctx, a, "google.calendar.list_calendars", "calendar", {
    url: `${CALENDAR}/users/me/calendarList`,
    bulk: true,
  });
  return {
    calendars: list(r.items).map((x) => {
      const o = obj(x);
      const c: Record<string, unknown> = { id: text(o.id) ?? "", summary: text(o.summary) ?? "" };
      if (typeof o.primary === "boolean") c.primary = o.primary;
      if (text(o.backgroundColor)) c.backgroundColor = text(o.backgroundColor);
      if (text(o.accessRole)) c.accessRole = text(o.accessRole);
      return c;
    }),
  };
}

export async function eventsList(
  ctx: GoogleCtx,
  a: Act & {
    calendarId: string;
    timeMin?: string;
    timeMax?: string;
    q?: string;
    syncToken?: string;
    updatedMin?: string;
    pageToken?: string;
  },
) {
  // With a sync token Google refuses every other filter. With only a window Google gives no sync token, so `updatedMin` is the other way to ask for what changed: it keeps the
  // window and adds the cancelled events, so a delete in the window still arrives.
  const q = a.syncToken
    ? { syncToken: a.syncToken, pageToken: a.pageToken }
    : {
        timeMin: a.timeMin,
        timeMax: a.timeMax,
        q: a.q,
        pageToken: a.pageToken,
        ...(a.updatedMin ? { updatedMin: a.updatedMin, showDeleted: true } : {}),
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 250,
      };
  const r = await g(ctx, a, "google.calendar.list_events", "calendar", {
    url: `${cal(a.calendarId)}/events`,
    query: q,
    bulk: true,
  });
  const out: Record<string, unknown> = { events: list(r.items).map((x) => mapEvent(obj(x))) };
  if (text(r.nextPageToken)) out.nextPageToken = text(r.nextPageToken);
  if (text(r.nextSyncToken)) out.nextSyncToken = text(r.nextSyncToken);
  return out;
}

export async function eventGet(ctx: GoogleCtx, a: Act & { calendarId: string; eventId: string }) {
  return {
    event: mapEvent(
      await g(ctx, a, "google.calendar.get_event", "calendar", {
        url: `${cal(a.calendarId)}/events/${enc(a.eventId)}`,
      }),
    ),
  };
}

interface EventWrite {
  calendarId: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: Record<string, unknown>;
  end?: Record<string, unknown>;
  attendees?: { email: string; optional?: boolean }[];
  conference?: boolean;
  sendUpdates?: "all" | "externalOnly" | "none";
}
function eventBody(ctx: GoogleCtx, a: EventWrite): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of ["summary", "description", "location", "start", "end"] as const)
    if (a[k] !== undefined) body[k] = a[k];
  if (a.attendees) {
    for (const x of a.attendees) if (!EMAIL.test(x.email)) bad(ctx, "An attendee address is not an email.");
    body.attendees = a.attendees.map((x) => ({
      email: normalizeEmail(x.email),
      ...(x.optional !== undefined ? { optional: x.optional } : {}),
    }));
  }
  if (a.conference)
    body.conferenceData = {
      createRequest: { requestId: newId("cnf", ctx.now()), conferenceSolutionKey: { type: "hangoutsMeet" } },
    };
  return body;
}

export async function eventCreate(ctx: GoogleCtx, a: Act & EventWrite) {
  const r = await g(ctx, a, "google.calendar.create_event", "calendar", {
    method: "POST",
    url: `${cal(a.calendarId)}/events`,
    query: { sendUpdates: a.sendUpdates ?? "all", ...(a.conference ? { conferenceDataVersion: 1 } : {}) },
    body: eventBody(ctx, a),
  });
  return { event: mapEvent(r) };
}

export async function eventUpdate(ctx: GoogleCtx, a: Act & EventWrite & { eventId: string }) {
  const r = await g(ctx, a, "google.calendar.update_event", "calendar", {
    method: "PATCH",
    url: `${cal(a.calendarId)}/events/${enc(a.eventId)}`,
    query: { sendUpdates: a.sendUpdates ?? "all", ...(a.conference ? { conferenceDataVersion: 1 } : {}) },
    body: eventBody(ctx, a),
  });
  return { event: mapEvent(r) };
}

export async function eventDelete(
  ctx: GoogleCtx,
  a: Act & { calendarId: string; eventId: string; sendUpdates?: "all" | "externalOnly" | "none" },
) {
  await g(ctx, a, "google.calendar.delete_event", "calendar", {
    method: "DELETE",
    url: `${cal(a.calendarId)}/events/${enc(a.eventId)}`,
    query: { sendUpdates: a.sendUpdates ?? "all" },
  });
  return { deleted: true };
}

export async function eventRespond(
  ctx: GoogleCtx,
  a: Act & { calendarId: string; eventId: string; response: "accepted" | "declined" | "tentative" },
) {
  const url = `${cal(a.calendarId)}/events/${enc(a.eventId)}`;
  const got = await apiRaw(ctx, {
    cap: "google.calendar.respond",
    connectionId: a.connectionId,
    ...(a.as ? { as: a.as } : {}),
    scope: "calendar",
    url,
  });
  if (got.status >= 300) throw refusal(ctx, got.status, got.json);
  let found = false;
  const attendees = list(got.json.attendees).map((x) => {
    const o = obj(x);
    if (o.self === true || normalizeEmail(text(o.email) ?? "") === got.sub) {
      found = true;
      return { ...o, responseStatus: a.response };
    }
    return o;
  });
  if (!found)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "You are not on that event's guest list.",
    });
  const r = await g(ctx, a, "google.calendar.respond", "calendar", {
    method: "PATCH",
    url,
    query: { sendUpdates: "all" },
    body: { attendees },
  });
  return { event: mapEvent(r) };
}

export async function freeBusy(ctx: GoogleCtx, a: Act & { emails: string[]; timeMin: string; timeMax: string }) {
  for (const e of a.emails) if (!EMAIL.test(e)) bad(ctx, "An address is not an email.");
  const r = await g(ctx, a, "google.calendar.free_busy", "calendar", {
    method: "POST",
    url: `${CALENDAR}/freeBusy`,
    body: { timeMin: a.timeMin, timeMax: a.timeMax, items: a.emails.map((id) => ({ id: normalizeEmail(id) })) },
  });
  const busy: { email: string; start: string; end: string }[] = [];
  for (const [email, v] of Object.entries(obj(r.calendars))) {
    for (const b of list(obj(v).busy))
      busy.push({ email, start: text(obj(b).start) ?? "", end: text(obj(b).end) ?? "" });
  }
  return { busy };
}

/** Google is handed the push secret with the address, so the address must be this server's own hook: https, no sign-in in it, ending /hooks/google/<kind>. */
function hookAddress(ctx: GoogleCtx, address: string, kind: "calendar" | "drive"): void {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return bad(ctx, "The push address is not an address.");
  }
  if (u.protocol !== "https:" || u.username || u.password || !u.pathname.endsWith(`/hooks/google/${kind}`))
    bad(ctx, `The push address must be this server's https address ending /hooks/google/${kind}.`);
}

async function watchReply(r: Record<string, unknown>) {
  return { resourceId: text(r.resourceId) ?? "", expiration: int(r.expiration) ?? 0 };
}

export async function calendarWatch(
  ctx: GoogleCtx,
  a: Act & { calendarId: string; channelId: string; address: string },
) {
  hookAddress(ctx, a.address, "calendar");
  return watchReply(
    await g(ctx, a, "google.calendar.watch", "calendar", {
      method: "POST",
      url: `${cal(a.calendarId)}/events/watch`,
      body: { id: a.channelId, type: "web_hook", address: a.address, token: pushToken(ctx) },
    }),
  );
}

export async function calendarStopWatch(ctx: GoogleCtx, a: Act & { channelId: string; resourceId: string }) {
  await g(ctx, a, "google.calendar.stop_watch", "calendar", {
    method: "POST",
    url: `${CALENDAR}/channels/stop`,
    body: { id: a.channelId, resourceId: a.resourceId },
  });
  return { stopped: true };
}

// ---- Drive

const FILE_FIELDS =
  "id,name,mimeType,parents,modifiedTime,size,webViewLink,driveId,headRevisionId,trashed,capabilities(canEdit),lastModifyingUser(displayName,emailAddress)";
const mapFile = (f: Record<string, unknown>) => {
  const out: Record<string, unknown> = {
    id: text(f.id) ?? "",
    name: text(f.name) ?? "",
    mimeType: text(f.mimeType) ?? "",
  };
  if (Array.isArray(f.parents)) out.parents = f.parents.filter((x): x is string => typeof x === "string");
  for (const k of ["modifiedTime", "webViewLink", "driveId"] as const)
    if (text(f[k]) !== undefined) out[k] = text(f[k]);
  const size = int(f.size);
  if (size !== undefined) out.size = size;
  if (text(f.headRevisionId) !== undefined) out.headRevisionId = text(f.headRevisionId);
  if (f.trashed === true) out.trashed = true;
  if (typeof obj(f.capabilities).canEdit === "boolean") out.canEdit = obj(f.capabilities).canEdit;
  const who = mapUser(obj(f.lastModifyingUser));
  if (who) out.lastModifyingUser = who;
  return out;
};
/** Drive's person, as the name and address shown for "last edited by". */
function mapUser(u: Record<string, unknown>): { name?: string; email?: string } | undefined {
  const out: { name?: string; email?: string } = {};
  if (text(u.displayName) !== undefined) out.name = text(u.displayName);
  if (text(u.emailAddress) !== undefined) out.email = text(u.emailAddress);
  return out.name !== undefined || out.email !== undefined ? out : undefined;
}
const shared = { supportsAllDrives: true } as const;
const quote = (s: string): string => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
/**
 * A create that timed out may have made the file: Drive makes it and the answer is lost, and a retry would make a second one. Every file or folder Vyre creates carries the request's key as an app
 * property, and a create first looks for one that already has it and takes that one. The key is the same on every retry of one change.
 */
const KEY_PROP = "vyre_key";
async function adopt(ctx: GoogleCtx, a: Act, cap: string, key: string | undefined, parentId: string | undefined) {
  if (key === undefined || key === "") return undefined;
  const r = await g(ctx, a, cap, "drive", {
    url: `${DRIVE}/files`,
    query: {
      q: `appProperties has { key='${KEY_PROP}' and value='${quote(key)}' } and trashed = false${parentId ? ` and '${quote(parentId)}' in parents` : ""}`,
      fields: `files(${FILE_FIELDS})`,
      pageSize: 1,
      ...shared,
    },
  });
  const first = list(r.files)[0];
  return first === undefined ? undefined : mapFile(obj(first));
}
const keyOf = (a: unknown): string | undefined => {
  const k = (a as { idempotencyKey?: unknown }).idempotencyKey;
  return typeof k === "string" ? k : undefined;
};

export async function driveList(
  ctx: GoogleCtx,
  a: Act & { q?: string; driveId?: string; parentId?: string; pageToken?: string; pageSize?: number },
) {
  const terms = [a.q, a.parentId ? `'${quote(a.parentId)}' in parents` : undefined].filter((x): x is string => !!x);
  if (!terms.some((t) => /\btrashed\b/.test(t))) terms.push("trashed = false");
  const r = await g(ctx, a, "google.drive.list_files", "drive", {
    url: `${DRIVE}/files`,
    bulk: true,
    query: {
      q: terms.join(" and "),
      pageSize: a.pageSize,
      pageToken: a.pageToken,
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      ...shared,
      includeItemsFromAllDrives: true,
      ...(a.driveId ? { corpora: "drive", driveId: a.driveId } : {}),
    },
  });
  const out: Record<string, unknown> = { files: list(r.files).map((f) => mapFile(obj(f))) };
  if (text(r.nextPageToken)) out.nextPageToken = text(r.nextPageToken);
  return out;
}

export async function driveGet(ctx: GoogleCtx, a: Act & { fileId: string }) {
  return {
    file: mapFile(
      await g(ctx, a, "google.drive.get_file", "drive", {
        url: `${DRIVE}/files/${enc(a.fileId)}`,
        query: { fields: FILE_FIELDS, ...shared },
      }),
    ),
  };
}

export async function driveDownload(ctx: GoogleCtx, a: Act & { fileId: string }) {
  const { token } = await bearer(ctx, {
    cap: "google.drive.download_file",
    connectionId: a.connectionId,
    ...(a.as ? { as: a.as } : {}),
    scope: "drive",
  });
  const got = await needHost(ctx).download(ctx, {
    url: `${DRIVE}/files/${enc(a.fileId)}?alt=media&supportsAllDrives=true`,
    token,
  });
  return { blobId: got.blobId, size: got.size, mimeType: got.mime };
}

export async function driveExport(ctx: GoogleCtx, a: Act & { fileId: string; mimeType: string }) {
  const { token } = await bearer(ctx, {
    cap: "google.drive.export_file",
    connectionId: a.connectionId,
    ...(a.as ? { as: a.as } : {}),
    scope: "drive",
  });
  const got = await needHost(ctx).download(ctx, {
    url: `${DRIVE}/files/${enc(a.fileId)}/export?mimeType=${enc(a.mimeType)}`,
    token,
    mime: a.mimeType,
  });
  return { blobId: got.blobId, size: got.size };
}

export async function drivePermissions(ctx: GoogleCtx, a: Act & { fileId: string }) {
  const r = await g(ctx, a, "google.drive.get_permissions", "drive", {
    url: `${DRIVE}/files/${enc(a.fileId)}/permissions`,
    query: { fields: "permissions(id,role,type,emailAddress)", ...shared },
  });
  return {
    permissions: list(r.permissions).map((x) => {
      const o = obj(x);
      const p: Record<string, unknown> = { id: text(o.id) ?? "", role: text(o.role) ?? "", type: text(o.type) ?? "" };
      if (text(o.emailAddress)) p.emailAddress = text(o.emailAddress);
      return p;
    }),
  };
}

/**
 * Send a Space file to Drive. Without `remoteId` it is a new file; with it the file's content is replaced in place (a new revision).
 * `ifRevision` makes the replace conditional: Drive has no If-Match, so the head revision is read first and a file that moved on is left alone (`stale`, with its current metadata).
 */
export async function driveUpload(
  ctx: GoogleCtx,
  a: Act & { name: string; parentId?: string; fileId: string; remoteId?: string; ifRevision?: string },
) {
  if (a.remoteId !== undefined && a.ifRevision !== undefined) {
    const raw = await g(ctx, a, "google.drive.upload_file", "drive", {
      url: `${DRIVE}/files/${enc(a.remoteId)}`,
      query: { fields: `${FILE_FIELDS},appProperties`, ...shared },
    });
    const now = mapFile(raw);
    // this very upload already landed (the daemon stopped before the answer was read): the file carries this request's key, so it is taken as sent, not written again and not taken for someone else's change
    if (keyOf(a) !== undefined && obj(raw.appProperties)[KEY_PROP] === keyOf(a)) return { file: now };
    if (now.headRevisionId !== a.ifRevision) return { file: now, stale: true };
  }
  if (a.remoteId === undefined) {
    // a create that was sent before and not heard back: the file is there, and it is taken, not made again
    const there = await adopt(ctx, a, "google.drive.upload_file", keyOf(a), a.parentId);
    if (there !== undefined) return { file: there };
  }
  const { token } = await bearer(ctx, {
    cap: "google.drive.upload_file",
    connectionId: a.connectionId,
    ...(a.as ? { as: a.as } : {}),
    scope: "drive",
  });
  const base = "https://www.googleapis.com/upload/drive/v3/files";
  const answered =
    a.remoteId !== undefined
      ? await needHost(ctx).upload(ctx, {
          url: `${base}/${enc(a.remoteId)}?uploadType=multipart&supportsAllDrives=true&fields=${enc(FILE_FIELDS)}`,
          token,
          fileId: a.fileId,
          metadata: keyOf(a) !== undefined ? { appProperties: { [KEY_PROP]: keyOf(a) } } : {},
          method: "PATCH",
        })
      : await needHost(ctx).upload(ctx, {
          url: `${base}?uploadType=multipart&supportsAllDrives=true&fields=${enc(FILE_FIELDS)}`,
          token,
          fileId: a.fileId,
          metadata: {
            name: a.name,
            ...(a.parentId ? { parents: [a.parentId] } : {}),
            ...(keyOf(a) !== undefined ? { appProperties: { [KEY_PROP]: keyOf(a) } } : {}),
          },
        });
  return { file: mapFile(obj(answered)) };
}

/** The revisions Drive keeps of a file, newest last. */
export async function driveRevisions(ctx: GoogleCtx, a: Act & { fileId: string }) {
  // Drive pages its revisions (200 at most a page): every page is read, or a file with more would show only its oldest
  const all: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 50; page++) {
    const r = await g(ctx, a, "google.drive.list_revisions", "drive", {
      url: `${DRIVE}/files/${enc(a.fileId)}/revisions`,
      bulk: true,
      query: {
        pageSize: 200,
        fields: "nextPageToken,revisions(id,modifiedTime,size,published,lastModifyingUser(displayName,emailAddress))",
        ...(pageToken !== undefined ? { pageToken } : {}),
      },
    });
    all.push(...list(r.revisions));
    pageToken = text(r.nextPageToken);
    if (pageToken === undefined) break;
  }
  return {
    revisions: all.map((x) => {
      const o = obj(x);
      const rev: Record<string, unknown> = { id: text(o.id) ?? "", modifiedTime: text(o.modifiedTime) ?? "" };
      const size = int(o.size);
      if (size !== undefined) rev.size = size;
      if (o.published === true) rev.published = true;
      const who = mapUser(obj(o.lastModifyingUser));
      if (who) rev.lastModifyingUser = who;
      return rev;
    }),
  };
}

export async function driveRevisionDownload(ctx: GoogleCtx, a: Act & { fileId: string; revisionId: string }) {
  const { token } = await bearer(ctx, {
    cap: "google.drive.download_revision",
    connectionId: a.connectionId,
    ...(a.as ? { as: a.as } : {}),
    scope: "drive",
  });
  const got = await needHost(ctx).download(ctx, {
    url: `${DRIVE}/files/${enc(a.fileId)}/revisions/${enc(a.revisionId)}?alt=media`,
    token,
  });
  return { blobId: got.blobId, size: got.size, mimeType: got.mime };
}

export async function driveCreateFolder(ctx: GoogleCtx, a: Act & { name: string; parentId?: string }) {
  const there = await adopt(ctx, a, "google.drive.create_folder", keyOf(a), a.parentId);
  if (there !== undefined) return { file: there };
  const r = await g(ctx, a, "google.drive.create_folder", "drive", {
    method: "POST",
    url: `${DRIVE}/files`,
    query: { fields: FILE_FIELDS, ...shared },
    body: {
      name: a.name,
      mimeType: "application/vnd.google-apps.folder",
      ...(a.parentId ? { parents: [a.parentId] } : {}),
      ...(keyOf(a) !== undefined ? { appProperties: { [KEY_PROP]: keyOf(a) } } : {}),
    },
  });
  return { file: mapFile(r) };
}

export async function driveCopy(ctx: GoogleCtx, a: Act & { fileId: string; name?: string; parentId?: string }) {
  const r = await g(ctx, a, "google.drive.copy_file", "drive", {
    method: "POST",
    url: `${DRIVE}/files/${enc(a.fileId)}/copy`,
    query: { fields: FILE_FIELDS, ...shared },
    body: { ...(a.name ? { name: a.name } : {}), ...(a.parentId ? { parents: [a.parentId] } : {}) },
  });
  return { file: mapFile(r) };
}

export async function driveShare(
  ctx: GoogleCtx,
  a: Act & { fileId: string; emails: string[]; role: "reader" | "commenter" | "writer"; notify?: boolean },
) {
  for (const e of a.emails) if (!EMAIL.test(e)) bad(ctx, "An address is not an email.");
  for (const e of a.emails) {
    await g(ctx, a, "google.drive.share_file", "drive", {
      method: "POST",
      url: `${DRIVE}/files/${enc(a.fileId)}/permissions`,
      query: { sendNotificationEmail: a.notify ?? true, ...shared },
      body: { type: "user", role: a.role, emailAddress: normalizeEmail(e) },
    });
  }
  return { shared: true };
}

export async function driveTrash(ctx: GoogleCtx, a: Act & { fileId: string }) {
  await g(ctx, a, "google.drive.trash_file", "drive", {
    method: "PATCH",
    url: `${DRIVE}/files/${enc(a.fileId)}`,
    query: { ...shared },
    body: { trashed: true },
  });
  return { trashed: true };
}

/** Rename, move or untrash a file in place: the same Drive file, so its id, links and sharing stay. A move names the folder it leaves and the one it enters. */
export async function driveUpdate(
  ctx: GoogleCtx,
  a: Act & { fileId: string; name?: string; addParentId?: string; removeParentId?: string; trashed?: boolean },
) {
  const body: Record<string, unknown> = {};
  if (a.name !== undefined) body.name = a.name;
  if (a.trashed !== undefined) body.trashed = a.trashed;
  const r = await g(ctx, a, "google.drive.update_file", "drive", {
    method: "PATCH",
    url: `${DRIVE}/files/${enc(a.fileId)}`,
    query: {
      fields: FILE_FIELDS,
      ...shared,
      ...(a.addParentId ? { addParents: a.addParentId } : {}),
      ...(a.removeParentId ? { removeParents: a.removeParentId } : {}),
    },
    body,
  });
  return { file: mapFile(r) };
}

export async function driveChanges(ctx: GoogleCtx, a: Act & { pageToken: string; driveId?: string }) {
  const r = await g(ctx, a, "google.drive.list_changes", "drive", {
    url: `${DRIVE}/changes`,
    bulk: true,
    query: {
      pageToken: a.pageToken,
      ...(a.driveId ? { driveId: a.driveId } : {}),
      includeItemsFromAllDrives: true,
      ...shared,
      fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
    },
  });
  const out: Record<string, unknown> = {
    changes: list(r.changes).map((c) => {
      const o = obj(c);
      const ch: Record<string, unknown> = { fileId: text(o.fileId) ?? "", removed: o.removed === true };
      if (o.file && typeof o.file === "object") ch.file = mapFile(obj(o.file));
      return ch;
    }),
  };
  if (text(r.newStartPageToken)) out.newStartPageToken = text(r.newStartPageToken);
  if (text(r.nextPageToken)) out.nextPageToken = text(r.nextPageToken);
  return out;
}

export async function driveStartToken(ctx: GoogleCtx, a: Act & { driveId?: string }) {
  const r = await g(ctx, a, "google.drive.changes_start_token", "drive", {
    url: `${DRIVE}/changes/startPageToken`,
    query: { ...(a.driveId ? { driveId: a.driveId } : {}), ...shared },
  });
  return { startPageToken: text(r.startPageToken) ?? "" };
}

export async function driveWatch(
  ctx: GoogleCtx,
  a: Act & { pageToken: string; channelId: string; address: string; driveId?: string },
) {
  hookAddress(ctx, a.address, "drive");
  return watchReply(
    await g(ctx, a, "google.drive.watch_changes", "drive", {
      method: "POST",
      url: `${DRIVE}/changes/watch`,
      query: {
        pageToken: a.pageToken,
        ...(a.driveId ? { driveId: a.driveId } : {}),
        includeItemsFromAllDrives: true,
        ...shared,
      },
      body: { id: a.channelId, type: "web_hook", address: a.address, token: pushToken(ctx) },
    }),
  );
}

export async function driveStopWatch(ctx: GoogleCtx, a: Act & { channelId: string; resourceId: string }) {
  await g(ctx, a, "google.drive.stop_watch", "drive", {
    method: "POST",
    url: `${DRIVE}/channels/stop`,
    body: { id: a.channelId, resourceId: a.resourceId },
  });
  return { stopped: true };
}

/** Move a new Sheets or Docs file into a Drive folder: Google creates it in My Drive. */
async function moveInto(ctx: GoogleCtx, a: Act, cap: string, fileId: string, parentId: string): Promise<void> {
  const cur = await g(ctx, a, cap, "drive", {
    url: `${DRIVE}/files/${enc(fileId)}`,
    query: { fields: "parents", ...shared },
  });
  const from = list(cur.parents)
    .filter((x): x is string => typeof x === "string")
    .join(",");
  await g(ctx, a, cap, "drive", {
    method: "PATCH",
    url: `${DRIVE}/files/${enc(fileId)}`,
    query: { addParents: parentId, ...(from ? { removeParents: from } : {}), ...shared },
    body: {},
  });
}

// ---- Sheets

export async function sheetGet(ctx: GoogleCtx, a: Act & { spreadsheetId: string }) {
  const r = await g(ctx, a, "google.sheets.get_spreadsheet", "spreadsheets", {
    url: `${SHEETS}/${enc(a.spreadsheetId)}`,
    query: { fields: "properties.title,sheets.properties" },
  });
  return {
    title: text(obj(r.properties).title) ?? "",
    sheets: list(r.sheets).map((s) => {
      const p = obj(obj(s).properties);
      const grid = obj(p.gridProperties);
      const out: Record<string, unknown> = { sheetId: int(p.sheetId) ?? 0, title: text(p.title) ?? "" };
      if (int(grid.rowCount) !== undefined) out.rows = int(grid.rowCount);
      if (int(grid.columnCount) !== undefined) out.columns = int(grid.columnCount);
      return out;
    }),
  };
}

export async function sheetValues(ctx: GoogleCtx, a: Act & { spreadsheetId: string; range: string }) {
  const r = await g(ctx, a, "google.sheets.get_values", "spreadsheets", {
    url: `${SHEETS}/${enc(a.spreadsheetId)}/values/${enc(a.range)}`,
    bulk: true,
  });
  return { values: list(r.values).map((row) => list(row).map((c) => String(c))) };
}

export async function sheetUpdate(
  ctx: GoogleCtx,
  a: Act & { spreadsheetId: string; range: string; values: string[][]; valueInputOption?: "RAW" | "USER_ENTERED" },
) {
  const r = await g(ctx, a, "google.sheets.update_values", "spreadsheets", {
    method: "PUT",
    url: `${SHEETS}/${enc(a.spreadsheetId)}/values/${enc(a.range)}`,
    query: { valueInputOption: a.valueInputOption ?? "USER_ENTERED" },
    body: { range: a.range, majorDimension: "ROWS", values: a.values },
  });
  return { updatedCells: int(r.updatedCells) ?? 0 };
}

export async function sheetAppend(
  ctx: GoogleCtx,
  a: Act & { spreadsheetId: string; range: string; values: string[][] },
) {
  const r = await g(ctx, a, "google.sheets.append_values", "spreadsheets", {
    method: "POST",
    url: `${SHEETS}/${enc(a.spreadsheetId)}/values/${enc(a.range)}:append`,
    query: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    body: { majorDimension: "ROWS", values: a.values },
  });
  return { updatedRows: int(obj(r.updates).updatedRows) ?? 0 };
}

export async function sheetCreate(ctx: GoogleCtx, a: Act & { title: string; parentId?: string }) {
  const r = await g(ctx, a, "google.sheets.create_spreadsheet", "spreadsheets", {
    method: "POST",
    url: SHEETS,
    body: { properties: { title: a.title } },
  });
  const spreadsheetId = text(r.spreadsheetId) ?? "";
  if (a.parentId) await moveInto(ctx, a, "google.sheets.create_spreadsheet", spreadsheetId, a.parentId);
  return {
    spreadsheetId,
    url: text(r.spreadsheetUrl) ?? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

export async function sheetBatch(
  ctx: GoogleCtx,
  a: Act & { spreadsheetId: string; requests: Record<string, unknown>[] },
) {
  const r = await g(ctx, a, "google.sheets.batch_update", "spreadsheets", {
    method: "POST",
    url: `${SHEETS}/${enc(a.spreadsheetId)}:batchUpdate`,
    body: { requests: a.requests },
  });
  return { applied: list(r.replies).length || a.requests.length };
}

// ---- Docs

export async function docGet(ctx: GoogleCtx, a: Act & { documentId: string }) {
  const r = await g(ctx, a, "google.docs.get_document", "documents", { url: `${DOCS}/${enc(a.documentId)}` });
  return { title: text(r.title) ?? "", body: obj(r.body) };
}

export async function docCreate(ctx: GoogleCtx, a: Act & { title: string; parentId?: string }) {
  const r = await g(ctx, a, "google.docs.create_document", "documents", {
    method: "POST",
    url: DOCS,
    body: { title: a.title },
  });
  const documentId = text(r.documentId) ?? "";
  if (a.parentId) await moveInto(ctx, a, "google.docs.create_document", documentId, a.parentId);
  return { documentId, url: `https://docs.google.com/document/d/${documentId}/edit` };
}

export async function docBatch(ctx: GoogleCtx, a: Act & { documentId: string; requests: Record<string, unknown>[] }) {
  const r = await g(ctx, a, "google.docs.batch_update", "documents", {
    method: "POST",
    url: `${DOCS}/${enc(a.documentId)}:batchUpdate`,
    body: { requests: a.requests },
  });
  return { applied: list(r.replies).length || a.requests.length };
}

// ---- Meet

const RECORD = /^conferenceRecords\/[A-Za-z0-9_-]+$/;
const TRANSCRIPT = /^conferenceRecords\/[A-Za-z0-9_-]+\/transcripts\/[A-Za-z0-9_-]+$/;
const TIME = /^[0-9T:.+\-Z]+$/;
const MEET_SCOPE = "meetings.space.readonly";

export async function meetRecords(ctx: GoogleCtx, a: Act & { from?: string; to?: string; pageToken?: string }) {
  const terms: string[] = [];
  for (const [op, v] of [
    [">=", a.from],
    ["<=", a.to],
  ] as const) {
    if (v === undefined) continue;
    if (!TIME.test(v)) bad(ctx, "A time must be an ISO timestamp.");
    terms.push(`start_time${op}"${v}"`);
  }
  const r = await g(ctx, a, "google.meet.list_conference_records", MEET_SCOPE, {
    url: `${MEET}/conferenceRecords`,
    bulk: true,
    query: { filter: terms.join(" AND ") || undefined, pageToken: a.pageToken },
  });
  const out: Record<string, unknown> = {
    records: list(r.conferenceRecords).map((x) => {
      const o = obj(x);
      const rec: Record<string, unknown> = { name: text(o.name) ?? "", startTime: text(o.startTime) ?? "" };
      if (text(o.endTime)) rec.endTime = text(o.endTime);
      if (text(o.space)) rec.space = text(o.space);
      return rec;
    }),
  };
  if (text(r.nextPageToken)) out.nextPageToken = text(r.nextPageToken);
  return out;
}

export async function meetRecordings(ctx: GoogleCtx, a: Act & { conferenceRecord: string }) {
  if (!RECORD.test(a.conferenceRecord)) bad(ctx, "The conference record name is not valid.");
  const r = await g(ctx, a, "google.meet.list_recordings", MEET_SCOPE, {
    url: `${MEET}/${a.conferenceRecord}/recordings`,
  });
  return {
    recordings: list(r.recordings).map((x) => {
      const o = obj(x);
      const rec: Record<string, unknown> = { name: text(o.name) ?? "", state: text(o.state) ?? "" };
      const file = text(obj(o.driveDestination).file);
      if (file) rec.driveFileId = file.replace(/^files\//, "");
      return rec;
    }),
  };
}

export async function meetTranscripts(ctx: GoogleCtx, a: Act & { conferenceRecord: string }) {
  if (!RECORD.test(a.conferenceRecord)) bad(ctx, "The conference record name is not valid.");
  const r = await g(ctx, a, "google.meet.list_transcripts", MEET_SCOPE, {
    url: `${MEET}/${a.conferenceRecord}/transcripts`,
  });
  return {
    transcripts: list(r.transcripts).map((x) => {
      const o = obj(x);
      const t: Record<string, unknown> = { name: text(o.name) ?? "", state: text(o.state) ?? "" };
      if (text(obj(o.docsDestination).document)) t.docsDocumentId = text(obj(o.docsDestination).document);
      return t;
    }),
  };
}

export async function meetEntries(ctx: GoogleCtx, a: Act & { transcript: string; pageToken?: string }) {
  if (!TRANSCRIPT.test(a.transcript)) bad(ctx, "The transcript name is not valid.");
  const r = await g(ctx, a, "google.meet.get_transcript_entries", MEET_SCOPE, {
    url: `${MEET}/${a.transcript}/entries`,
    bulk: true,
    query: { pageToken: a.pageToken },
  });
  const out: Record<string, unknown> = {
    entries: list(r.transcriptEntries).map((x) => {
      const o = obj(x);
      const e: Record<string, unknown> = { text: text(o.text) ?? "" };
      if (text(o.participant)) e.participant = text(o.participant);
      if (text(o.startTime)) e.startTime = text(o.startTime);
      return e;
    }),
  };
  if (text(r.nextPageToken)) out.nextPageToken = text(r.nextPageToken);
  return out;
}

export async function meetSubscribe(ctx: GoogleCtx, a: Act & { target: string; eventTypes: string[] }) {
  ensure(ctx);
  const topic = strOrNull(
    first(ctx.db.all(`SELECT "pubsubTopic" FROM google_mailbox WHERE "pubsubTopic" IS NOT NULL`)),
    "pubsubTopic",
  );
  if (!topic)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "Start Gmail push first: Meet notices need its Pub/Sub topic.",
    });
  const r = await g(ctx, a, "google.meet.subscribe", MEET_SCOPE, {
    method: "POST",
    url: `${EVENTS}/subscriptions`,
    body: {
      targetResource: a.target,
      eventTypes: a.eventTypes,
      payloadOptions: { includeResource: false },
      notificationEndpoint: { pubsubTopic: topic },
    },
  });
  const done = obj(r.response);
  const out: { subscription: string; expiration?: number } = { subscription: text(done.name) ?? text(r.name) ?? "" };
  const exp = Date.parse(text(done.expireTime) ?? "");
  if (Number.isFinite(exp)) out.expiration = exp;
  return out;
}

/** The address the caller is matched to, if they are matched and not excluded. A mount names it so it syncs as the person who made it. */
export async function dwdMyAccount(ctx: GoogleCtx) {
  const person = ctx.actingFor ?? ctx.principal.id;
  const row = first(
    ctx.db.all(`SELECT email, excluded FROM google_member WHERE "userId" = ? AND mapped = ?`, person, 1),
  );
  const out: { email?: string; connectionId?: string; files?: boolean } = {};
  if (row && num(row, "excluded") !== 1) {
    out.email = str(row, "email");
    const cfg = config(ctx);
    const connectionId = strOrNull(cfg, "connectionId");
    if (connectionId && num(cfg, "configured") === 1) {
      out.connectionId = connectionId;
      out.files = dataOf(cfg).files;
    }
  }
  return out;
}
