// Step 2, you: a name, a picture if wanted, and one password. The ring round the picture closes at 8 letters. Nothing is made here: the account is made on the key page.
import { esc as E } from "../start/esc.ts";
import { heldDraft, hold, takeLine } from "./secret.ts";
import { shrink } from "./photo.ts";
import { openSignIn } from "./signin.ts";
import type { Step, StepCtx } from "./types.ts";
import { computerWords } from "../../../../client/src/computer-words.ts";

export const PASSWORD_MIN = 8;
export const usernameOk = (u: string): boolean => /^[a-z][a-z0-9._-]{2,23}$/.test(u);

const plain = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9._-]/g, "").replace(/^[^a-z]+/, "").slice(0, 24);
/** The sign-in name offered for a name: the first word, the whole name when that is too short. */
export function usernameFor(name: string): string {
  const first = plain(name.trim().split(/\s+/)[0] ?? "");
  if (usernameOk(first)) return first;
  const all = plain(name);
  return usernameOk(all) ? all : "";
}
export const initials = (name: string): string =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((x) => [...x][0]!.toUpperCase()).join("").replace(/^II$/, "I"); // two capital I look like a pause button
export function hintFor(password: string): string {
  const n = password.length;
  if (!n) return "It opens Vyre and locks your Vault.";
  return n < PASSWORD_MIN ? `${PASSWORD_MIN - n} more` : "Your Vault is locked with it.";
}

const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/><path class="cut" d="M4 4l16 16"/></svg>';
const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.500A2 2 0 0 1 6 6.500h1.800l1.400-2h5.600l1.400 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.500" r="3.400"/></svg>';

interface Box { textContent: string; value: string; type: string; hidden: boolean; disabled: boolean; focus(): void; click(): void; style: { setProperty(k: string, v: string): void } ; classList: { toggle(c: string, on?: boolean): void } }
type Target = { dataset?: Record<string, string>; value?: string; files?: ArrayLike<Blob> | null; closest?(s: string): Target | null };
type Ev = { target: Target; key?: string; preventDefault?(): void; dataTransfer?: { files?: ArrayLike<Blob> } };

export const youStep: Step = {
  key: "you",
  open(c: StepCtx) {
    if (c.facts.how === "have") return openSignIn(c);
    const kept = heldDraft();
    let name = c.facts.name ?? "", company = c.facts.company ?? "", solo = !c.facts.company;
    let user = kept?.user ?? usernameFor(name), ownUser = !!kept, password = "", photo = c.facts.photo, err = takeLine();
    const invited = c.facts.how === "invited";
    const at = (el: StepCtx["floor"], sel: string): Box | null => el.querySelector(sel) as unknown as Box | null;
    let url = "";

    c.head("What should we call you?");
    const face = (): string => (url ? `<img alt="" src="${E(url)}">` : `<b>${E(initials(name))}</b>`);
    if (photo) url = URL.createObjectURL(photo);
    c.signal.addEventListener("abort", () => { if (url) URL.revokeObjectURL(url); });
    c.floor.innerHTML = `<button type="button" class="wl-pers" data-a="pic" aria-label="${photo ? "Change your photo" : "Add your photo"}"><span class="wl-face">${face()}</span><span class="wl-cam">${CAM}</span><svg class="wl-ring" viewBox="0 0 150 150" aria-hidden="true"><circle cx="75" cy="75" r="72" pathLength="1"/></svg></button><input type="file" data-k="photo" accept="image/*" hidden>`; // standard-ok: escaped above
    const sentence = `<span>Signs in as <input class="wl-usr" data-k="user" aria-label="Your sign-in name" autocomplete="username" autocapitalize="none" spellcheck="false" style="--w:${Math.max(2, user.length)}" value="${E(user)}"></span>`;
    // "my server" stays; the computer in front of the person is named for what it is
    const where = c.env.place === "my server" ? c.env.place : computerWords().this;
    const forWho = invited ? "" : `<span>, for <button type="button" class="wl-pick" data-a="menu" aria-haspopup="true">${solo ? "just me" : "my company"}</button><span class="wl-menu" hidden><button type="button" data-a="for" data-v="solo">Just me<span>You can invite people later</span></button><button type="button" data-a="for" data-v="company">My company<span>Everybody gets a private side too</span></button></span>, on ${E(where)}</span>`;
    c.under.innerHTML = `<input class="nm" data-k="name" placeholder="Your name" aria-label="Your name" maxlength="40" autocomplete="name" spellcheck="false" value="${E(name)}">` + // standard-ok: every typed value is escaped
      `<div class="wl-pw"><input data-k="pw" type="password" placeholder="Choose a password" aria-label="Password" autocomplete="new-password"><button type="button" data-a="eye" aria-label="Show the password">${EYE}</button></div>` +
      `<p class="hint" data-r="hint">${E(hintFor(""))}</p><p class="wl-sen">${sentence}${forWho}.</p>` +
      `<input class="wl-co" data-k="co" placeholder="Company name" aria-label="Company name" maxlength="40" autocomplete="organization" value="${E(company)}"${solo ? " hidden" : ""}>` +
      `<p class="hint" role="alert" data-r="err">${E(err)}</p><div class="act"><button type="button" class="go" data-a="next">Continue</button>${c.canBack ? `<button type="button" class="lk" data-a="back">Back</button>` : ""}</div>`;

    const say = (line: string): void => { err = line; const p = at(c.under, "[data-r=err]"); if (p) p.textContent = line; };
    /** For a browser that can not size a field to its words: the width in characters. */
    const wide = (f: Box): void => f.style.setProperty("--w", String(Math.max(2, user.length)));
    function draw(): void {
      const hint = at(c.under, "[data-r=hint]");
      if (hint) hint.textContent = hintFor(password);
      const ring = at(c.floor, ".wl-pers");
      ring?.style.setProperty("--p", String(Math.min(1, password.length / PASSWORD_MIN)));
      ring?.classList.toggle("shut", password.length >= PASSWORD_MIN);
    }
    async function take(file: Blob | undefined): Promise<void> {
      if (!file || !file.type.startsWith("image/")) return;
      const small = await shrink(file);
      if (c.signal.aborted) return;
      if (!small) return say("That picture could not be used. Choose another one.");
      photo = small;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(small);
      const spot = c.floor.querySelector(".wl-face");
      if (spot) spot.innerHTML = face(); // standard-ok: the address is one this page made, and escaped
      c.set({ photo });
    }
    function next(): void {
      const u = user.trim().toLowerCase();
      if (!name.trim()) return say("Enter your name.");
      if (password.length < PASSWORD_MIN) return say("A password needs at least 8 characters.");
      if (!usernameOk(u)) return say("A sign-in name is 3 to 24 letters, digits, dot, dash or underscore, starting with a letter.");
      if (!solo && !company.trim()) return say("Enter the company name.");
      hold({ user: u, password });
      c.done({ name: name.trim(), company: solo ? undefined : company.trim(), ...(photo ? { photo } : {}) });
    }

    const on = (el: StepCtx["floor"], type: string, f: (e: Ev) => void): void => el.addEventListener(type, f as unknown as EventListener, { signal: c.signal });
    for (const el of [c.floor, c.under]) {
      on(el, "click", (e) => {
        const b = e.target.closest?.("[data-a]"), a = b?.dataset?.a;
        if (a === "next") next();
        else if (a === "back") c.back();
        else if (a === "pic") at(c.floor, "[data-k=photo]")?.click();
        else if (a === "eye") {
          const f = at(c.under, "[data-k=pw]");
          if (f) f.type = f.type === "password" ? "text" : "password";
        } else if (a === "menu") {
          const m = at(c.under, ".wl-menu");
          if (m) m.hidden = !m.hidden;
        } else if (a === "for") {
          solo = b?.dataset?.v === "solo";
          const m = at(c.under, ".wl-menu"), co = at(c.under, "[data-k=co]"), label = at(c.under, ".wl-pick");
          if (m) m.hidden = true;
          if (label) label.textContent = solo ? "just me" : "my company";
          if (co) { co.hidden = solo; if (!solo) co.focus(); }
        }
      });
      on(el, "input", (e) => {
        const k = e.target.dataset?.k, v = e.target.value ?? "";
        if (k === "name") {
          name = v;
          if (!ownUser) { user = usernameFor(name); const f = at(c.under, "[data-k=user]"); if (f) { f.value = user; wide(f); } }
          const spot = c.floor.querySelector(".wl-face b");
          if (spot) spot.textContent = initials(name);
          c.set({ name: name.trim() });
        } else if (k === "pw") { password = v; draw(); }
        else if (k === "user") { user = v; ownUser = true; const f = at(c.under, "[data-k=user]"); if (f) wide(f); }
        else if (k === "co") company = v;
        else return;
        if (err) say("");
      });
      on(el, "change", (e) => { if (e.target.dataset?.k === "photo") void take(e.target.files?.[0]); });
      on(el, "keydown", (e) => { if (e.key === "Enter" && e.target.dataset?.k) { e.preventDefault?.(); next(); } });
      on(el, "dragover", (e) => e.preventDefault?.());
      on(el, "drop", (e) => { e.preventDefault?.(); void take(e.dataTransfer?.files?.[0]); });
    }
    at(c.under, name ? "[data-k=pw]" : "[data-k=name]")?.focus();
  },
};
