// Old chats on the Storage page: what they take on the server of a real company, how long their full tool results stay, and, in a Personal Space, the chats of a ChatGPT or Claude export.
// A person who may read none of it gets "" and no part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { bring } from "../welcome/bring.ts";
import { chooseFile, fromExport } from "../welcome/export-file.ts";
import type { FromExport } from "../welcome/export-file.ts";

const CHOICES = [30, 90, 365, 0];
const named = (n: number): string => (n === 0 ? "Always" : n === 365 ? "A year" : `${n} days`);
const size = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export function makeChats(c: Dyn, choose: () => Promise<Blob | null> = chooseFile) {
  const time: () => number = c.now ?? (() => 0);
  const { ask, act, redraw, L, btn } = c;
  let did: { bytes: number; freed: number } | null = null, days = 30, note = "";
  /** Only a Personal Space takes old chats. */
  let mine = false, file: FromExport | null = null, said = "";

  async function load(): Promise<void> {
    const [now, set, space] = await Promise.all([ask("settings.chats-size"), ask("settings.chats-days"), ask("settings.chats-space")]);
    mine = !!space && space.personalOnly !== true;
    did = typeof now?.bytes === "number" ? now : null;
    const v = set?.row?.value;
    days = typeof v === "number" ? v : 30;
    redraw();
  }

  function fromFile(): string {
    if (!mine) return "";
    const n = file?.list.length ?? 0;
    return (file
      ? L(`${n} chat${n === 1 ? "" : "s"} from ${E(file.names.join(" and "))}. ${btn(`Bring ${n === 1 ? "it" : "them"}`, "oc-export-bring", "", "pri")} ${btn("Not now", "oc-export-no", "", "q")}`)
      : L(`Bring your chats from chatgpt.com or claude.ai: export them there, then ${btn("choose the file", "oc-export", "", "q")}`))
      + (said ? L(E(said)) : "");
  }

  async function read(): Promise<void> {
    const chosen = await choose(); // asked before anything is awaited: a browser opens the picker only for a press
    if (!chosen) return;
    said = "";
    try { file = await fromExport(chosen, time); } catch (e) { file = null; said = e instanceof Error ? e.message : "That file could not be read."; }
    redraw();
  }

  function html(): string {
    if (!did) return fromFile();
    const line = did.freed > 0 ? `Old chats take ${size(did.bytes)} on the server. Making them small has freed ${size(did.freed)}.` : "A chat that has rested a day is made small. Your words, answers, decisions and files stay.";
    const picks = CHOICES.map((n) => btn(named(n), "oc-days", `data-id="${n}" aria-pressed="${n === days}"`, n === days ? "pri" : "q")).join("");
    return L(E(line)) + L(`Keep full tool output for ${picks}`) + (note ? L(E(note)) : "") + fromFile();
  }

  function press(a: string, id: string): void {
    if (a === "export") return void read();
    if (a === "export-no") { file = null; said = ""; return redraw(); }
    if (a === "export-bring" && file) {
      // the line in the corner counts them in and names any that did not come
      void bring(file.finder, async (_cap, input) => { const out = await act("settings.chats-import", input); if (held(out)) throw new Error("held"); return out; }, file.list);
      said = "Your chats are coming in."; file = null;
      return redraw();
    }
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
