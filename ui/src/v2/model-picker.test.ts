// The list of models a person picks from: what is on top, what waits behind "All models", and what typing finds.
import test from "node:test";
import assert from "node:assert/strict";
import { arrangeModels, companyOf, pickerView } from "./model-picker.ts";
import type { Picker, PickerModel } from "./model-picker.ts";
import { keepModelsIn, recentModels, usedModel } from "./recent-models.ts";
import { findAll, hasCls, textOf } from "./room/vnode.ts";

const few: PickerModel[] = [
  { id: "opus", name: "Opus", provider: "anthropic" },
  { id: "sonnet", name: "Sonnet", provider: "anthropic", isDefault: true },
  { id: "haiku", name: "Haiku", provider: "anthropic" },
];
const many: PickerModel[] = [
  ...Array.from({ length: 30 }, (_, i) => ({ id: `acme/a-${i + 1}`, name: `Acme ${i + 1}`, provider: "openrouter" })),
  ...Array.from({ length: 19 }, (_, i) => ({ id: `openai/gpt-${i + 1}`, name: `GPT ${i + 1}`, provider: "openrouter" })),
  { id: "anthropic/main", name: "Main", provider: "openrouter", isDefault: true },
];
const look = (o: Partial<Picker>): Picker => ({ models: many, current: "openai/gpt-3", recent: [], find: "", all: false, ...o });
const names = (rows: { name: string }[]): string[] => rows.map((r) => r.name);

test("ten or fewer are all shown, the one in use first, then lately used, then the default, with no search", () => {
  const a = arrangeModels({ models: few, current: "haiku", recent: ["opus", "gone"], find: "", all: false });
  assert.equal(a.search, false);
  assert.equal(a.more, false);
  assert.deepEqual(names(a.top), ["Haiku", "Opus", "Sonnet"]);
  assert.deepEqual(a.top.map((r) => r.on), [true, false, false]);
  assert.deepEqual(a.groups, []);
});

test("ten stay plain and eleven get the search", () => {
  assert.equal(arrangeModels(look({ models: many.slice(0, 10) })).search, false);
  assert.equal(arrangeModels(look({ models: many.slice(0, 11) })).search, true);
});

test("with many, at most eight are on top: in use, lately used, the default", () => {
  const a = arrangeModels(look({ recent: ["acme/a-9", "openai/gpt-3"] }));
  assert.equal(a.top.length, 8);
  assert.deepEqual(names(a.top).slice(0, 3), ["GPT 3", "Acme 9", "Main"]);
  assert.equal(a.more, true);
  assert.deepEqual(a.groups, []);
});

test("All models holds everything else, by company, highest version first", () => {
  const a = arrangeModels(look({ all: true }));
  assert.equal(a.more, false);
  assert.deepEqual(a.groups.map((g) => g.title), ["Acme", "OpenAI"]);
  assert.deepEqual(names(a.groups[0]!.rows).slice(0, 3), ["Acme 30", "Acme 29", "Acme 28"]);
  assert.equal(names(a.groups[1]!.rows)[0], "GPT 19");
  assert.equal(a.top.length + a.groups.reduce((n, g) => n + g.rows.length, 0), many.length);
});

test("typing looks through every model, by every word, and finds nothing plainly", () => {
  const a = arrangeModels(look({ find: " gpt 1 " }));
  assert.deepEqual(a.top, []);
  assert.equal(a.more, false);
  assert.equal(a.groups[0]!.rows[0]!.name, "GPT 19");
  assert.ok(a.groups.every((g) => g.rows.every((r) => r.name.includes("1"))));
  assert.deepEqual(arrangeModels(look({ find: "anthropic" })).groups.map((g) => names(g.rows)), [["Main"]]);
  assert.deepEqual(arrangeModels(look({ find: "zzz" })).groups, []);
});

test("a company is the part before the slash, else the provider", () => {
  assert.equal(companyOf({ id: "x-ai/grok-5", name: "Grok 5", provider: "openrouter" }), "xAI");
  assert.equal(companyOf({ id: "~anthropic/sonnet-latest", name: "Sonnet", provider: "openrouter" }), "Anthropic");
  assert.equal(companyOf({ id: "opus", name: "Opus", provider: "anthropic" }), "Anthropic");
  assert.equal(companyOf({ id: "m", name: "M" }), "Other");
});

test("an extra first row stands on top and is ticked when nothing is picked", () => {
  const a = arrangeModels(look({ current: "", extra: { id: "", name: "The usual model" } }));
  assert.deepEqual(a.top[0], { id: "", name: "The usual model", on: true });
  assert.equal(a.top.length, 9);
});

test("the tree: a search field, the rows with the caller's own presses, and All models", () => {
  const tree = pickerView(look({ find: "" }), { findId: "f", menu: false, pick: (id) => ({ data: { a: "model", id } }), all: { data: { a: "allmodels" } } });
  const field = findAll(tree, (v) => v.tag === "input")[0];
  assert.equal(field?.attrs?.["id"], "f");
  const buttons = findAll(tree, (v) => v.tag === "button");
  assert.equal(buttons.at(-1) && textOf(buttons.at(-1)!), "All models");
  assert.deepEqual(buttons[0]?.data, { a: "model", id: "openai/gpt-3", pick: "" });
  assert.equal(buttons[0]?.attrs?.["aria-pressed"], "true");
  assert.equal(findAll(buttons[0]!, (v) => hasCls(v, "i")).length, 1);
  assert.equal(findAll(pickerView(look({ models: few, current: "opus" }), { findId: "f", menu: true, pick: (id) => ({ data: { id } }), all: {} }), (v) => v.tag === "input").length, 0);
});

test("lately used models are kept on the device, newest first", () => {
  const m = new Map<string, string>();
  keepModelsIn({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) });
  usedModel("a");
  usedModel("b");
  usedModel("a");
  assert.deepEqual(recentModels(), ["a", "b"]);
  for (let i = 0; i < 20; i++) usedModel("m" + i);
  assert.equal(recentModels().length, 8);
  m.set("vyre.models", "{broken");
  assert.deepEqual(recentModels(), []);
  keepModelsIn(null);
  usedModel("c");
  assert.deepEqual(recentModels(), []);
});

test("with no favourite named, the short list is the best of each company, not the start of the alphabet", () => {
  const ids = ["amazon/nova-pro-v1", "anthropic/claude-3.5-haiku", "anthropic/claude-haiku-5.5", "anthropic/claude-opus-5.6", "anthropic/claude-sonnet-4.5", "google/gemini-2.5-flash-lite", "google/gemini-3-pro", "mistralai/magistral-medium", "openai/gpt-4o-mini", "openai/gpt-5.2", "openai/gpt-5.2-mini", "x-ai/grok-4", "cohere/command-a"];
  const models = ids.map((id) => ({ id, name: id.split("/")[1]!, provider: "openrouter" }));
  const top = arrangeModels({ models, current: "mistralai/magistral-medium", recent: [], find: "", all: false }).top;
  assert.deepEqual(top.slice(0, 5).map((r) => r.id), ["mistralai/magistral-medium", "anthropic/claude-opus-5.6", "openai/gpt-5.2", "google/gemini-3-pro", "x-ai/grok-4"]);
});

test("two models with one name say which company each is from", () => {
  const models = [{ id: "openai/gpt-5", name: "GPT 5", provider: "openrouter" }, { id: "gpt-5", name: "GPT 5", provider: "custom-my-own-server" }, { id: "x", name: "X", provider: "openrouter" }];
  assert.deepEqual(names(arrangeModels(look({ models, current: "x" })).top), ["X", "GPT 5 (OpenAI)", "GPT 5 (My own server)"]);
  assert.equal(companyOf(models[1]!), "My own server");
});
