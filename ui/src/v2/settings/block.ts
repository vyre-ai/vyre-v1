// What the company, email, inbox, sending and texting blocks share: one change at a time, a confirm step before anything that deletes, sends or loosens, and the line that says what did not happen.
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { Part } from "./own-parts.ts";
import { refused } from "./refused.ts";

export function makeBlock(c: Part, prefix: string) {
  let busy = false, note = "", sure = "";
  const id = (v: string): string => `data-id="${E(v)}"`;
  return {
    id,
    /** Shows text the server or a person wrote, or the block's own words, under the block. */
    say(words: string): void { note = words; c.redraw(); },
    ask(key: string): void { sure = key; note = ""; c.redraw(); },
    calm(): void { sure = ""; note = ""; },
    /** The confirm line for `key`, once it was asked for. `text` is already escaped. */
    confirm(key: string, text: string, label: string, action: string, arg = ""): string {
      if (sure !== key) return "";
      return c.L(`${text} ${c.btn(label, `${prefix}-${action}`, id(arg), "pri")} ${c.pw("Keep it", `${prefix}-keep`, "", "q")}`);
    },
    /** One change. `work` may answer a sentence to show; a held or refused answer is said in its place. */
    async run(failed: string, work: () => Promise<unknown>, after: () => Promise<void>): Promise<void> {
      if (busy) return;
      busy = true; note = ""; c.redraw();
      try {
        const out = await work();
        note = typeof out === "string" ? out : (held(out) ?? "");
        sure = "";
      } catch (e) { note = refused(failed, e); }
      busy = false;
      await after();
    },
    foot: (): string => (busy ? c.L("Working.", "g") : note ? c.L(E(note)) : ""),
  };
}
