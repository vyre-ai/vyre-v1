// The one thing the last look says when there is no license code: the chats come now and their projects wait, with the field for the code beside it.
import { esc as E } from "../esc.ts";
import { BAD_LICENSE_CODE, LICENSE_SHAPE } from "../license-code.ts";
import type { StepCtx } from "./types.ts";

export interface WaitingCode {
  /** Ask the server, once, before the person can press Bring. */
  check(): Promise<void>;
  waits(): boolean;
  /** Empty once a code is in. `count` is how many chats are about to be sent. */
  html(count: number): string;
  typed(words: string): void;
  activate(): void;
}

export function waitingCode(c: StepCtx, redraw: () => void): WaitingCode {
  let waits = false, busy = false, code = "", says = "";
  const show = (words: string): void => { says = words; redraw(); };
  return {
    async check() {
      try {
        const s = (await c.call!("license.status", {})) as { state?: string } | null;
        waits = s?.state === "none" || s?.state === "lapsed";
      } catch (e) {
        // an answer that never came keeps nobody from moving in: the chats come either way
        globalThis.reportError?.(e);
      }
    },
    waits: () => waits,
    html(count) {
      if (!waits) return "";
      const chats = count === 1 ? "Your chat comes over now, and gets its project" : `Your ${count.toLocaleString("en-US")} chats come over now, and get their projects`;
      return `<p class="hint">Projects need a license code. ${chats} when you enter it.</p>` +
        `<div class="wl-pw"><input data-k="code" type="password" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="License code" aria-label="License code" value="${E(code)}"></div>` +
        `<p class="hint" role="alert">${E(says)}</p><button type="button" class="lk" data-a="activate"${busy ? " disabled" : ""}>Activate</button>`;
    },
    typed: (words) => { code = words; },
    activate() {
      const given = code.trim();
      if (busy || !given) return;
      if (!LICENSE_SHAPE.test(given)) return show(BAD_LICENSE_CODE);
      busy = true;
      show("");
      c.call!("license.activate", { code: given }).then(
        () => {
          busy = false; waits = false; code = "";
          // chats of an earlier visit may be waiting for this code
          void c.call!("sessions.file_waiting", {}).catch((e: unknown) => globalThis.reportError?.(e));
          if (!c.signal.aborted) redraw();
        },
        (e: { sentence?: string; message?: string } | null) => {
          busy = false;
          if (!c.signal.aborted) show(e?.sentence || e?.message || "That did not work. Try again.");
        },
      );
    },
  };
}
