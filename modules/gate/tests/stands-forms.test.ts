// The card for publishing a form says what goes public, and a draft changed while the question waits closes it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { standsFor } from "../stands.ts";

const base = () => ({
  form: { formId: "frm_1", name: "Intake", recordType: "rty_lead", kind: "public", state: "draft", slug: "intake", submissions: 0 },
  fields: [{ field: "full_name", mode: "ask" }, { field: "plan", mode: "show" }, { field: "internal_score", mode: "hide" }],
  settings: { consentText: "We may call you.", captcha: false, rateLimit: 20, matchRule: ["email"], thankYou: { redirect: "https://acme.test/thanks" } } as Record<string, unknown>,
  js: "x()" as string | undefined,
  html: undefined as string | undefined,
  css: undefined as string | undefined,
});
function look(form: ReturnType<typeof base>, cap = "forms.publish") {
  const h = harness();
  h.callee("forms.get", () => form);
  return standsFor(h.ctxFor("gate.park", { id: "per_anna" }), cap, { formId: "frm_1" });
}

test("the card says what the form asks for, its consent text, where people go after it and that it runs code", async () => {
  const { about, unread } = await look(base());
  assert.equal(unread, false);
  assert.deepEqual(about, ["Form: Intake", "Asks for: full name", "Shows: plan", "Consent text: We may call you.", "Then opens: https://acme.test/thanks", "Runs its own code on the page"]);
});

test("a form with nothing more to say adds no empty lines", async () => {
  const f = base();
  f.settings = { consentText: "", captcha: false, rateLimit: 20 };
  f.js = undefined;
  f.fields = [{ field: "email", mode: "ask" }];
  assert.deepEqual((await look(f)).about, ["Form: Intake", "Asks for: email"]);
});

test("any change of the draft while the question waits is seen", async () => {
  const was = (await look(base())).mark;
  assert.equal((await look(base())).mark, was);
  const changes: ((f: ReturnType<typeof base>) => void)[] = [
    (f) => (f.form.name = "Other"),
    (f) => (f.fields[0]!.field = "passport"),
    (f) => (f.settings["consentText"] = "We sell it."),
    (f) => (f.settings["matchRule"] = ["phone"]),
    (f) => (f.settings["uploadPolicy"] = { folderId: "fld_2" }),
    (f) => (f.settings["thankYou"] = { redirect: "https://other.test" }),
    (f) => (f.js = "y()"),
  ];
  for (const [i, change] of changes.entries()) {
    const f = base();
    change(f);
    assert.notEqual((await look(f)).mark, was, `change ${i}`);
  }
});

test("a long consent text stands on the card to its last word", async () => {
  const f = base();
  f.settings["consentText"] = "We may call you. ".repeat(100) + "You agree to pay 900 dollars a month.";
  assert.ok((await look(f)).about.some((l) => l.endsWith("You agree to pay 900 dollars a month.")));
});

test("the text people read afterwards stands on the card", async () => {
  const f = base();
  f.settings["thankYou"] = { text: "Now send 50 dollars to pay.test" };
  assert.ok((await look(f)).about.includes("Afterwards says: Now send 50 dollars to pay.test"));
});

for (const part of ["html", "css"] as const)
  test("a form with its own " + part + " says that the card does not show all of it", async () => {
    const f = base();
    f[part] = "something";
    assert.ok((await look(f)).about.some((l) => l.includes("not shown here")));
    f[part] = undefined;
    assert.ok(!(await look(f)).about.some((l) => l.includes("not shown here")));
  });
