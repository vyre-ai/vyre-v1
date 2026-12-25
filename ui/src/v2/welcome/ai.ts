// Step 5, ai: the assistant is asleep until an AI account is signed in. One already on this computer is one press; every other one signs in the way that provider does it.
// The calls are the ones the app's own flow makes (apps/app/src/ai-signin/flow.ts). ui may not import apps, so the two small checks below are its copies.
// A code, a key or an address is used where it is typed or shown, and goes nowhere else.
import { BRAND_MARKS } from "../brand-marks.ts";
import { newKey } from "../outbox.ts";
import { addKey } from "../settings/live.ts";
import { esc as E } from "../start/esc.ts";
import type { Step, StepCtx } from "./types.ts";
import { computerWords } from "../../../../client/src/computer-words.ts";

const POLL_MS = 3_000;
const GIVE_UP_MS = 15 * 60_000;
/** How long the woken agent stays on screen before the next step. */
const AWAKE_MS = 2_000;

type Choice = "claude" | "gpt" | "grok" | "key";
type Account = Exclude<Choice, "key">;
const CHOICES: readonly Choice[] = ["claude", "gpt", "grok", "key"];
const NAME: Record<Choice, string> = { claude: "Claude", gpt: "ChatGPT", grok: "Grok", key: "Your key" };
const PROVIDER: Record<Account, string> = { claude: "claude-code", gpt: "codex", grok: "grok" };

const KEY_ICON = '<svg class="wl-ai-ki" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15.500" r="4"/><path d="M11 12.500L19.500 4M16 7.500l2.500 2.500"/></svg>';
const mark = ([path, colour]: readonly [string, string], rule = "nonzero"): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}" fill="${colour}" fill-rule="${rule}"/></svg>`;
const ICON: Record<Choice, string> = { claude: mark(BRAND_MARKS.claude), gpt: mark(BRAND_MARKS.openai), grok: mark(BRAND_MARKS.grok, "evenodd"), key: KEY_ICON };

/** The code a person copies from the provider's page, as one word. Null when it is not that. */
function pastedCode(text: string): string | null {
  const t = text.trim();
  return /^[A-Za-z0-9_.~%+=/#-]{6,600}$/.test(t) ? t : null;
}
/** Only an https address is opened. */
function safeLink(url: unknown): string | null {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "https:" && u.username === "" && u.password === "" ? u.href : null;
  } catch {
    return null;
  }
}

type Refusal = { code?: string; message?: string; sentence?: string } | null | undefined;
/** The server's own plain sentence; anything that looks like a code is not shown. */
function plain(e: unknown, fallback: string): string {
  const x = e as Refusal;
  const m = x?.sentence || x?.message || "";
  return m && m.length < 240 && !/^[a-z0-9_.]+$/.test(m) ? m : fallback;
}
const codeOf = (e: unknown): string => (e as Refusal)?.code ?? "";
/** The line between this device and Vyre broke, so nothing was heard: the app's caller throws a plain TypeError, the other pages call it "network". */
const lost = (e: unknown): boolean => e instanceof TypeError || ["network", "unreachable"].includes(codeOf(e));
const NOT_REACHED = "Couldn\u2019t reach Vyre. Try again.";

const NOT_STARTED = "The sign-in could not start. Check the connection and try again.";
const NOT_FINISHED = "The sign-in did not finish. Press Back and try again.";

type Flow = { flowId: string; url: string | null; userCode: string; needsCode: boolean };
type Answer = { flowId: string; url?: string; userCode?: string; needsCode?: boolean };
type Done = { provider?: { id?: string }; waiting?: boolean } | null;
type Target = {
  dataset?: Record<string, string>; value?: string; textContent?: string | null;
  closest?(s: string): Target | null;
};
type Ev = { target: Target; key?: string; inputType?: string; isComposing?: boolean; preventDefault?(): void };

export const aiStep: Step = {
  key: "ai",
  open(c: StepCtx) {
    if (c.facts.awake) { c.done({ awake: true }); return; }
    const call = c.call;
    if (!call) { c.later(); return; }

    const name = c.facts.agent?.name || "Your agent";
    const pc = c.env.place === "this computer" ? computerWords() : null;
    /** The computer Vyre runs on, where the sign-ins are looked for. */
    const home = pc ? pc.this : "your server";
    const found: Record<Choice, boolean> = { claude: false, gpt: false, grok: false, key: false };
    let view: "pick" | "found" | "sign" = "pick";
    let chosen: Choice | null = null;
    let flow: Flow | null = null;
    let err = "", sent = "";
    let busy = false, opened = false, dead = false, finished = false;
    // Grok signs in with its own command line; where the server has none, its tile takes a key instead
    let noGrok = false;
    const byKey = (k: Choice): boolean => k === "key" || (k === "grok" && noGrok);
    // every answer belongs to the run it was asked in; an older run's answer is dropped
    let run = 0;

    const alive = (r: number): boolean => r === run && !finished && !c.signal.aborted;
    function stop(): void {
      run++;
      flow = null;
      err = sent = "";
      busy = opened = dead = false;
    }
    c.signal.addEventListener("abort", stop);

    function drawFloor(): void {
      const tiles = CHOICES.map((k) => {
        const sub = found[k] ? `On ${home}` : byKey(k) ? "Paste it" : "Sign in";
        const dim = chosen && chosen !== k ? " wl-ai-dim" : "";
        return `<button type="button" class="wl-ai-ap${dim}" data-a="ai" data-k="${k}" aria-pressed="${chosen === k}"><i>${ICON[k]}</i><span class="wl-ai-t">${NAME[k]}<span>${sub}</span></span></button>`;
      });
      c.floor.innerHTML = tiles.join(""); // standard-ok: fixed words and drawings, no value from outside
    }

    const later = '<button type="button" class="lk" data-a="later">Later</button>';
    const alert = (): string => `<p class="hint wl-ai-err" role="alert">${E(err)}</p>`;
    const step = (n: number, html: string): string => `<li><b>${n}</b><div>${html}</div></li>`;

    function opener(k: Account): string {
      const words = !opened ? `Open ${NAME[k]}` : k === "claude" ? "Opened" : "Waiting for you there";
      return flow?.url
        ? `<a class="go wl-ai-open" data-a="open" target="_blank" rel="noopener" href="${E(flow.url)}">${words}</a>`
        : `<button type="button" class="go wl-ai-open" disabled>${words}</button>`;
    }

    function signSteps(k: Choice): string {
      const off = busy ? " disabled" : "";
      if (k === "key" || byKey(k)) {
        const ask = k === "grok" ? "Paste your Grok key" : "Paste a key from any provider";
        return step(1, `<input data-k="key" type="password" placeholder="${ask}" aria-label="Key" autocomplete="off" autocapitalize="none" spellcheck="false"${off}>`);
      }
      if (k === "claude") {
        const wait = busy || !flow || dead ? " disabled" : "";
        return step(1, opener(k)) + step(2, `<input data-k="code" placeholder="Paste the code it shows" aria-label="Code" autocomplete="off" autocapitalize="none" spellcheck="false"${wait}>`);
      }
      const code = flow?.userCode ? `<code>${E(flow.userCode)}</code>` : "";
      if (k === "gpt") {
        const first = code ? `Your code ${code}` : flow ? "" : "Getting your code";
        return first ? step(1, first) + step(2, opener(k)) : step(1, opener(k));
      }
      return step(1, opener(k)) + step(2, code ? `Press Allow there. Code ${code}` : "Press Allow there");
    }

    function drawUnder(): void {
      let html: string;
      if (view === "pick" || !chosen) {
        const any = CHOICES.some((k) => found[k]);
        html = `<p class="wl-ai-line">${any ? "You already pay for one. It works here too." : "Use the one you already pay for."}</p><div class="act wl-ai-act">${later}</div>`;
      } else if (view === "found") {
        const hint = chosen === "claude" && pc?.files === "Finder" ? '<p class="hint">If your computer asks, choose Always Allow.</p>' : "";
        html = `<div class="act wl-ai-act"><button type="button" class="go" data-a="use"${busy ? " disabled" : ""}>Use ${NAME[chosen]}</button><button type="button" class="lk" data-a="other">Another account</button></div>${hint}${alert()}`;
      } else {
        html = `<ol class="wl-ai-st">${signSteps(chosen)}</ol>${alert()}<div class="act wl-ai-act"><button type="button" class="lk" data-a="back">Back</button></div>`;
      }
      c.under.innerHTML = html; // standard-ok: the server's words, code and address are escaped; a typed code or key is never drawn
    }
    const focus = (sel: string): void => {
      (c.under.querySelector(sel) as unknown as { focus?(): void } | null)?.focus?.();
    };

    function finish(): void {
      if (finished) return;
      stop();
      finished = true;
      c.who("awake");
      c.head(`${name} is awake.`);
      c.under.innerHTML = ""; // standard-ok: emptied
      c.set({ awake: true }); // noted now: closing the app during the wait must not ask again
      c.after(AWAKE_MS, () => c.done({ awake: true }));
    }
    /** This sign-in is over: say why. */
    function fail(line: string): void {
      busy = false;
      dead = true;
      err = line;
      drawUnder();
    }

    const begin = async (k: Account, local: boolean): Promise<Answer> =>
      (await call("providers.subscription_start", { providerKey: PROVIDER[k], idempotencyKey: newKey(), ...(local ? { local: true } : {}) })) as Answer;
    const complete = async (flowId: string, code?: string): Promise<Done> =>
      (await call("providers.subscription_complete", { flowId, ...(code ? { code } : {}) })) as Done;

    function ask(r: number, flowId: string): void {
      c.after(POLL_MS, () => {
        if (!alive(r) || dead) return;
        complete(flowId).then(
          (out) => {
            if (!alive(r) || dead) return;
            if (out?.provider) finish();
            else ask(r, flowId);
          },
          (e: unknown) => {
            if (!alive(r) || dead) return;
            if (lost(e) || ["validation.precondition_failed", "provider.network"].includes(codeOf(e))) ask(r, flowId);
            else fail(plain(e, NOT_FINISHED));
          },
        );
      });
    }

    function signIn(k: Choice, why = ""): void {
      stop();
      err = why;
      chosen = k;
      view = "sign";
      drawFloor();
      drawUnder();
      if (k === "key" || byKey(k)) { focus("[data-k=key]"); return; }
      const r = run;
      begin(k, false).then(
        (out) => {
          if (!alive(r)) return;
          flow = { flowId: out.flowId, url: safeLink(out.url), userCode: out.userCode ?? "", needsCode: out.needsCode === true };
          if (!flow.url) { fail("The sign-in page could not be opened. Press Back and try again."); return; }
          drawUnder();
          focus("[data-a=open]");
          if (flow.needsCode) return;
          c.after(GIVE_UP_MS, () => { if (alive(r) && !dead) fail("The sign-in took too long. Press Back and try again."); });
          ask(r, flow.flowId);
        },
        (e: unknown) => { if (alive(r)) fail(plain(e, NOT_STARTED)); },
      );
    }

    function choose(k: Choice): void {
      if (k === chosen && !dead) return;
      if (!found[k]) { signIn(k); return; }
      stop();
      chosen = k;
      view = "found";
      drawFloor();
      drawUnder();
      focus("[data-a=use]");
    }

    function useLocal(): void {
      if (busy || !chosen || chosen === "key") return;
      busy = true;
      err = "";
      drawUnder();
      const r = run;
      const k = chosen;
      /** A file that no longer signs in is not a dead end: the normal sign-in opens, with the reason. */
      const signInInstead = (): void => {
        if (!alive(r)) return;
        found[k] = false;
        signIn(k, `There is no ${NAME[k]} sign-in on ${home}. Sign in here.`);
      };
      const failed = (line: string): void => {
        if (!alive(r)) return;
        busy = false;
        err = line;
        drawUnder();
      };
      begin(chosen, true)
        .then((out) => (alive(r) ? complete(out.flowId) : null))
        .then(
          (out) => { if (!alive(r)) return; if (out?.provider) finish(); else failed(`The sign-in on ${home} could not be saved. Press Another account.`); },
          (e: unknown) => { if (["validation.bad_input", "validation.precondition_failed"].includes(codeOf(e))) signInInstead(); else failed(plain(e, `The sign-in on ${home} could not be saved. Press Another account.`)); },
        );
    }

    /** `again` is true for Enter: the same code is sent twice only when the person asks for it. */
    function sendCode(text: string, again = false): void {
      if (busy || dead || !flow?.needsCode || !text.trim()) return;
      const code = pastedCode(text);
      if (code && code === sent && !again) return;
      const retype = (line: string): void => {
        busy = false;
        err = line;
        drawUnder();
        focus("[data-k=code]");
      };
      if (!code) { retype("That does not look like the code. Copy all of it and paste it again."); return; }
      sent = code;
      busy = true;
      err = "";
      drawUnder();
      const r = run;
      complete(flow.flowId, code).then(
        (out) => { if (!alive(r)) return; if (out?.provider) finish(); else retype("Still waiting. Check the code and paste it again."); },
        (e: unknown) => {
          if (!alive(r)) return;
          // a code that never arrived can be sent again; after any other refusal the server has dropped the sign-in, so a new one starts
          if (lost(e)) { retype(NOT_REACHED); return; }
          if (codeOf(e) === "provider.network") { retype(plain(e, NOT_REACHED)); return; }
          const why = plain(e, "Claude did not take that code.").replace(/ Start again( and use the newest page)?\.$/, "");
          signIn("claude", `${why} Press Open Claude for a new code.`);
        },
      );
    }

    function saveKey(text: string): void {
      const key = text.trim();
      if (busy || !key) return;
      const input = addKey({ key, idempotencyKey: newKey() }) as { providerKey: string };
      const retype = (line: string): void => {
        busy = false;
        err = line;
        drawUnder();
        focus("[data-k=key]");
      };
      if (!input.providerKey) { retype("Vyre does not know this kind of key. Press Later and add it in Settings."); return; }
      busy = true;
      err = "";
      drawUnder();
      const r = run;
      call!("providers.add", input).then(
        () => { if (alive(r)) finish(); },
        // never the server's words here: they could repeat the key
        () => { if (alive(r)) retype("Could not save this key. Check it and try again."); },
      );
    }

    const on = (el: StepCtx["floor"], type: string, f: (e: Ev) => void): void =>
      el.addEventListener(type, ((e: Ev) => { if (!finished) f(e); }) as unknown as EventListener, { signal: c.signal });

    on(c.floor, "click", (e) => {
      const b = e.target.closest?.("[data-a=ai]");
      const k = CHOICES.find((x) => x === b?.dataset?.k);
      if (k) choose(k);
    });
    on(c.under, "click", (e) => {
      const b = e.target.closest?.("[data-a]"), a = b?.dataset?.a;
      if (a === "later") { stop(); c.later(); }
      else if (a === "use") useLocal();
      else if (a === "other" && chosen) signIn(chosen);
      else if (a === "back") { stop(); chosen = null; view = "pick"; drawFloor(); drawUnder(); }
      else if (a === "open" && b) {
        // changed in place: a link taken out of the page during its own click does not open
        opened = true;
        b.textContent = chosen === "claude" ? "Opened" : "Waiting for you there";
        if (chosen === "claude") focus("[data-k=code]");
      }
    });
    on(c.under, "input", (e) => {
      if (e.inputType !== "insertFromPaste") return;
      if (e.target.dataset?.k === "code") sendCode(e.target.value ?? "");
      else if (e.target.dataset?.k === "key") saveKey(e.target.value ?? "");
    });
    on(c.under, "change", (e) => { if (e.target.dataset?.k === "code") sendCode(e.target.value ?? ""); });
    on(c.under, "keydown", (e) => {
      const k = e.target.dataset?.k;
      if (e.key !== "Enter" || e.isComposing || (k !== "code" && k !== "key")) return;
      e.preventDefault?.();
      if (k === "code") sendCode(e.target.value ?? "", true);
      else saveKey(e.target.value ?? "");
    });

    c.head(`${name} is asleep.`, "It needs an AI to think with.");
    c.who("resting");
    drawFloor();
    drawUnder();
    const r = run;
    call("providers.local_signins", {}).then(
      (x) => {
        if (finished || c.signal.aborted) return;
        const has = x as { claudeCode?: unknown; codex?: unknown; grokSignIn?: unknown } | null;
        noGrok = has?.grokSignIn === false;
        found.claude = !!has?.claudeCode;
        found.gpt = !!has?.codex;
        drawFloor();
        // Grok was pressed before the answer: its sign-in cannot run here, so the key box takes its place
        if (noGrok && chosen === "grok" && view === "sign") { signIn("grok"); return; }
        // a sign-in already under way is not drawn over
        if (r === run) drawUnder();
      },
      // none known: every choice signs in
      () => undefined,
    );
  },
};
