// @nocache  (it reads the whole tree of the 2.0 screens)
// A press that reaches nothing may not claim anything, so no new one comes in. The ones known today are listed in said-acts-baseline.json, and that list only gets shorter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BASELINE, deadActs, namesIn, unmapped } from "./said-acts.ts";

test("it reads names sent straight, through a local helper and built from a start", () => {
  const src = [
    "const doAct = (name: string, input: unknown): void => { void ctx.data.act(name, input); };",
    "const fire = (name: string): void => {\n  void ctx.data.act(name, {});\n};",
    "doAct(\"file.say\", {}); fire(\"mail.heart\"); doAct(\"start.\" + step, {}); void ctx.data.act(`data.${type}`, {}); act({ type: \"say\" }); react(\"no\");",
  ];
  assert.deepEqual(namesIn(src), ["data.*", "file.say", "mail.heart", "start.*"]);
});

test("a name no surface maps is dead, and a built name needs one mapped name with that start", () => {
  assert.deepEqual(unmapped(["file.say", "file.move", "data.*"], ["file.move", "data.add"]), ["file.say"]);
  assert.deepEqual(unmapped(["data.*"], ["file.move"]), ["data.*"]);
});

test("no 2.0 screen sends a press to nothing, apart from the ones already listed", async () => {
  const now = await deadActs();
  const known = JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, string[]>;
  const only = (a: Record<string, string[]>, b: Record<string, string[]>): string[] => Object.entries(a).flatMap(([s, names]) => names.filter((n) => !b[s]?.includes(n)).map((n) => `${s}: ${n}`));
  assert.deepEqual(only(now, known), [], "a new press that reaches nothing: map it to a capability, or take the control off the screen");
  assert.deepEqual(only(known, now), [], "these now reach something: take them out of scripts/said-acts-baseline.json (node scripts/said-acts.ts --write)");
});
