// A stand-in for what Settings gives one of its parts, for the tests of the blocks: it answers reads by alias, keeps what was sent, and can refuse a write.
import type { Dyn } from "./dyn.ts";
import type { Own, OwnDef, Part } from "./own-parts.ts";

export const OWNER = { roles: ["Owner"] };
export const MEMBER = { roles: ["Member"], permissions: ["records.create"] };
export const HOSTILE = '<b onmouseover=alert(1)>"';

type Answer = unknown | ((input: Dyn) => unknown);

export async function block(def: OwnDef, answers: Record<string, Answer>) {
  const sent: { name: string; input: Dyn }[] = [];
  const copied: string[] = [];
  const reply = (v: Answer, input: Dyn) => {
    if (v instanceof Error) throw v;
    return typeof v === "function" ? (v as (i: Dyn) => unknown)(input) : v;
  };
  let n = 0;
  const part: Part = {
    ask: async (q, input) => {
      if (!(q in answers)) throw new Error(`no answer for ${q}`);
      return reply(answers[q], input);
    },
    act: async (name, input) => { sent.push({ name, input }); return name in answers ? reply(answers[name], input) : {}; },
    redraw: () => {},
    nonce: () => `n${++n}`,
    fmtAt: (at) => `day ${at}`,
    now: () => 0,
    copy: async (t) => { copied.push(t); },
    L: (t, cls) => `<p class="${cls ?? ""}">${t}</p>`,
    pw: (label, a, attrs) => `<span data-a="${a}" ${attrs ?? ""}>${label}</span>`,
    btn: (label, a, attrs) => `<button data-a="${a}" ${attrs ?? ""}>${label}</button>`,
    inp: (key, ph, value, type) => `<input data-in="${key}" placeholder="${ph}" value="${type === "password" ? "" : value.replace(/["<>&]/g, "")}">`,
  };
  const own: Own = def.make(part);
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  await own.load();
  return {
    own, copied,
    html: () => own.html(),
    async press(name: string, id = "") { own.press(name, id); await settle(); },
    type(key: string, value: string) { own.input(key, value); },
    sent: (name: string) => sent.filter((x) => x.name === name).map((x) => x.input),
    all: sent,
  };
}
