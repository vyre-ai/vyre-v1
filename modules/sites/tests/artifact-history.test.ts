// Every version of a published page says who changed it, which model wrote it, when, and what changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { configureRoutes } from "../handlers/route.ts";
import { HISTORY_MAX } from "../handlers/artifact-history.ts";
import { handlers } from "../impl.ts";
import { harness as base } from "../fixtures/world.ts";

interface Open { title: string; updatedAt: number; versions: { n: number; by: string; byName?: string; model?: string; at: number; note?: string }[] }
const h = handlers as unknown as Record<string, (ctx: unknown, input: unknown) => Promise<Open & { artifactId: string }>>;
const host = {
  origin: () => ({ origin: "https://harbor.vyre.run", relay: true }),
  probe: async () => ({ answering: true }),
  artifactHost: async () => "harbor-a.vyre.run",
  artifacts: { folder: async () => "fld_art", put: async () => undefined },
};

function world() {
  const w = base();
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_sites_core.sql", "0002_promote_tables.sql", "0003_routes.sql"])
    db.exec(fs.readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const dbx = {
    all: (sql: string, ...a: unknown[]) => db.prepare(sql).all(...(a as never[])),
    run: (sql: string, ...a: unknown[]) => ({ changes: Number(db.prepare(sql).run(...(a as never[])).changes) }),
  };
  const running: Record<string, string> = { agt_a: "claude-sonnet-5-6", agt_b: "gpt-6-codex" };
  let clock = 1_800_000_000_000;
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "chat.post") return { message: { messageId: "msg_1" } };
    if (cap === "engine.live_turns")
      return { turns: Object.entries(running).map(([agentId, model]) => ({ turnId: "trn_1", agentId, text: "", model })) };
    if (cap === "agents.get") return { agent: { name: (input as { agentId: string }).agentId === "agt_a" ? "Mira" : "Otto" } };
    if (cap === "members.list") return { people: [{ id: "usr_noah", name: "Noah Reyes" }] };
    return w.ctx.call(cap as never, input as never);
  };
  const person = { ...w.ctx, principal: { kind: "person", id: "usr_noah" }, db: dbx, call, now: () => (clock += 1000) };
  const agent = (id: string) => ({ ...person, principal: { kind: "agent", id }, actingFor: "usr_noah", thread: "thr_1" });
  return { person, agent, running };
}

test("two agents on two models change one page: each version says who, which model, when and what", async () => {
  const { person, agent } = world();
  configureRoutes(host as never);
  try {
    const made = await h["sites.artifact_publish"]!(agent("agt_a"), { title: "Numbers", html: "<p>1</p>", note: "First draft" });
    await h["sites.artifact_publish"]!(agent("agt_b"), { artifactId: made.artifactId, title: "Numbers", html: "<p>2</p>", note: "Added  the\ntotal row " });
    const open = await h["sites.artifact_open"]!(person, { artifactId: made.artifactId });
    assert.equal(open.title, "Numbers");
    assert.ok(open.updatedAt > 0);
    const second = open.versions[0]!;
    const first = open.versions[1]!;
    assert.deepEqual([second.n, second.by, second.byName, second.note], [2, "agt_b", "Otto", "Added the total row"]);
    assert.deepEqual([first.n, first.by, first.byName, first.model, first.note], [1, "agt_a", "Mira", "Sonnet 5.6", "First draft"]);
    assert.ok(second.model && second.model !== first.model);
    assert.ok(second.at > first.at);
  } finally {
    configureRoutes(null);
  }
});

test("a person's own publish names them and no model; a model that cannot be read never stops a publish", async () => {
  const { person, agent, running } = world();
  configureRoutes(host as never);
  try {
    const made = await h["sites.artifact_publish"]!(person, { title: "Mine", html: "<p>1</p>" });
    delete running["agt_a"];
    const broken = { ...agent("agt_a"), call: async (cap: string, input: unknown) => { if (cap === "engine.live_turns") throw new Error("no engine"); return (person.call as (c: string, i: unknown) => Promise<unknown>)(cap, input); } };
    await h["sites.artifact_publish"]!(broken, { artifactId: made.artifactId, title: "Mine", html: "<p>2</p>" });
    const { versions } = await h["sites.artifact_open"]!(person, { artifactId: made.artifactId });
    assert.equal(versions[1]!.byName, "Noah Reyes");
    assert.equal(versions[1]!.model, undefined);
    assert.equal(versions[0]!.by, "agt_a");
    assert.equal(versions[0]!.model, undefined);
  } finally {
    configureRoutes(null);
  }
});

test("the list of versions stays short and keeps its numbers", async () => {
  const { person, agent } = world();
  configureRoutes(host as never);
  try {
    let id = "";
    for (let i = 0; i < HISTORY_MAX + 3; i++)
      id = (await h["sites.artifact_publish"]!(agent("agt_a"), { title: "Long", html: `<p>${i}</p>` })).artifactId;
    const { versions } = await h["sites.artifact_open"]!(person, { artifactId: id });
    assert.equal(versions.length, HISTORY_MAX);
    assert.equal(versions[0]!.n, HISTORY_MAX + 3);
    assert.equal(versions.at(-1)!.n, 4);
  } finally {
    configureRoutes(null);
  }
});
