// The Forms window: what a person sees and presses, over a stand-in that answers as the forms and schema modules do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeCtx, fakeEl, press, type, words } from "../settings/test-dom.ts";
import { DataError } from "../provider/types.ts";
import { mount } from "./index.ts";

const tick = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const row = (n: number, more: Record<string, unknown> = {}) => ({ formId: `frm_${n}`, name: `Form ${n}`, recordType: "client", kind: "public", state: "draft", slug: `s${n}`, submissions: n, ...more });
const TYPES = [{ id: "client", name: "Client" }];
const FIELDS = [
  { key: "name", title: "Full name", type: "text", required: true },
  { key: "email", title: "Email", type: "email" },
  { key: "matter", title: "Matter", type: "relation" },
  { key: "total", title: "Total", type: "rollup" },
];

/** Choose a record type in the list box (the stand-in element does not list it among the pressable things). */
const pick = (el: ReturnType<typeof fakeEl>, value: string): void => { for (const f of el._l["change"] ?? []) f({ target: { dataset: { in: "type" }, value } }); };

function open(over: { rows?: unknown[]; total?: number; next?: string; listFails?: boolean; answer?: Record<string, unknown>; fields?: unknown[]; id?: string; copy?: boolean } = {}) {
  const rows = over.rows ?? [row(1)];
  const acts: [string, Record<string, unknown>][] = [];
  const opens: unknown[] = [];
  const copied: string[] = [];
  let fails = over.listFails === true;
  const { ctx } = fakeCtx({}, {
    ...(over.id ? { id: over.id } : {}),
    data: {
      get: async (q: string, i?: unknown) => {
        if (q === "forms.list") {
          if (fails) { fails = false; throw new DataError("Lost.", "internal"); }
          return { forms: rows, total: over.total ?? rows.length, ...(over.next ? { next: over.next } : {}) };
        }
        if (q === "forms.types") return TYPES;
        if (q === "forms.fields") return FIELDS;
        if (q === "forms.get") {
          const form = (rows as { formId: string }[]).find((r) => r.formId === (i as { formId: string }).formId);
          return { form, fields: over.fields ?? [{ field: "name", mode: "ask", prefillKey: "who", step: 1 }], settings: {} };
        }
        return null;
      },
      watch: () => () => {},
      act: async (a: string, i?: unknown) => {
        acts.push([a, i as Record<string, unknown>]);
        const v = over.answer?.[a];
        if (v instanceof Error) throw v;
        if (v !== undefined) return v;
        if (a === "forms.create") { const form = row(9, { name: (i as { name: string }).name, formId: "frm_9" }); rows.push(form as never); return { form }; }
        if (a === "forms.publish") return { url: "https://harbor.example/f/s1", embed: "<iframe src=\"https://harbor.example/f/s1\"></iframe>" };
        return { ok: true };
      },
    } as never,
    onOpen: (o) => void opens.push(o),
    now: () => Date.UTC(2026, 11, 17),
    ...(over.copy === false ? {} : { copy: async (t: string | Promise<string>) => void copied.push(await t) }),
  });
  const el = fakeEl();
  const s = mount(el as unknown as HTMLElement, ctx);
  return { el, s, acts, opens, copied, text: () => words(el) };
}

test("loading, then every form with its record type, state and answers, in words", async () => {
  const h = open({ rows: [row(1), row(2, { state: "published" }), row(3, { state: "closed" })] });
  assert.match(h.el.innerHTML, /v2-shape/);
  await tick();
  assert.match(h.text(), /Form 1 Client.*Draft/);
  assert.match(h.text(), /Form 2 Client.*Live/);
  assert.match(h.text(), /Form 3 Client.*Closed/);
});

test("empty and failed", async () => {
  const none = open({ rows: [] });
  await tick();
  assert.match(none.text(), /No forms yet/);
  const bad = open({ listFails: true });
  await tick();
  assert.match(bad.text(), /Forms could not be read/);
  press(bad.el, "Try again");
  await tick();
  assert.match(bad.text(), /Form 1/);
});

test("300 rows all draw, search narrows them, and a longer list says so", async () => {
  const h = open({ rows: Array.from({ length: 300 }, (_, n) => row(n)), total: 900, next: "c" });
  await tick();
  assert.equal((h.el.innerHTML.match(/data-a="open"/g) ?? []).length, 300);
  assert.match(h.text(), /300 of 900/);
  type(h.el, "find", "Form 299");
  assert.equal((h.el.innerHTML.match(/data-a="open"/g) ?? []).length, 1);
  type(h.el, "find", "nothing like it");
  assert.match(h.text(), /No form matches/);
});

test("names from data are text, never markup", async () => {
  const h = open({ rows: [row(1, { name: "<img src=x onerror=alert(1)>" })] });
  await tick();
  assert.doesNotMatch(h.el.innerHTML, /<img/);
  press(h.el, "open");
  await tick();
  assert.doesNotMatch(h.el.innerHTML, /<img/);
});

test("open one: asked questions are ticked, unsupported ones are not offered, nothing is written by looking", async () => {
  const h = open();
  await tick();
  press(h.el, "open");
  await tick();
  assert.match(h.el.innerHTML, /aria-checked="true"[^>]*data-id="name"|data-id="name"[^>]*aria-checked="true"/);
  assert.match(h.text(), /Email/);
  assert.doesNotMatch(h.text(), /Matter|Total/);
  assert.equal(h.acts.length, 0);
});

test("edit name and questions: each write carries what it must, and keeps fill-in keys and steps", async () => {
  const h = open();
  await tick();
  press(h.el, "open");
  await tick();
  type(h.el, "name", "Intake");
  press(h.el, "Email");
  press(h.el, "save");
  await tick();
  assert.deepEqual(h.acts, [
    ["forms.update", { formId: "frm_1", name: "Intake" }],
    ["forms.fields_set", { formId: "frm_1", fields: [{ field: "name", mode: "ask", prefillKey: "who", step: 1 }, { field: "email", mode: "ask" }] }],
  ]);
});

test("a held save says it is waiting and opens its task; it never says saved", async () => {
  const h = open({ answer: { "forms.fields_set": { status: "held", taskId: "tsk_7" } } });
  await tick();
  press(h.el, "open");
  await tick();
  press(h.el, "Email");
  press(h.el, "save");
  await tick();
  assert.match(h.text(), /waiting for a yes/);
  assert.doesNotMatch(h.text(), /Saved/);
  press(h.el, "Open the task");
  assert.deepEqual(h.opens, [{ kind: "task", id: "tsk_7" }]);
});

test("a refusal is shown in the words the Space gave", async () => {
  const h = open({ answer: { "forms.publish": new DataError("Ask for at least one field before publishing.", "validation.precondition_failed") } });
  await tick();
  press(h.el, "open");
  await tick();
  press(h.el, "publish");
  await tick();
  assert.match(h.text(), /Ask for at least one field before publishing/);
});

test("publish gives the link and embed code, and both can be copied; unpublish is a write", async () => {
  const rows = [row(1)];
  const h = open({ rows });
  await tick();
  press(h.el, "open");
  await tick();
  rows[0]!.state = "published";
  press(h.el, "publish");
  await tick();
  press(h.el, "Copy link");
  await tick();
  press(h.el, "Copy embed code");
  await tick();
  assert.deepEqual(h.copied, ["https://harbor.example/f/s1", "<iframe src=\"https://harbor.example/f/s1\"></iframe>"]);
  assert.deepEqual(h.acts.map((a) => a[0]), ["forms.publish"]);
  press(h.el, "unpublish");
  await tick();
  assert.deepEqual(h.acts.at(-1), ["forms.unpublish", { formId: "frm_1" }]);
});

test("copy on a form that is already live asks the Space for the link once", async () => {
  const h = open({ rows: [row(1, { state: "published" })] });
  await tick();
  press(h.el, "open");
  await tick();
  press(h.el, "Copy link");
  await tick();
  assert.deepEqual(h.copied, ["https://harbor.example/f/s1"]);
});

test("a held publish shows no link", async () => {
  const h = open({ answer: { "forms.publish": { status: "held", taskId: "tsk_2" } } });
  await tick();
  press(h.el, "open");
  await tick();
  press(h.el, "publish");
  await tick();
  assert.match(h.text(), /waiting for a yes/);
  assert.doesNotMatch(h.text(), /Copy link/);
});

test("a form with its own link for each record is not given a link here; a live booking page is", async () => {
  for (const kind of ["one_use", "booking"]) {
    const h = open({ rows: [row(1, { kind, state: "published" })] });
    await tick();
    press(h.el, "open");
    await tick();
    if (kind === "booking") assert.match(h.text(), /Copy link/);
    else assert.doesNotMatch(h.text(), /Copy link/);
    assert.doesNotMatch(h.text(), /one_use/);
  }
});

test("create: name and record type, then the asked questions, with a key so a second press makes no second form", async () => {
  const h = open({ rows: [] });
  await tick();
  press(h.el, "new");
  await tick();
  press(h.el, "create");
  await tick();
  assert.equal(h.acts.length, 0);
  assert.match(h.text(), /Give the form a name/);
  type(h.el, "name", "Intake");
  pick(h.el, "client");
  await tick();
  press(h.el, "Full name");
  press(h.el, "create");
  press(h.el, "create");
  await tick();
  assert.equal(h.acts.filter((a) => a[0] === "forms.create").length, 1);
  const made = h.acts[0]![1];
  assert.deepEqual({ ...made, idempotencyKey: "k" }, { name: "Intake", recordType: "client", kind: "public", idempotencyKey: "k" });
  assert.match(String(made["idempotencyKey"]), /^form-/);
  assert.deepEqual(h.acts[1], ["forms.fields_set", { formId: "frm_9", fields: [{ field: "name", mode: "ask" }] }]);
});

test("a held create keeps what was typed and uses the same key again", async () => {
  const h = open({ rows: [], answer: { "forms.create": { status: "held", taskId: "tsk_3" } } });
  await tick();
  press(h.el, "new");
  await tick();
  type(h.el, "name", "Intake");
  pick(h.el, "client");
  await tick();
  press(h.el, "create");
  await tick();
  assert.match(h.text(), /waiting for a yes/);
  press(h.el, "create");
  await tick();
  assert.equal(h.acts[0]![1]["idempotencyKey"], h.acts[1]![1]["idempotencyKey"]);
});

test("Escape goes back to the list", async () => {
  const h = open();
  await tick();
  press(h.el, "open");
  await tick();
  for (const f of h.el._l["keydown"] ?? []) f({ key: "Escape", preventDefault() {}, target: { closest: () => null } });
  assert.match(h.el.innerHTML, /data-a="new"/);
});

test("the look, the sending words and a rule are saved together, and nothing untouched is sent", async () => {
  const h = open({ id: "frm_1", fields: [{ field: "name", mode: "ask" }, { field: "email", mode: "ask" }] });
  await tick();
  type(h.el, "d:accent", "#112233");
  type(h.el, "d:thanks", "Got it.");
  press(h.el, "addrule");
  press(h.el, "save");
  await tick();
  assert.deepEqual(h.acts.map(([a]) => a), ["forms.design_set"]);
  assert.deepEqual(h.acts[0]![1], {
    formId: "frm_1",
    theme: { accent: "#112233" },
    logic: { rules: [{ when: { field: "name", op: "eq", value: "" }, show: ["email"] }] },
    thankYou: { text: "Got it." },
  });
});

test("a booking page is made with its host, length and time zone, and asks for no questions", async () => {
  const h = open({ answer: { "forms.booking_create": { form: row(1, { kind: "booking" }) } } });
  await tick();
  press(h.el, "New form");
  await tick();
  press(h.el, "Booking page");
  type(h.el, "name", "Intro call");
  pick(h.el, "client");
  await tick();
  assert.doesNotMatch(h.text(), /Questions to ask/);
  press(h.el, "Create booking page");
  await tick();
  const [name, input] = h.acts[0]!;
  assert.equal(name, "forms.booking_create");
  assert.deepEqual([input["name"], input["recordType"], input["lengthMinutes"], input["bufferMinutes"]], ["Intro call", "client", 30, 0]);
  assert.equal(typeof input["timeZone"], "string");
  assert.equal(h.acts.length, 1);
});
