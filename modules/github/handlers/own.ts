// The GitHub sign-in a person's own computer already has (host/src/seams/own-git.ts reads it). The person looks at the account, says yes once, and git in their chats uses it. A GitHub connected in Vyre goes first.
// Only the name of the account is kept here. Whether this is the person's computer, and theirs alone, is asked again at every use.
import { fail } from "../../../host/src/routes/errors.ts";
import { ensureMe, first, refuse } from "../projections.ts";
import type { GithubCtx, OwnHost, OwnWhy } from "../projections.ts";

const WHY: Record<OwnWhy, string> = {
  other: "This Vyre can not use the GitHub sign-in of a computer: it works only where Vyre runs on your own computer and you are the only person in it.",
  none: "Git on this computer has no GitHub sign-in.",
  unread: "GitHub did not say whose sign-in this computer has. Try again in a moment.",
  changed: "This computer is signed in to another GitHub account now. Look at it and choose again in Settings, GitHub.",
};
/** What git itself does. A pull request or a comment needs GitHub connected. */
const GIT_USES = new Set(["read", "push_branch", "push_default"]);

/** The account the person said yes to, while this is still their computer and theirs alone. */
export function ownLogin(ctx: GithubCtx, own: OwnHost | undefined, person: string): string | null {
  if (!own?.here(person)) return null;
  ensureMe(ctx);
  const row = first(ctx.db.all(`SELECT "login" FROM github_own WHERE "person" = ?`, person));
  return row ? String(row.login) : null;
}

export async function ownGet(
  ctx: GithubCtx,
  own: OwnHost | undefined,
  person: string,
  input: { look?: boolean },
): Promise<{ available: boolean; on: boolean; login?: string; found?: string; why?: OwnWhy }> {
  if (!own?.here(person)) return { available: false, on: false };
  const login = ownLogin(ctx, own, person);
  const now = { available: true, on: login !== null, ...(login ? { login } : {}) };
  if (input.look !== true) return now; // the sign-in is looked at only when the person asks for it
  const seen = await own.look(person);
  return "why" in seen ? { ...now, why: seen.why } : { ...now, found: seen.login };
}

export async function ownSet(
  ctx: GithubCtx,
  own: OwnHost | undefined,
  person: string,
  input: { login?: string },
): Promise<{ on: boolean; login?: string }> {
  ensureMe(ctx);
  if (input.login === undefined) {
    ctx.db.run(`DELETE FROM github_own WHERE "person" = ?`, person);
    return { on: false };
  }
  if (!own) return refuse(ctx, WHY.other);
  const seen = await own.look(person);
  if ("why" in seen) return refuse(ctx, WHY[seen.why]);
  // the yes is for the account the person saw
  if (seen.login.toLowerCase() !== input.login.toLowerCase()) return refuse(ctx, WHY.changed);
  ctx.db.run(`DELETE FROM github_own WHERE "person" = ?`, person);
  ctx.db.run(`INSERT INTO github_own ("person", "login", "at") VALUES (?, ?, ?)`, person, seen.login, ctx.now());
  return { on: true, login: seen.login };
}

/** May this use go through the computer's sign-in? It reaches everything the account reaches, so only the git door gets it: that lets one request to one repository through. */
export function ownMay(ctx: GithubCtx, action: string, consumer: string): void {
  if (!consumer.startsWith("git.") || !GIT_USES.has(action))
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "Your computer's GitHub sign-in is for git only. Connect GitHub in Settings, GitHub, for this.",
    });
}

export async function ownToken(
  ctx: GithubCtx,
  own: OwnHost,
  person: string,
  login: string,
): Promise<{ handle: string; expiresAt: number }> {
  const got = await own.take(person, login);
  return "why" in got ? refuse(ctx, WHY[got.why]) : got;
}
