// Step 5, ai: the assistant is asleep until an AI account is signed in. The sign-in itself is ui/src/v2/aisignin, the same one Settings, AI accounts uses.
import { signIn } from "../aisignin/signin.ts";
import { firstLine } from "../aisignin/providers.ts";
import type { Step, StepCtx } from "./types.ts";
import { computerWords } from "../../../../client/src/computer-words.ts";

/** How long the woken agent stays on screen before the next step. */
const AWAKE_MS = 2_000;

export const aiStep: Step = {
  key: "ai",
  open(c: StepCtx) {
    if (c.facts.awake) { c.done({ awake: true }); return; }
    const call = c.call;
    if (!call) { c.later(); return; }

    const name = c.facts.agent?.name || "Your agent";
    c.head(`${name} is asleep.`, "It needs an AI to think with.");
    c.who("resting");
    signIn({
      row: c.floor,
      body: c.under,
      call,
      signal: c.signal,
      after: c.after,
      home: c.env.place === "this computer" ? computerWords().this : "your server",
      company: () => c.facts.company !== undefined,
      shared: "Everyone in the company will use it, and its use is billed to this key.",
      line: (found) => firstLine(found, c.facts.company !== undefined),
      foot: () => '<button type="button" class="lk" data-a="later">Later</button>',
      done: () => {
        c.who("awake");
        c.head(`${name} is awake.`);
        c.under.innerHTML = ""; // standard-ok: emptied
        c.set({ awake: true }); // noted now: closing the app during the wait must not ask again
        c.after(AWAKE_MS, () => c.done({ awake: true }));
      },
    });
    c.under.addEventListener("click", ((e: { target: { closest?(s: string): { dataset?: Record<string, string> } | null } }) => {
      if (e.target.closest?.("[data-a=later]")?.dataset?.a === "later") c.later();
    }) as unknown as EventListener, { signal: c.signal });
  },
};
