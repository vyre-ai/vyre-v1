// Test support: one own part of Settings, drawn into a fake element and pressed as the page would press it. Used by the tests of parts the page does not list yet.
import { fakeEl, flush, type FakeEl } from "./test-dom.ts";
import { esc as E } from "./esc.ts";
import { makeOwnParts, type OwnDef } from "./own-parts.ts";

export interface Done { name: string; input: unknown }

export async function drawPart(def: OwnDef, answers: Record<string, unknown>, act: (name: string) => unknown = () => ({})) {
  const el: FakeEl = fakeEl();
  const done: Done[] = [];
  const asked: string[] = [];
  const parts = makeOwnParts({
    ask: async (q, input) => {
      asked.push(q);
      const v = answers[q];
      return structuredClone(typeof v === "function" ? (v as (i: unknown) => unknown)(input) : v) as Record<string, unknown>;
    },
    act: async (name, input) => { done.push({ name, input }); return (await act(name)) as Record<string, unknown>; },
    redraw: () => { el.innerHTML = parts.html(def.page); }, // standard-ok: test harness; the part escapes what it draws and the tests check that
    nonce: () => "n1",
    fmtAt: (at) => `at ${at}`,
    now: () => 0,
    copy: async () => {},
    L: (html, cls) => `<p class="vs-l ${cls ?? ""}">${html}</p>`,
    pw: (label, action, attrs, cls) => `<button class="vs-w ${cls ?? ""}" data-a="${action}" ${attrs ?? ""}>${label}</button>`,
    btn: (label, action, attrs, cls) => `<button class="vg-btn ${cls ?? ""}" data-a="${action}" ${attrs ?? ""}>${label}</button>`,
    inp: (key, placeholder, value) => `<input data-in="${key}" placeholder="${E(placeholder)}" value="${E(value)}">`,
  }, [def]);
  el.addEventListener("click", (e) => { const t = (e as { target: { dataset: Record<string, string> } }).target; parts.press(t.dataset.a!, t.dataset.id ?? ""); });
  el.addEventListener("input", (e) => { const t = (e as { target: { dataset: Record<string, string>; value: string } }).target; parts.input(t.dataset.in!, t.value); });
  const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
  el.innerHTML = parts.html(def.page); // standard-ok: test harness; the part escapes what it draws and the tests check that
  await settle();
  return { el, done, asked, settle };
}
