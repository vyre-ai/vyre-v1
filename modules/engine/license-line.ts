// A Space with no active license: what Vyre itself says in a chat when an agent may not answer there, and the answering of what waited once a code is in.
// The sentence is made only of Vyre\x27s own fixed words and the name of who can enter the code. Nothing an agent wrote goes into it.
import { failureWhy } from "../../lib/words/failure.ts";

type Call = (cap: string, input: unknown, personId?: string) => Promise<unknown>;

const LICENSE_CODES = ["engine.license", "engine.no_license"];
const ADMIN_ROLES = ["rol_owner", "rol_admin"];

/** "This Space has no Vyre license yet." and the like: the first sentence of the license\x27s own notice. */
async function stateSentence(call: Call): Promise<string> {
  const s = (await call("license.status", {})) as { notice?: string };
  const first = /^.*?\./.exec(s.notice ?? "")?.[0];
  return first ?? "This Space has no active Vyre license.";
}

/** Who can enter the code, said to the one who asked: the owner and admins hear where, everybody else hears a name. */
async function whoSentence(call: Call, asker: string | undefined): Promise<{ says: string; fix?: string; ask?: string; askName?: string }> {
  const plain = "The owner of this Space can enter the license code.";
  if (asker === undefined) return { says: plain };
  try {
    const r = (await call("members.list", { status: "active", limit: 100 }, asker)) as {
      people?: Array<{ id: string; name: string; roles: string[] }>;
    };
    const people = r.people ?? [];
    if (people.find((p) => p.id === asker)?.roles.some((x) => ADMIN_ROLES.includes(x)))
      return { says: "Enter your license code in Settings, under General.", fix: asker };
    const owner = people.find((p) => p.roles.includes("rol_owner"));
    return owner ? { says: `${owner.name} can enter the license code.`, ask: owner.id, askName: owner.name } : { says: plain };
  } catch {
    // a guest may not read who is here: they are told it without a name
    return { says: plain };
  }
}

/** The line for one turn that could not be told in the agent\x27s own name because the license rule stops the agent writing. */
export async function sayLicense(call: Call, threadId: string, at: { turnId: string; code: string; asker?: string }): Promise<void> {
  const who = await whoSentence(call, at.asker);
  const parts = [await stateSentence(call), who.says];
  // another reason the reply failed (no AI account yet, and the like) was stopped on the way too: it is said first
  if (!LICENSE_CODES.includes(at.code)) parts.unshift(failureWhy(at.code).what);
  await call("chat.rule_line", { threadId, body: parts.join(" ").slice(0, 400), turn: { turnId: at.turnId, code: at.code, ...(who.fix ? { fix: who.fix } : {}), ...(who.ask ? { ask: who.ask, askName: who.askName } : {}) } });
}

/** How far back a message that got no answer is still answered when a license comes in: a fresh company enters its code within days, and nobody wants a month of old questions answered at once. */
const WAITED_MS = 7 * 24 * 3600 * 1000;

interface TurnRow {
  turn_id: string;
  thread_id: string;
  agent_id: string;
  asker: string | null;
  state: string;
  error: string | null;
}

/** For each agent in each chat, the latest turn is run again if it failed for one of these codes and its asker may now be answered. The latest only, so one answer. A turn already tried again has a later row, so a second event finds nothing. */
async function answerAgain(call: Call, db: { all(sql: string, ...p: never[]): unknown[] }, now: number, codes: string[], may: (asker: string) => Promise<boolean>): Promise<string[]> {
  const rows = db.all(
    "SELECT turn_id, thread_id, agent_id, asker, state, error FROM engine_turns WHERE started_at > ? ORDER BY started_at, rowid",
    (now - WAITED_MS) as never,
  ) as TurnRow[];
  const latest = new Map<string, TurnRow>();
  for (const r of rows) latest.set(`${r.thread_id} ${r.agent_id}`, r);
  const again: string[] = [];
  for (const r of latest.values()) {
    if (r.state !== "failed" || !r.asker?.startsWith("usr_") || !codes.some((c) => (r.error ?? "").includes(`"${c}"`)) || !(await may(r.asker))) continue;
    // refused when the asker left the chat or AI spend is paused: the failed line in the chat still offers Try again
    const ran = await call("engine.turn.retry", { turnId: r.turn_id }, r.asker).then(() => true, () => false);
    if (ran) again.push(r.turn_id);
  }
  return again;
}

/** A license came in: what it stopped is answered now. */
export const answerWhatWaited = (call: Call, db: { all(sql: string, ...p: never[]): unknown[] }, now: number): Promise<string[]> => answerAgain(call, db, now, LICENSE_CODES, async () => true);

/** An AI account came in: what was sent before there was one is answered now, for whoever has one that works. The rest would only fail again. */
export const answerWhatLackedAI = (call: Call, db: { all(sql: string, ...p: never[]): unknown[] }, now: number): Promise<string[]> =>
  answerAgain(call, db, now, ["no_account", "engine.no_account"], async (asker) =>
    call("engine.accounts.list", {}, asker).then(
      (r) => (r as { accounts?: Array<{ status?: string }> }).accounts?.some((a) => a.status === "ok") === true,
      () => false,
    ),
  );
