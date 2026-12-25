// Step 2 for a person who has Vyre already: a sign-in name and the password, nothing is made. The password goes to the app once and is kept nowhere.
import { esc as E } from "../start/esc.ts";
import type { StepCtx } from "./types.ts";

export function openSignIn(c: StepCtx, o: { user?: string; noBack?: boolean; signedIn?: () => Promise<void> } = {}): void {
  let user = o.user ?? "", password = "", busy = false;
  c.head("Welcome back.");
  c.floor.innerHTML = ""; // standard-ok: emptied
  c.under.innerHTML = `<input class="nm" data-k="user" placeholder="Username" aria-label="Username" autocomplete="username" autocapitalize="none" spellcheck="false" value="${E(user)}">` + // standard-ok: the typed name is escaped
    `<div class="wl-pw"><input data-k="pw" type="password" placeholder="Your password" aria-label="Password" autocomplete="current-password"></div>` +
    `<p class="hint" role="alert" data-r="err"></p><div class="act"><button type="button" class="go" data-a="next">Sign in</button>${c.canBack && !o.noBack ? `<button type="button" class="lk" data-a="back">Back</button>` : ""}</div>`;

  const say = (line: string): void => { const p = c.under.querySelector("[data-r=err]"); if (p) p.textContent = line; };
  async function enter(): Promise<void> {
    const username = user.trim().toLowerCase();
    if (busy) return;
    if (!username || !password) return say("Enter your username and your password.");
    busy = true;
    say("");
    try {
      await c.env.signIn({ username, password });
    } catch (e) {
      busy = false;
      say((e as Error).message || "That did not work. Try again.");
      return;
    }
    password = "";
    await o.signedIn?.();
    c.done();
  }

  type Target = { dataset?: Record<string, string>; value?: string; closest?(s: string): Target | null };
  type Ev = { target: Target; key?: string; preventDefault?(): void };
  const on = (type: string, f: (e: Ev) => void): void => c.under.addEventListener(type, f as unknown as EventListener, { signal: c.signal });
  on("click", (e) => {
    const a = e.target.closest?.("[data-a]")?.dataset?.a;
    if (a === "next") void enter();
    else if (a === "back" && !busy) c.back();
  });
  on("input", (e) => {
    const k = e.target.dataset?.k, v = e.target.value ?? "";
    if (k === "user") user = v;
    else if (k === "pw") password = v;
  });
  on("keydown", (e) => { if (e.key === "Enter" && e.target.dataset?.k) { e.preventDefault?.(); void enter(); } });
  (c.under.querySelector("[data-k=user]") as unknown as { focus(): void } | null)?.focus();
}
