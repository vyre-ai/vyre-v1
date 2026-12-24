// The backup model and the account named as its backup: what may be picked, and what is saved.
import test from "node:test";
import assert from "node:assert/strict";
import { backupAccountChoice, fallbackWithAccount, fallbackWithModel } from "./backup.ts";

const first = { provider: "anthropic", model: "claude-haiku-5-5" };
const second = { provider: "openai", model: "gpt-5" };
type Account = Parameters<typeof backupAccountChoice>[1][number];
const acc = (ref: string, over: Partial<Account> = {}): Account => ({
  ref: ref as Account["ref"],
  driver: "claude_code" as Account["driver"],
  provider: "claude-code",
  title: "Claude",
  name: ref,
  mine: true,
  ...over,
});
const named = (ref: string) => ref as Account["ref"];

test("a backup account is offered from your own accounts that can run the backup model, when there are two or more", () => {
  const all = [
    acc("#main"),
    acc("#spare"),
    acc("#team", { mine: false }),
    acc("#key", { spaceKey: true }),
    acc("#gpt", { provider: "openai" }),
  ];
  assert.deepEqual(backupAccountChoice([first], all), {
    value: "",
    options: [
      { value: "", label: "Any" },
      { value: "#main", label: "#main" },
      { value: "#spare", label: "#spare" },
    ],
  });
  assert.equal(backupAccountChoice([first], [acc("#main")]), null, "one account: nothing to choose");
  assert.equal(backupAccountChoice([], all), null, "no backup model: nothing to attach it to");
});

test("a chosen backup account is shown under any of its refs, even when it is the only one left", () => {
  const got = backupAccountChoice([{ ...first, accountRef: named("#old") }], [acc("#main", { aliases: [named("#old")] })]);
  assert.equal(got?.value, "#main");
});

test("choosing the account keeps the backup model and the rest of the order; Any removes it", () => {
  const before = [{ ...first, accountRef: named("#main") }, second];
  assert.deepEqual(fallbackWithAccount(before, "#spare"), [{ ...first, accountRef: "#spare" }, second]);
  assert.deepEqual(fallbackWithAccount(before, ""), [first, second]);
});

test("changing the backup model keeps the account only while the provider is the same", () => {
  const before = [{ ...first, accountRef: named("#main") }, second];
  assert.deepEqual(fallbackWithModel(before, "anthropic", "claude-sonnet-5-5"), [
    { provider: "anthropic", model: "claude-sonnet-5-5", accountRef: "#main" },
    second,
  ]);
  assert.deepEqual(fallbackWithModel(before, "openai", "gpt-5"), [{ provider: "openai", model: "gpt-5" }, second]);
});
