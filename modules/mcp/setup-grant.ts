// The setup grant of an outside agent (owner ruling 3 Nov: "Act for me, including setup"), with the limits the door review asked for (N-B, 18 Dec).
// The grant is the agent's person saying yes ahead of time. It has a giver, it ends 24 hours after it was given or last renewed, it applies only while its giver still holds the rights they gave, and every
// authority act that ran under it is written down with the giver named, so the giver reads it when they catch up. A grant that has ended is the same as no grant: the agent is held like any other.
import { setupCovers } from "../../agent/src/mcp/outside.ts";
import type { McpCaller } from "../../agent/src/mcp/types.ts";
import { ensure, loadGenerated, mintId } from "./projections.ts";
import type { Db } from "./projections.ts";
import { doneWords } from "./words.ts";

type Row = Record<string, unknown>;

/** How long a grant lasts when it is given, and how long a renewal adds from the moment of the press. */
export const SETUP_TTL_MS = 24 * 60 * 60 * 1000;
/** A call that began under the grant and finished after its end still counts as a setup act, if it finishes within this long of the end (the door tells onCall nothing of when a call began). */
export const CALL_GRACE_MS = 10 * 60 * 1000;

export interface SetupTerms {
  /** The person the agent acts for. */
  person: string;
  /** Who gave it. A grant whose giver is not the person it acts for does not apply. */
  giver: string;
  givenAt: number;
  expiresAt: number;
  renewedAt?: number;
  /** On now: given, not ended, and its giver is the person. */
  live: boolean;
  /** Was on, and has ended or has no terms. The person sees "ended" and gives it again. */
  lapsed: boolean;
}

/** The grant of this agent for this person as it stands at `at`, or null when none was given or it was taken back. */
export function setupTerms(db: Db, agentId: string, person: string, at: number): SetupTerms | null {
  ensure(db);
  const g = (
    db.all("SELECT setup FROM mcp_setup_grants WHERE agent_id = ? AND person = ?", agentId, person) as Row[]
  )[0];
  if (Number(g?.["setup"] ?? 0) !== 1) return null;
  const t = (
    db.all(
      "SELECT giver, given_at, expires_at, renewed_at FROM mcp_setup_terms WHERE agent_id = ?",
      agentId,
    ) as Row[]
  )[0];
  // no terms is no grant (closed): a grant from before terms existed lapses until its person gives it again
  if (!t) return { person, giver: "", givenAt: 0, expiresAt: 0, live: false, lapsed: true };
  const giver = String(t["giver"]);
  const expiresAt = Number(t["expires_at"]);
  const live = giver === person && expiresAt > at;
  return {
    person,
    giver,
    givenAt: Number(t["given_at"]),
    expiresAt,
    ...(t["renewed_at"] === null || t["renewed_at"] === undefined ? {} : { renewedAt: Number(t["renewed_at"]) }),
    live,
    lapsed: !live,
  };
}

/** Does this outside agent act for this person including setup right now? Read on every call, so taking it back or letting it end counts at the next one. */
export const hasSetup = (db: Db, agentId: string, person: string, at: number): boolean =>
  setupTerms(db, agentId, person, at)?.live === true;

/** Is a grant row on, ended or not? A fresh Allow that leaves it off turns an ended one off too. */
export function setupRowOn(db: Db, agentId: string, person: string, at: number): boolean {
  return setupTerms(db, agentId, person, at) !== null;
}

/**
 * Give, renew or take back the grant. Giving or renewing sets the end to `at` plus 24 hours and names `by` as the giver; a renewal keeps the first date it was given. The caller has already checked that `by`
 * is the person the agent acts for and holds the rights (handlers/oauth.ts).
 */
export function putSetup(db: Db, agentId: string, person: string, setup: boolean, by: string, at: number): number | null {
  ensure(db);
  const before = setupTerms(db, agentId, person, at);
  db.run("DELETE FROM mcp_setup_grants WHERE agent_id = ?", agentId);
  db.run("DELETE FROM mcp_setup_terms WHERE agent_id = ?", agentId);
  db.run(
    "INSERT INTO mcp_setup_grants (agent_id, person, setup, set_by, set_at) VALUES (?, ?, ?, ?, ?)",
    agentId,
    person,
    setup ? 1 : 0,
    by,
    at,
  );
  if (!setup) return null;
  const renewing = before?.live === true && before.giver === by;
  const expiresAt = at + SETUP_TTL_MS;
  db.run(
    "INSERT INTO mcp_setup_terms (agent_id, giver, given_at, expires_at, renewed_at) VALUES (?, ?, ?, ?, ?)",
    agentId,
    by,
    renewing ? before.givenAt : at,
    expiresAt,
    renewing ? at : null,
  );
  return expiresAt;
}

/** The grant as the door reads it: live, and its giver still holds the rights when the Space can say so (`manages`), so a giver who was moved down gives the agent nothing more. */
export function setupGrantFor(
  o: { db: Db; now: () => number; manages?: ((person: string) => boolean) | undefined },
  caller: McpCaller,
): boolean {
  if (caller.kind !== "outside" || caller.actingFor === undefined) return false;
  const t = setupTerms(o.db, caller.principal.id, caller.actingFor, o.now());
  if (t?.live !== true) return false;
  return o.manages === undefined || o.manages(t.giver);
}

/**
 * A tool call finished. When it changed something and ran under the grant, whatever its gate act, write it down with the giver named and tell the Space (mcp.setup.note files the event the giver's
 * catch-up reads). A call is under the grant when the tool is in the setup scope and the grant stands now, or ended no more than CALL_GRACE_MS ago (a call that began before the end). Reads and refusals
 * changed nothing and are left out. The audit log already has the call itself, with the agent and the person; this is the line for the giver.
 */
export function noteSetupUse(
  o: {
    db: Db;
    now: () => number;
    manages?: ((person: string) => boolean) | undefined;
    system?: ((cap: string, input: unknown) => Promise<unknown>) | undefined;
  },
  caller: McpCaller,
  tool: string,
  outcome: "ok" | "error" | "held",
  cap: string | undefined,
): boolean {
  try {
    return noteSetupUseNow(o, caller, tool, outcome, cap);
  } catch {
    // the giver's list misses one row; the audit log has the call, and the call's own answer must not turn into an error
    return false;
  }
}

function noteSetupUseNow(
  o: Parameters<typeof noteSetupUse>[0],
  caller: McpCaller,
  tool: string,
  outcome: "ok" | "error" | "held",
  cap: string | undefined,
): boolean {
  if (outcome !== "ok" || cap === undefined || caller.kind !== "outside" || caller.actingFor === undefined) return false;
  const def = loadGenerated().catalog.byName(tool);
  if (def === undefined || def.cap !== cap || def.effects === "read" || !setupCovers(def)) return false;
  const at = o.now();
  const t = setupTerms(o.db, caller.principal.id, caller.actingFor, at);
  const ranUnder =
    setupGrantFor(o, caller) ||
    (t !== null && t.giver === caller.actingFor && t.expiresAt <= at && at - t.expiresAt <= CALL_GRACE_MS);
  if (!ranUnder || t === null) return false;
  const giver = t.giver;
  o.db.run(
    "INSERT INTO mcp_setup_log (id, agent_id, giver, cap, at) VALUES (?, ?, ?, ?, ?)",
    mintId("mca", at),
    caller.principal.id,
    giver,
    cap,
    at,
  );
  // a note that did not reach the host is only a missing line in the catch-up
  void o.system?.("mcp.setup.note", { agentId: caller.principal.id, giver, cap, did: doneWords(cap, "ok"), at }).then(
    () => true,
    () => false,
  );
  return true;
}
