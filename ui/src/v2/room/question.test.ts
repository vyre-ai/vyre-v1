import test from "node:test";
import assert from "node:assert/strict";
import { planMessage } from "./plan.ts";
import { plainAnswer, questionMessage, questionView } from "./question.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { CardState } from "./view.ts";

const base = { id: "m", day: "", at: "" };
const options = [{ key: "a", label: "Snow", detail: "White, a lot of air" }, { key: "b", label: "Evening" }];
const ask = (mode: "single" | "multi", allowOther = false) => questionMessage({ id: "b1", data: { mode, prompt: "Which direction?", options, allowOther } }, base, "agt_a");
const state = (picked: string[] = []): CardState => ({ me: "", people: new Map(), holds: {}, checking: {}, picked: { "q:b1": picked } });
const draw = (a: ReturnType<typeof ask>, picked: string[] = []): VNode => questionView(state(picked), a, a.q!, null);
const choices = (v: VNode) => findAll(v, (n) => n.tag === "button" && n.act === "qpick");
const send = (v: VNode) => findAll(v, (n) => n.tag === "button" && n.act === "qsend")[0]!;

test("a choice shows its description under its name, and the answer line keeps the name only", () => {
  const [snow, evening] = choices(draw(ask("single")));
  assert.deepEqual(findAll(snow!, (n) => n.tag === "span").map(textOf).slice(1), ["Snow", "White, a lot of air"]);
  assert.equal(textOf(evening!), "Evening");
  assert.equal(plainAnswer("Answered: Snow (a)", [{ blocks: [{ id: "b1", type: "question", data: { options } }] }]), "Answered: Snow");
});

test("several choices: the button asks for one first, then counts what is picked", () => {
  assert.equal(textOf(send(draw(ask("multi")))), "Pick at least one");
  assert.equal(send(draw(ask("multi"))).attrs?.["disabled"], "");
  assert.equal(textOf(send(draw(ask("multi"), ["a"]))), "Use this one");
  assert.equal(textOf(send(draw(ask("multi"), ["a", "b"]))), "Use these 2");
  assert.equal(send(draw(ask("multi"), ["a"])).attrs?.["disabled"], undefined);
});

test("several choices with an answer of your own: the button stays open for the typed words", () => {
  const b = send(draw(ask("multi", true)));
  assert.equal(textOf(b), "Answer");
  assert.equal(b.attrs?.["disabled"], undefined);
});

test("a plan that waits is answered with Go ahead or Change it", () => {
  const p = planMessage({ id: "p1", data: { planId: "pl", title: "Four steps.", steps: [{ text: "Copy" }] } }, base, "agt_a");
  assert.deepEqual(p.k === "ask" ? [p.yes, p.no] : [], ["Go ahead", "Change it"]);
});

test("a question taken back says that nobody needs to answer it any more", () => {
  const gone = questionMessage({ id: "b1", state: "done", data: { mode: "free", prompt: "Which city?", withdrawn: true } }, base, "agt_a");
  assert.equal(gone.answered, "yes");
  assert.equal(gone.yes, "Nobody needs to answer this any more.");
});

test("every question card has the cross, and a card put away says so", () => {
  const cross = (v: VNode) => findAll(v, (n) => n.act === "qaway");
  assert.equal(cross(draw(ask("single"))).length, 1);
  assert.equal(cross(draw(ask("multi"))).length, 1);
  assert.equal(cross(draw(ask("single")))[0]!.attrs?.["aria-label"], "Put away");
  const away = questionMessage({ id: "b1", state: "done", data: { mode: "free", prompt: "Which city?", withdrawn: true, putAway: true } }, base, "agt_a");
  assert.equal(away.yes, "Put away, not answered.");
});
