// The check that keeps a tab with typed text open, on the shapes modern sites use. The same file runs in the person's Chrome and in the shared browser.
import test from "node:test";
import assert from "node:assert/strict";
import { typedInForm } from "../src/agent/typed.js";

type Field = Record<string, unknown>;
const root = (fields: Field[], hosts: Field[] = []) => ({ querySelectorAll: (sel: string) => (sel === "*" ? [...hosts, ...fields] : fields) });
const input = (o: Field): Field => ({ tagName: "INPUT", type: "text", value: "", defaultValue: "", ...o });
function typedIn(page: ReturnType<typeof root>): boolean {
  const g = globalThis as unknown as { document?: unknown };
  g.document = page;
  try {
    return typedInForm();
  } finally {
    delete g.document;
  }
}

test("text a site wrote back as the field's default still counts as typed", () => {
  assert.equal(typedIn(root([input({ value: "my long letter", defaultValue: "my long letter" })])), true);
  assert.equal(typedIn(root([{ tagName: "TEXTAREA", type: "textarea", value: "x", defaultValue: "x" }])), true);
});

test("a field inside a web component is read too", () => {
  const inner = root([input({ value: "hello" })]);
  assert.equal(typedIn(root([], [{ tagName: "X-FORM", shadowRoot: inner }])), true);
});

test("empty fields, fields nobody can write in and buttons are not typed text", () => {
  const page = root([input({}), input({ value: "fixed", defaultValue: "fixed", readOnly: true }), input({ type: "submit", value: "Send" }), input({ type: "range", value: "50", defaultValue: "50" })]);
  assert.equal(typedIn(page), false);
});

test("a picked date or time counts, though the site wrote it back as the default", () => {
  for (const type of ["date", "time", "datetime-local", "month", "week"]) assert.equal(typedIn(root([input({ type, value: "2026-12-24", defaultValue: "2026-12-24" })])), true, type);
});

test("an editor that makes the whole document writable counts", () => {
  assert.equal(typedIn({ ...root([]), designMode: "on", body: { textContent: "my long letter" } } as ReturnType<typeof root>), true);
  assert.equal(typedIn({ ...root([]), designMode: "on", body: { textContent: " " } } as ReturnType<typeof root>), false);
});

test("a choice or a slider the page wrote back as its default counts, a blank one does not", () => {
  const range = (value: string, o: Field = {}) => input({ type: "range", value, defaultValue: value, ...o });
  assert.equal(typedIn(root([range("83")])), true);
  assert.equal(typedIn(root([range("5", { min: "0", max: "10" }), range("0.5", { max: "1", step: "any" }), input({ type: "color", value: "#000000", defaultValue: "#000000" })])), false);
  assert.equal(typedIn(root([input({ type: "checkbox", checked: true, defaultChecked: true })])), true);
  const select = (selectedIndex: number) => ({ tagName: "SELECT", selectedIndex, options: [0, 1].map((i) => ({ selected: i === selectedIndex, defaultSelected: i === selectedIndex })) });
  assert.equal(typedIn(root([select(1)])), true);
  assert.equal(typedIn(root([select(0)])), false);
});

test("a field inside a closed shadow root is read through the extension call for it", () => {
  const g = globalThis as unknown as { chrome?: unknown };
  const host = { tagName: "X-FORM", namespaceURI: "http://www.w3.org/1999/xhtml", shadowRoot: null };
  g.chrome = { dom: { openOrClosedShadowRoot: () => root([input({ value: "hello" })]) } };
  try {
    assert.equal(typedIn(root([], [host])), true);
  } finally {
    delete g.chrome;
  }
});
