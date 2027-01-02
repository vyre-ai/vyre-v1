// An engine's own command line (Claude Code's Bash) runs commands without terminal.run. Before each one the engine asks here (agent/src/mcp/server.ts, vyre/hook): the same list, the same rules and the same Gate as terminal.run decide.
// A held command does not run. The person's yes is kept for that command, in that folder and chat, and is used up when the agent runs it again (key-allow.ts).
import { keepYes, takeYes } from "./key-allow.ts";
import type { KeyCommand } from "./key-allow.ts";
import { actorOf, ensure, judge, raise, rulesOf } from "./projections.ts";
import type { TermCtx } from "./projections.ts";
import { MAX_COMMAND_CHARS, isDangerous, outwardOf } from "./risk.ts";

interface Named {
  command: string;
  folder?: string | undefined;
  /** the agent's own line about it: shown on the card as its claim, no part of the yes (yesFor) */
  why?: string | undefined;
}
/** `cli`: a yes for the engine's own command line never counts for a command that carries a saved key, nor the other way round. */
const yesFor = (a: Named): KeyCommand => ({ command: a.command, folder: a.folder, on: "cli" });

/** May this command run now? It ends in ok, in a refusal, or held for a person (permission.needs_approval). */
export async function commandCheck(ctx: TermCtx, a: Named): Promise<{ ok: true }> {
  ensure(ctx.db);
  if (ctx.principal.kind !== "agent") raise(ctx, "permission.role_lacks_permission", "Only an agent's own command line asks this.");
  if (a.command.trim() === "") raise(ctx, "validation.bad_input", "There is no command.");
  const owner = actorOf(ctx);
  if (judge(rulesOf(ctx.db, owner), a.command).verdict === "deny")
    raise(ctx, "permission.role_lacks_permission", "A terminal rule of the person you work for never allows this command. Say so, and do not try it another way.", { reason: "denied_by_rule" });
  const long = a.command.length > MAX_COMMAND_CHARS;
  if (!long && !isDangerous(a.command) && outwardOf(a.command) === null) return { ok: true };
  if (takeYes(ctx.db, owner, ctx.principal.id, ctx.thread ?? "", yesFor(a), ctx.now())) return { ok: true };
  if (!ctx.call) raise(ctx, "permission.role_lacks_permission", "Nobody can be asked about this command here, so it did not run.");
  // the Gate judges this one as it judges terminal.run: it holds it for the person, or one of their rules lets it through
  await ctx.call("terminal.command.allow", { command: a.command, ...(a.folder === undefined ? {} : { folder: a.folder }), ...(a.why === undefined ? {} : { why: a.why }) });
  return { ok: true };
}

/** What the Gate holds. After a person's yes it keeps that yes; let through by a rule it keeps nothing, since the check that asked goes on at once. */
export function commandAllow(ctx: TermCtx, a: Named): { next: string } {
  ensure(ctx.db);
  if (ctx.principal.kind !== "agent") raise(ctx, "permission.role_lacks_permission", "Only an agent's own command line asks this.");
  if (ctx.approvedBy === undefined) return { next: "Go on." };
  keepYes(ctx.db, actorOf(ctx), ctx.principal.id, ctx.thread ?? "", yesFor(a), ctx.now());
  return { next: "Yes. Run the same command again now." };
}
