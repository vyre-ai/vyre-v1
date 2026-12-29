// A teammate made by an earlier version has the words of its first job as its role. After a start the role is the plain line, also when the person who gave the job has left; a role a person wrote stays.
import test from "node:test";
import assert from "node:assert/strict";
import { hostSeams } from "../impl.ts";
import { MATE_ROLE } from "../handlers/crew.ts";
import { repairOldMateRoles } from "../old-mate-roles.ts";
import { ensure } from "../projections.ts";
import { harness } from "../fixtures/harness.ts";

const BRIEF = "SECRETJOB count the invoices\nand then " + "list every one of them ".repeat(12);
const OLD = BRIEF.replace(/\s+/g, " ").slice(0, 200).trim();

type Said = { body: string };
type Agent = { role: string; madeAt: number; first?: string };

function world() {
  const h = harness();
  ensure(h.db);
  const agents: Record<string, Agent> = {};
  const chats: Record<string, Said[]> = {};
  const gone = new Set<string>();
  const warned: string[] = [];
  const helpers: string[][] = [];
  let broken = false;
  const job = (n: number, agent: string, asker: string, said: string[], a?: Agent): void => {
    h.db.run(
      "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES (?, ?, 'thr_lead', '', ?, ?, 't', 'b', 'main', '/r', 'done', ?)",
      `crw_${n}`,
      `thr_${n}`,
      agent,
      asker,
      n * 1_000_000,
    );
    agents[agent] ??= a ?? { role: OLD, madeAt: n * 1_000_000 };
    agents[agent]!.first ??= agents[agent]!.role;
    chats[`thr_${n}`] = said.map((body) => ({ body }));
  };
  hostSeams.setEngineHost({
    call: async (cap: string, input: Record<string, unknown>, as?: string) => {
      if (cap === "agents.role_line.replace") {
        assert.equal(as, undefined, "the server itself writes it");
        if (input["helpers"] !== undefined) return helpers.push(input["helpers"] as string[]);
        const a = agents[String(input["agentId"])]!;
        if (input["next"] !== undefined && a.role === input["was"]) a.role = String(input["next"]);
        return { role: a.role, madeAt: a.madeAt, first: a.first };
      }
      assert.equal(cap, "chat.messages.list");
      if (broken) throw new Error("the disk is busy");
      if (gone.has(as!)) throw Object.assign(new Error("signed out"), { code: "auth.unauthenticated" });
      // like the real list: from the start when asked forward, else the newest
      const all = chats[String(input["threadId"])]!;
      const limit = Number(input["limit"]);
      return { messages: input["after"] === 0 ? all.slice(0, limit) : all.slice(-limit).reverse() };
    },
    log: (msg: string) => void warned.push(msg),
  } as never);
  return { h, helpers, agents, job, gone, warned, break: (b: boolean) => void (broken = b) };
}

const run = async (fn: (w: ReturnType<typeof world>) => Promise<void>): Promise<void> => {
  try {
    await fn(world());
  } finally {
    hostSeams.setEngineHost(null);
  }
};

test("an old teammate loses the job words as its role, once, and a role a person wrote stays", () =>
  run(async (w) => {
    w.job(1, "agt_old", "usr_dana", [BRIEF, "done"]);
    w.job(2, "agt_old", "usr_dana", ["another job"]);
    w.job(3, "agt_written", "usr_dana", ["count the chairs"], { role: "Keeps the books.", madeAt: 3_000_000 });
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), ["agt_old"]);
    assert.equal(w.agents["agt_old"]!.role, MATE_ROLE);
    assert.equal(w.agents["agt_written"]!.role, "Keeps the books.");
    assert.deepEqual(w.helpers, [["agt_old", "agt_written"]], "the helpers are named, so they are not put on Team");
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), []);
  }));

test("the job is found at the start of a chat that grew long", () =>
  run(async (w) => {
    w.job(1, "agt_old", "usr_dana", [BRIEF, ...Array.from({ length: 30 }, (_, i) => `step ${i}`)]);
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), ["agt_old"]);
  }));

test("a teammate made for a job of somebody who left is repaired, an older agent given such a job keeps its role", () =>
  run(async (w) => {
    w.job(1, "agt_left", "usr_alice", [BRIEF]);
    w.job(2, "agt_team", "usr_alice", [BRIEF], { role: "Keeps the books.", madeAt: 5 });
    w.job(3, "agt_bobs", "usr_bob", [BRIEF]);
    w.gone.add("usr_alice");
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), ["agt_left", "agt_bobs"]);
    assert.equal(w.agents["agt_team"]!.role, "Keeps the books.");
  }));

test("a role typed on a teammate stays after the person who gave its first job has left, also at the next start", () =>
  run(async (w) => {
    w.job(1, "agt_typed", "usr_alice", [BRIEF], { role: "Keeps the books.", madeAt: 1_000_000, first: OLD });
    w.job(2, "agt_new", "usr_alice", [BRIEF], { role: "Answers the phone.", madeAt: 2_000_000, first: MATE_ROLE });
    w.gone.add("usr_alice");
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), []);
    assert.equal(w.agents["agt_typed"]!.role, "Keeps the books.");
    assert.equal(w.agents["agt_new"]!.role, "Answers the phone.");
  }));

test("a round that could not read a chat changes nothing, says so, and is tried again", () =>
  run(async (w) => {
    w.job(1, "agt_old", "usr_dana", [BRIEF]);
    w.break(true);
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), []);
    assert.equal(w.agents["agt_old"]!.role, OLD);
    assert.equal(w.warned.length, 1);
    w.break(false);
    assert.deepEqual(await repairOldMateRoles(w.h.ctx), ["agt_old"]);
  }));
