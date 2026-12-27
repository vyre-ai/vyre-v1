// Who in a chat may open a goal, an automation, a run, an event or a post: asked of the action that opens it, as each person there. And no kind of thing is forgotten.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OPENED_BY, contentIn, namedIn, namedThere } from "../src/seams/shared-open.ts";
import type { NamedDeps } from "../src/seams/shared-open.ts";

const asked: string[] = [];
const deps = (may: Record<string, string[]>, more: Partial<NamedDeps> = {}): NamedDeps => ({
  callAs: async (person, cap, input) => {
    asked.push(`${person} ${cap}`);
    const [id] = Object.values(input as object) as [string];
    if (!may[id]?.includes(person)) throw new Error("not found");
    return { thing: { id, threadId: id === "gol_here" ? "thr_1" : "thr_other", subject: { type: "automation", id: id === "run_ours" ? "aut_ours" : "x" } } };
  },
  readers: async () => ["usr_dana", "usr_gus", "usr_kim"],
  closed: async () => [],
  madeIn: (id) => (id === "aut_ours" ? "thr_1" : undefined),
  ...more,
});
const at = (d: NamedDeps, id: string) => namedThere(d, "usr_dana", "thr_1", id);
const all = ["usr_dana", "usr_gus", "usr_kim"];

test("open only when every person in the chat may open it, and the first no ends it", async () => {
  assert.equal(await at(deps({ gol_a: all }), "gol_a"), "open");
  asked.length = 0;
  assert.equal(await at(deps({ gol_a: ["usr_dana", "usr_kim"] }), "gol_a"), "closed");
  assert.deepEqual(asked, ["usr_dana goals.get", "usr_gus goals.board.list"]);
});
test("closed to the person who asked, and not there, are both gone", async () => {
  assert.equal(await at(deps({ gol_a: ["usr_gus"] }), "gol_a"), "gone");
  assert.equal(await at(deps({}), "gol_a"), "gone");
});
test("what this chat made or works on stays open to it, and what another chat made does not", async () => {
  const mine = { gol_here: ["usr_dana"], aut_ours: ["usr_dana"], run_ours: ["usr_dana"], aut_b: ["usr_dana"] };
  for (const id of ["gol_here", "aut_ours", "run_ours"]) assert.equal(await at(deps(mine), id), "open", id);
  assert.equal(await at(deps(mine), "aut_b"), "closed");
});
test("closed by access, or nobody knows who reads the chat: closed, and no other person is asked", async () => {
  for (const more of [{ closed: async () => [1] }, { readers: async () => null }]) {
    asked.length = 0;
    assert.equal(await at(deps({ run_a: all }, more), "run_a"), "closed");
    assert.deepEqual(asked, ["usr_dana runs.get"]);
  }
});
test("ids are found alone and in lists, and words that only look like one are not", () => {
  assert.deepEqual(namedIn({ goalId: "gol_a1", runIds: ["run_b", "run_b"], q: "about gol_a1", n: 3, fileId: "fil_a" }), ["gol_a1", "run_b"]);
});
test("a thing the question is about is found too, and one named in the steps of an automation is not", () => {
  assert.deepEqual(namedIn({ subject: { type: "goal", id: "gol_a1" }, things: [{ id: "run_b" }], definition: { nodes: [{ input: { automationId: "aut_c" } }] } }), ["gol_a1", "run_b"]);
});
test("a chat, a project or a task is found wherever a read names it, by what access says it is, else by its id", () => {
  const typeOf = (id: string): string | undefined => (id === "rec_p" ? "project" : id === "rec_s" ? "site" : undefined);
  assert.deepEqual(contentIn({ threadIds: ["thr_a"], subject: { type: "task", id: "tsk_b" }, recordId: "rec_p", other: "rec_s", q: "in thr_a", agentId: "agt_x" }, typeOf), [
    { type: "thread", id: "thr_a" },
    { type: "task", id: "tsk_b" },
    { type: "project", id: "rec_p" },
  ]);
});

type Schema = { $ref?: string; pattern?: string; properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[] };
interface Read { name: string; effects: string; input?: Schema; resource?: { type?: string; id?: string } }
const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as { capabilities: Read[] | Record<string, Read>; $defs: Record<string, Schema> };

// Kinds a read names that are not asked about here. The door knows the first by their owner. The second have a rule of their own. The third hold words too and still sound different when closed than when not there: only the answer is held to them. The fourth are settings, machinery or outside services.
const BY_THE_DOOR = "thr rec prj tsk fil fld mbx cld msg ver";
const OWN_RULE = "nte fct agt usr grp chn";
const NOT_YET = "cal cfl chg eml env ffl frm hld hud isc jrn not rcd rpt skl sko top trn";
const MACHINERY = "agr aud bkp cir cmt con dev dom dpl imp inc ins job kit mkt mnt num plg prv rol rpl rvw sch scn sit src stp tpl trm vfd vit viw vrq wch whk";

test("every kind of thing a read can name has been thought about", () => {
  const known = new Set([...Object.keys(OPENED_BY), ...`${BY_THE_DOOR} ${OWN_RULE} ${NOT_YET} ${MACHINERY}`.split(" ")]);
  const missing = new Set<string>();
  const kinds = (s: Schema | undefined): string[] => {
    const d = s?.$ref ? registry.$defs[s.$ref.split("/").at(-1)!] : s;
    if (!d) return [];
    return [...[...(d.pattern ?? "").matchAll(/(?<=[(^|])([a-z]{3})(?=[_|)])/g)].map((m) => m[1]!), ...[d.items, ...(d.anyOf ?? []), ...(d.oneOf ?? [])].flatMap((x) => (x ? kinds(x) : []))];
  };
  for (const c of Object.values(registry.capabilities)) {
    if (c.effects !== "read") continue;
    for (const [field, s] of Object.entries(c.input?.properties ?? {})) for (const k of kinds(s)) if (!known.has(k)) missing.add(`${k} (${c.name} ${field})`);
  }
  assert.deepEqual([...missing], [], "a new kind: put it in OPENED_BY (host/src/seams/shared-open.ts) when people write words in it and not everybody may open it, else name it here");
});
