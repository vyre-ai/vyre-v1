// An archived project can only be read. The door looks at every id a call names (host/src/daemon/archived-guard.ts), so it must know every kind of thing that can be in a project.
// This goes through every action that changes something. A kind of id nobody decided about is red here: put it in project-above.ts when such a thing can be in a project, or below with the reason it can not.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ON_THE_RECORD_ITSELF, STILL_WORKS, TAKES_FROM } from "../host/src/daemon/archived-guard.ts";
import { KIND_OF, refOf } from "../host/src/daemon/project-above.ts";

type Schema = Record<string, unknown>;
const reg = JSON.parse(readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")) as {
  $defs: Record<string, Schema>;
  capabilities: Array<{ name: string; effects: string; input: Schema }>;
};

/** Ids that are not in a project, by why. */
const NOT_IN_A_PROJECT: Record<string, string> = {
  "people, roles, access and signing in":
    "act adr agr arq chl dev enr exc gnt grp inv jrq lft not pac rol rvw scn ses sup usr",
  "the company's own things: keys, connections, mail, phones, calendars, forms, skills, apps, sources, settings":
    "api bkg bsi cdr cev cld cnv con dgs dlv dom env frm gap gua ins isc jrn kit lnk mat mbx mcs mkt ntf num obx plg prv reg rpt rte snp sko sms spc src srv sub syt top tpl vex vfd vit viw vrq wdr whk imp cal",
  "words, not an id": "host idem match per step vault",
  "an agent, routine, automation, watch or timer: what those do in an archived project is its own step":
    "agt aut rtn sch wat wch sug",
  "always named together with its chat, task, file, record or site": "blk crw hld jrx stp ver",
  "a person's own notes, what an agent remembers, and what a computer recorded": "cmt fct nte prm rcd",
  "bytes with no place yet, what happened, and reports about them": "blb evt fnd inc",
};

const named = new Map<string, Set<string>>();
const look = (s: unknown, cap: string, seen: ReadonlySet<string>): void => {
  if (s === null || typeof s !== "object") return;
  if (Array.isArray(s)) return s.forEach((x) => look(x, cap, seen));
  const o = s as Schema;
  if (typeof o["$ref"] === "string") {
    const key = o["$ref"].split("/").pop()!;
    if (!seen.has(key)) look(reg.$defs[key], cap, new Set([...seen, key]));
  }
  for (const words of [o["pattern"], o["const"], o["default"], ...((o["examples"] as unknown[]) ?? [])])
    if (typeof words === "string")
      for (const m of words.matchAll(/(?:^|[\^(|/:])([a-z]{2,5})_(?=[[a-z0-9(.\\])/g))
        named.set(m[1]!, (named.get(m[1]!) ?? new Set()).add(cap));
  for (const [key, v] of Object.entries(o))
    if (key === "properties" || key === "patternProperties")
      for (const p of Object.values(v as Schema)) look(p, cap, seen);
    else if (key !== "examples") look(v, cap, seen);
};
for (const c of reg.capabilities) if (c.effects !== "read") look(c.input, c.name, new Set());

test("every kind of id a changing action takes is known to the check, or has a reason", () => {
  assert.ok(named.size > 80, "the actions were read");
  const decided = new Set(Object.values(NOT_IN_A_PROJECT).flatMap((x) => x.split(" ")));
  const open = [...named].filter(([prefix]) => !Object.hasOwn(KIND_OF, prefix) && !decided.has(prefix));
  assert.deepEqual(open.map(([prefix, caps]) => `${prefix}_ in ${[...caps].slice(0, 5).join(", ")}`).sort(), []);
  assert.deepEqual(
    [...decided].filter((p) => !named.has(p) || Object.hasOwn(KIND_OF, p)),
    [],
    "a reason for an id that no action takes, or that the check knows",
  );
});

test("every action the check makes an exception for exists", () => {
  const all = new Set(reg.capabilities.map((c) => c.name));
  assert.deepEqual(
    [...STILL_WORKS, ...ON_THE_RECORD_ITSELF, ...Object.keys(TAKES_FROM)].filter((c) => !all.has(c)),
    [],
  );
});

test("only a whole id names something: words that hold one do not", () => {
  assert.deepEqual(refOf("tsk_a1b2c3"), { kind: "task", id: "tsk_a1b2c3" });
  for (const x of ["see tsk_a1b2c3", "tsk_", "constructor_a1", "usr_mia", 7, null, undefined])
    assert.equal(refOf(x), null);
});
