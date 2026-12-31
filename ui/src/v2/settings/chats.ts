// What old chats take on the Storage page of a real company, and how long their full tool results stay. A person who may not read it gets "" and no part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

const CHOICES = [30, 90, 365, 0];
const named = (n: number): string => (n === 0 ? "Always" : n === 365 ? "A year" : `${n} days`);
const size = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export function makeChats(c: Dyn) {
  const { ask, act, redraw, L, btn } = c;
  let did: { bytes: number; freed: number } | null = null, days = 30, note = "";

  async function load(): Promise<void> {
    const [now, set] = await Promise.all([ask("settings.chats-size"), ask("settings.chats-days")]);
    did = typeof now?.bytes === "number" ? now : null;
    const v = set?.row?.value;
    days = typeof v === "number" ? v : 30;
    redraw();
  }

  function html(): string {
    if (!did) return "";
    const line = did.freed > 0 ? `Old chats take ${size(did.bytes)} on the server. Making them small has freed ${size(did.freed)}.` : "A chat that has rested a day is made small. Your words, answers, decisions and files stay.";
    const picks = CHOICES.map((n) => btn(named(n), "oc-days", `data-id="${n}" aria-pressed="${n === days}"`, n === days ? "pri" : "q")).join("");
    return L(E(line)) + L(`Keep full tool output for ${picks}`) + (note ? L(E(note)) : "");
  }

  function press(a: string, id: string): void {
    if (a !== "days") return;
    const n = Number(id), was = days;
    days = n; note = ""; redraw();
    void act("settings.chats-days-set", { value: n }).then((out: Dyn) => {
      const waits = held(out);
      if (waits) { days = was; note = waits; redraw(); }
    }, () => { days = was; note = "That was not saved."; redraw(); });
  }

  return { load, html, press };
}
