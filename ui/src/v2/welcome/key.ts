// Step 3, the key: the recovery code is made on this device and shown first. The account is made only after "I saved it", so a closed page leaves nothing behind that nobody has the code of.
import { esc as E } from "../start/esc.ts";
import { KEY_ART } from "./door.ts";
import { forget, heldDraft, tellYou } from "./secret.ts";
import { openSignIn } from "./signin.ts";
import type { Step, StepCtx } from "./types.ts";

type Target = { closest?(s: string): { dataset: Record<string, string>; textContent: string | null; disabled?: boolean } | null };

export const keyStep: Step = {
  key: "key",
  open(c: StepCtx) {
    const draft = heldDraft();
    // a reload, or a saved place: there is no password any more, so it is asked again
    if (!draft) { c.back(); return; }
    let code = c.env.newRecoveryCode(), busy = false, made = false, lost = false, signing = false;
    c.signal.addEventListener("abort", () => { code = ""; });
    c.head("Keep this key.", "It lets you back in if you forget your password.");
    c.floor.innerHTML = `<div class="wl-kk" aria-hidden="true"><svg viewBox="0 0 128 112"><g transform="translate(128 0) rotate(90)">${KEY_ART}</g></svg></div>`; // standard-ok: fixed drawing
    const parts = code.split("-").map((x, i) => `<span style="--i:${i}">${E(x)}</span>`).join("");
    c.under.innerHTML = `<div class="wl-code" data-r="recovery">${parts}</div><p class="hint">You see it once. We do not keep it.</p><p class="hint" role="alert" data-r="err"></p>` + // standard-ok: escaped above
      `<div class="act"><button type="button" class="go" data-a="kept">I saved it</button><button type="button" class="lk" data-a="copy">Copy</button><button type="button" class="lk" data-a="back">Back</button></div>`;
    const say = (line: string): void => { const p = c.under.querySelector("[data-r=err]"); if (p) p.textContent = line; };
    const button = (on: boolean): void => {
      const b = c.under.querySelector("[data-a=kept]") as unknown as { disabled: boolean; textContent: string } | null;
      if (b) { b.disabled = !on; b.textContent = on ? "I saved it" : "Setting up"; }
    };

    async function keep(): Promise<void> {
      if (busy) return;
      busy = true;
      button(false);
      say("");
      const d = draft!;
      try {
        if (!made) {
          await c.env.claim({ name: c.facts.name, username: d.user, password: d.password, recoveryCode: code, ...(c.facts.company ? { spaceName: c.facts.company } : {}) });
          made = true;
        }
      } catch (e) {
        busy = false;
        const failure = (e as { failure?: string }).failure, line = (e as Error).message || "That did not work. Try again.";
        if (failure === "taken" || failure === "weak") { tellYou(line); c.back(); return; }
        // no answer at all: the account may exist, under this password and this key, so a way back would show a second key that opens nothing. A clear refusal made nothing.
        if (failure !== "used" && failure !== "refused") lost = true;
        if (failure === "used") return offerSignIn(lost ? line : "");
        const back = c.under.querySelector("[data-a=back]") as unknown as { hidden: boolean } | null;
        if (back) back.hidden = lost;
        button(true);
        say(line);
        return;
      }
      await arrived();
      c.done();
    }

    /** The account is made: nothing secret is kept, and the picture goes up. */
    async function arrived(): Promise<void> {
      forget();
      code = "";
      if (c.facts.photo) {
        // the account is made: a picture that will not save is not a reason to stop, it can be added in Settings
        await c.env.savePhoto(c.facts.photo).catch((e: unknown) => globalThis.reportError?.(e));
      }
    }

    /** "used" after a lost answer is almost surely our own account. With no lost answer the link itself may be old, so Back stays. */
    function offerSignIn(ours: string): void {
      const words = ours
        ? `<p class="hint" role="alert">${E(ours)}</p><p class="hint">The first recovery key you saved is the one that counts.</p>`
        : `<p class="hint" role="alert">This link is old or already used. Your server shows a new one: open that.</p><p class="hint">If you already made your account, sign in. The first recovery key you saved is the one that counts.</p>`;
      c.under.innerHTML = `${words}<div class="act"><button type="button" class="go" data-a="signin">Sign in</button>${ours ? "" : `<button type="button" class="lk" data-a="back">Back</button>`}</div>`; // standard-ok: escaped
    }

    c.under.addEventListener(
      "click",
      (ev) => {
        if (signing) return;
        const b = (ev.target as unknown as Target).closest?.("[data-a]"), a = b?.dataset.a;
        if (a === "kept") void keep();
        else if (a === "back" && !busy && !lost) c.back();
        else if (a === "signin") {
          signing = true;
          openSignIn(c, { user: draft.user, noBack: lost, signedIn: arrived });
        }
        else if (a === "copy" && code) {
          c.env.copy(code).then(
            () => { const x = c.under.querySelector("[data-a=copy]"); if (x) x.textContent = "Copied"; },
            () => say("It could not be copied. Write it down."),
          );
        }
      },
      { signal: c.signal },
    );
  },
};
