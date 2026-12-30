// One sign-in, used by the welcome steps and by Settings, AI accounts: a row of providers, and under it one big button that says the next step.
// A code, a key or an address is used where it is typed, and goes nowhere else: it is never drawn, and the server's words about a key are never shown.
// The Claude calls are the ones the app's own flow makes (apps/app/src/ai-signin/flow.ts). ui may not import apps, so the two small checks below are its copies.
import { esc as E } from "../start/esc.ts";
import { newKey } from "../outbox.ts";
import { NOT_REACHED, codeOf, lost, pastedCode, plain, refused, safeLink } from "./replies.ts";
import type { SignInHost } from "./host.ts";
import { FIRST, ICONS, MORE, PROVIDERS, madeBy, type ProviderId } from "./providers.ts";

type Target = { dataset?: Record<string, string>; value?: string; textContent?: string | null; select?(): void; closest?(s: string): Target | null };
type Ev = { target: Target; key?: string; inputType?: string; isComposing?: boolean; preventDefault?(): void };
type Flow = { flowId: string; url: string };

export function signIn(h: SignInHost): { pick(): void } {
  for (const el of [h.row, h.body]) el.classList.add("v2-aisignin"); // signin.css reaches only inside these
  let more = false, chosen: ProviderId | null = null, found = false;
  /** Claude: the sign-in found on this computer is offered before the code. */
  let useFound = false;
  let flow: Flow | null = null;
  let err = "";
  let busy = false, opened = false, dead = false, needAddress = false, finished = false;
  /** The key the address was asked for. Another one is read afresh. */
  let asked = "";
  // every answer belongs to the run it was asked in; an older run's answer is dropped
  let run = 0;
  const alive = (r: number): boolean => r === run && !finished && !h.signal.aborted;
  function stop(): void {
    run++;
    flow = null;
    err = "";
    busy = opened = dead = needAddress = false;
    asked = "";
  }
  h.signal.addEventListener("abort", stop);

  const claudePlan = (): boolean => chosen === "claude" && !h.company();

  function sub(k: ProviderId): string {
    if (k === "claude") return h.company() ? "With a key" : found ? `On ${h.home}` : "Sign in";
    if (k === "ollama" || k === "lmstudio") return `On ${h.home}`;
    return k === "key" ? "Paste it" : "With a key";
  }
  function drawRow(): void {
    const tile = (k: ProviderId | "more", name: string, under: string): string => {
      const dim = chosen && chosen !== k ? " si-dim" : "";
      return `<button type="button" class="si-p${dim}" data-si="provider" data-k="${k}" aria-pressed="${chosen === k}"><i>${ICONS[k]}</i><span class="si-n">${name}<span>${E(under)}</span></span></button>`;
    };
    const tiles = (more ? MORE : FIRST).map((k) => tile(k, PROVIDERS[k].name, sub(k)));
    if (!more) tiles.push(tile("more", "More", "Four others"));
    h.row.innerHTML = tiles.join(""); // standard-ok: fixed words and drawings; where Vyre runs is escaped
  }

  const go = (words: string, off = false): string => `<button type="button" class="go si-go" data-si="go"${off ? " disabled" : ""}>${words}</button>`;
  const link = (url: string, words: string): string => `<a class="go si-go" data-si="open" target="_blank" rel="noopener noreferrer" href="${E(url)}">${words}</a>`;
  const field = (k: "key" | "code" | "address", label: string, off: boolean): string =>
    `<input class="si-f" data-k="${k}"${k === "key" ? ' type="password"' : ""} placeholder="${label}" aria-label="${label}" autocomplete="off" autocapitalize="none" spellcheck="false"${off ? " disabled" : ""}>`;

  const everyone = (): string => (h.company() && h.shared ? ` ${E(h.shared)}` : "");

  /** A key provider’s one button. With something in the field it saves it, whether or not their page was opened. */
  function keyButton(k: ProviderId, typed: boolean): string {
    const p = PROVIDERS[k];
    if (busy) return go("Checking", true);
    if (needAddress) return go("Use this key");
    if (typed) return go("Save the key");
    return opened || k === "key" ? go("Paste the key") : link(p.keys!, `Open ${p.maker}`);
  }

  /** The field, the one button, and the sentence under it. */
  function step(k: ProviderId): [string, string] {
    const p = PROVIDERS[k];
    if (k === "claude" && useFound) return [go(`Use ${p.name}`, busy), `Claude Code is signed in on ${E(h.home)} already.<br><button type="button" class="lk" data-si="another">Another account</button>`];
    if (claudePlan()) {
      if (!opened) {
        return [flow ? link(flow.url, "Open Claude") : go(dead ? "Try again" : "Open Claude", !dead), dead ? "" : "You sign in on Claude\u2019s own page. It gives you a code."];
      }
      return [field("code", "The code from Claude", busy || dead) + (dead ? go("Try again") : go(busy ? "Checking" : "Paste the code", busy)), "Copy the code on Claude\u2019s page, come back, and paste it here."];
    }
    if (p.address) {
      return [go(busy ? "Looking" : err ? "Look again" : `Use ${p.name}`, busy), `It runs on ${E(h.home)}. Nothing you ask leaves it.`];
    }
    const keeper = h.company() ? "the company\u2019s" : "your";
    const kept = `It is kept in ${keeper} Vault.`;
    if (k === "key") {
      const address = needAddress ? field("address", "Its address, https://", busy) : "";
      return [field("key", "A key, or a model\u2019s address", busy) + address + keyButton(k, !!value("key").trim()),
        needAddress ? "Vyre does not know this kind of key. Paste the address your provider gives with it." : kept + everyone()];
    }
    const pays = k === "claude" ? "A Claude plan is for one person. A key works for everybody." : k === "gemini" ? "A key is separate from a Gemini plan." : k === "openrouter" ? "A key is paid by use." : `A ${p.name} plan can\u2019t be used here yet. A key is paid by use.`;
    return [field("key", `${p.maker} key`, busy) + keyButton(k, !!value("key").trim()), (opened ? `Make a key there and copy it. ${kept}` : pays) + everyone()];
  }

  function draw(extra = ""): void {
    let html: string;
    if (!chosen) {
      const back = more ? '<button type="button" class="lk" data-si="less">Back</button>' : "";
      html = `<p class="si-h">${E(h.line(found))}</p><div class="si-b">${back}${h.foot(false)}</div>`;
    } else {
      const [top, hint] = step(chosen);
      const alert = err ? `<p class="si-h si-err" role="alert">${E(err)}${extra}</p>` : "";
      html = `${top}${alert || (hint ? `<p class="si-h">${hint}</p>` : "")}<div class="si-b"><button type="button" class="lk" data-si="back">Back</button>${h.foot(true)}</div>`;
    }
    const typed = (["key", "address"] as const).map((k) => [k, value(k)] as const);
    h.body.innerHTML = `<div class="si">${html}</div>`; // standard-ok: the server's words and address are escaped; a typed code or key is never drawn
    for (const [k, v] of typed) {
      const box = v ? (h.body.querySelector(`[data-k=${k}]`) as unknown as { value: string } | null) : null;
      if (box) box.value = v;
    }
  }
  const focus = (sel: string): void => {
    (h.body.querySelector(sel) as unknown as { focus?(): void } | null)?.focus?.();
  };

  function finish(): void {
    if (finished) return;
    stop();
    finished = true;
    h.done();
  }
  /** Stays on this step and says why. */
  function say(line: string, at: string, extra = ""): void {
    busy = false;
    err = line;
    draw(extra);
    focus(at);
  }

  /** Claude: asks for the page to open. */
  function start(): void {
    const r = run;
    h.call("providers.subscription_start", { providerKey: "claude-code", idempotencyKey: newKey() }).then(
      (out) => {
        if (!alive(r)) return;
        const x = out as { flowId: string; url?: unknown };
        const url = safeLink(x.url);
        if (url) { flow = { flowId: x.flowId, url }; draw(); focus("[data-si=open]"); return; }
        dead = true;
        say("The sign-in page could not be opened.", "[data-si=go]");
      },
      (e: unknown) => {
        if (!alive(r)) return;
        dead = true;
        say(plain(e, "The sign-in could not start. Check the connection and try again."), "[data-si=go]");
      },
    );
  }

  function pick(k: ProviderId | null): void {
    stop();
    h.body.innerHTML = ""; // standard-ok: emptied, so nothing typed is carried to the next provider
    chosen = k;
    useFound = k === "claude" && found && !h.company();
    drawRow();
    draw();
    if (!k) return;
    if (claudePlan() && !useFound) start();
    else focus("[data-k=key]");
  }

  /** The Claude sign-in found on this computer, in one press. */
  function takeFound(): void {
    if (busy) return;
    busy = true;
    err = "";
    draw();
    const r = run;
    const failed = (e: unknown): void => { if (alive(r)) say(lost(e) ? NOT_REACHED : plain(e, "The sign-in did not finish."), "[data-si=go]"); };
    h.call("providers.subscription_start", { providerKey: "claude-code", idempotencyKey: newKey(), local: true }).then(
      (out) => {
        if (!alive(r)) return;
        h.call("providers.subscription_complete", { flowId: (out as { flowId: string }).flowId }).then(
          (done) => { if (!alive(r)) return; if ((done as { provider?: unknown } | null)?.provider) finish(); else say("The sign-in did not finish.", "[data-si=go]"); },
          failed,
        );
      },
      failed,
    );
  }

  function sendCode(text: string, asked = false): void {
    const code = pastedCode(text);
    if (busy || !flow || dead) return;
    const again = (line: string): void => say(line, "[data-k=code]");
    if (!code) { if (asked) again(text.trim() ? "That does not look like a code. Paste it again." : "Paste the code first."); return; }
    busy = true;
    err = "";
    draw();
    const r = run;
    h.call("providers.subscription_complete", { flowId: flow.flowId, code }).then(
      (out) => { if (!alive(r)) return; if ((out as { provider?: unknown } | null)?.provider) finish(); else again("Still waiting. Check the code and paste it again."); },
      (e: unknown) => {
        if (!alive(r)) return;
        // a code that never arrived can be sent again; after any other refusal the server has dropped the sign-in, so a new one starts
        if (lost(e)) { again(NOT_REACHED); return; }
        if (codeOf(e) === "provider.network") { again(plain(e, NOT_REACHED)); return; }
        const why = plain(e, "Claude did not take that code.").replace(/ Start again( and use the newest page)?\.$/, "");
        pick("claude");
        err = `${why} Press Open Claude for a new code.`;
        draw();
      },
    );
  }

  function saveKey(text: string): void {
    const apiKey = text.trim();
    const k = chosen;
    if (busy || !k || !apiKey) return;
    if (k === "key" && /^https?:\/\//i.test(apiKey)) { atAddress(apiKey); return; }
    const hit = madeBy(apiKey);
    const p = PROVIDERS[k];
    if (k !== "key" && hit && hit.id !== k) {
      const other = ` <button type="button" class="lk" data-si="take">${hit.id === "key" ? "Use it anyway" : `Use it for ${PROVIDERS[hit.id].name}`}</button>`;
      say(`That is a key from ${hit.maker}, not ${p.maker}.`, "[data-k=key]", other);
      return;
    }
    const providerKey = k === "key" ? (hit && hit.id !== "key" ? PROVIDERS[hit.id].key : "") : p.key;
    if (!providerKey) {
      // a provider Vyre does not know: its address is asked for, and the key is typed again beside it
      needAddress = true;
      asked = apiKey;
      err = "";
      draw();
      const box = h.body.querySelector("[data-k=key]") as unknown as { value: string } | null;
      if (box) box.value = apiKey;
      focus("[data-k=address]");
      return;
    }
    const who = k === "key" ? hit!.maker : p.maker;
    busy = true;
    err = "";
    draw();
    const r = run;
    const sent = h.company()
      ? h.call("providers.space_key.set", { providerKey, apiKey, idempotencyKey: newKey() })
      : h.call("providers.add", { providerKey, connection: "api_key", apiKey, scope: "mine", idempotencyKey: newKey() });
    sent.then(
      () => { if (alive(r)) finish(); },
      (e: unknown) => {
        if (!alive(r)) return;
        // many makers' keys start like OpenAI's: refused there, one pasted under "Your key" may be theirs
        if (k === "key" && providerKey === "openai" && codeOf(e) === "provider.auth_failed") {
          needAddress = true;
          asked = apiKey;
          say("OpenAI did not accept that key. If it is from another provider, paste its address.", "[data-k=address]");
        } else say(refused(e, who), "[data-k=key]");
      },
    );
  }

  /** A key pasted under the wrong provider goes in as it is, under "Your key". */
  function take(): void {
    const apiKey = value("key");
    more = true;
    pick("key");
    saveKey(apiKey);
  }

  /** Saves an account that has no vendor to check the key, then asks whether it answers. One that does not is taken out again, so nothing is called connected that is not. */
  function addAndTry(add: () => Promise<unknown>, silent: string, refusedLine: (e: unknown) => string, at: string): void {
    busy = true;
    err = "";
    draw();
    const r = run;
    add().then(
      (out) => {
        const id = (out as { provider?: { id?: string } } | null)?.provider?.id;
        if (!id) { if (alive(r)) say(silent, at); return; }
        const drop = (): void => {
          h.call("providers.remove", { providerId: id }).then(
            () => { if (alive(r)) say(silent, at); },
            () => { if (alive(r)) say(`${silent} The account is still listed in AI accounts: remove it there.`, at); },
          );
        };
        h.call("providers.test", { providerId: id }).then(
          (t) => { if ((t as { ok?: boolean } | null)?.ok) { if (alive(r)) finish(); } else drop(); },
          drop,
        );
      },
      (e: unknown) => { if (alive(r)) say(refusedLine(e), at); },
    );
  }

  const scope = (): string => (h.company() ? "shared" : "mine");

  function local(k: ProviderId): void {
    const p = PROVIDERS[k];
    if (busy || !p.address) return;
    addAndTry(() => h.call("providers.add", { providerKey: "local", connection: "local_model", address: p.address, scope: scope(), idempotencyKey: newKey() }),
      `${p.name} isn\u2019t answering on ${h.home}. Start it there, then look again.`,
      (e) => (lost(e) ? NOT_REACHED
        // only the owner may point Vyre at something on the server itself
        : /loopback|private/.test((e as { message?: string } | null)?.message ?? "") ? `Only the owner of this Vyre can connect ${p.name} on ${h.home}.`
          : plain(e, `${p.name} could not be added.`)), "[data-si=go]");
  }

  /** A model or a gateway with no key, at the address a person gives. */
  function atAddress(address: string): void {
    addAndTry(() => h.call("providers.add", { providerKey: "local", connection: "local_model", address, scope: scope(), idempotencyKey: newKey() }),
      "Nothing answered at that address. Check it, and that the model is running.",
      (e) => (lost(e) ? NOT_REACHED : plain(e, "That address could not be added.")), "[data-k=key]");
  }

  function custom(text: string, address: string): void {
    const apiKey = text.trim(), url = address.trim();
    if (busy) return;
    let host = "";
    try { const u = new URL(url); if (u.protocol === "https:") host = u.hostname; } catch { host = ""; }
    if (!apiKey || !host) { say(apiKey ? "The address starts with https://" : "Paste the key first.", apiKey ? "[data-k=address]" : "[data-k=key]"); return; }
    addAndTry(() => h.call("providers.custom_add", { name: host.replace(/^api\./, ""), baseUrl: url, apiKey, scope: scope(), idempotencyKey: newKey() }),
      "Nothing answered with that key at that address. Check both.",
      (e) => refused(e, "The provider"), "[data-k=address]");
  }

  const value = (k: "key" | "code" | "address"): string => (h.body.querySelector(`[data-k=${k}]`) as unknown as { value?: string } | null)?.value ?? "";
  /** The one button. */
  function press(): void {
    if (!chosen) return;
    if (chosen === "claude" && useFound) takeFound();
    else if (claudePlan()) {
      if (dead) pick("claude");
      else if (value("code").trim()) sendCode(value("code"), true);
      else focus("[data-k=code]");
    } else if (PROVIDERS[chosen].address) local(chosen);
    else if (needAddress) submit();
    else if (value("key").trim()) saveKey(value("key"));
    else focus("[data-k=key]");
  }
  /** The key and the address. A different key with no address is read by its own first letters. */
  function submit(): void {
    const key = value("key").trim();
    if (needAddress && key && key !== asked && !value("address").trim()) { needAddress = false; saveKey(key); }
    else if (needAddress) custom(key, value("address"));
    else saveKey(key);
  }
  /** Their page is open: the next step is to bring back what it gave. */
  function wentThere(): void {
    opened = true;
    // after the click: a link taken out of the page during its own click does not open
    h.after(0, () => { draw(); focus(claudePlan() ? "[data-k=code]" : "[data-k=key]"); });
  }

  const on = (el: HTMLElement, type: string, f: (e: Ev) => void): void =>
    el.addEventListener(type, ((e: Ev) => { if (!finished) f(e); }) as unknown as EventListener, { signal: h.signal });
  function click(e: Ev): void {
    const b = e.target.closest?.("[data-si]"), a = b?.dataset?.si;
    if (a === "provider") {
      const k = b!.dataset!.k;
      if (k === "more") { more = true; pick(null); return; }
      const id = [...FIRST, ...MORE].find((x) => x === k);
      if (!id || (id === chosen && !dead)) return;
      more = MORE.includes(id);
      pick(id);
    } else if (a === "go") press();
    else if (a === "take") take();
    else if (a === "open") wentThere();
    else if (a === "another") { useFound = false; err = ""; draw(); start(); }
    else if (a === "back") pick(null);
    else if (a === "less") { more = false; pick(null); }
  }
  on(h.row, "click", click);
  on(h.body, "click", click);
  // a key or a code is one whole thing shown as dots: a paste takes the old one's place. An address may be typed partly, so only a refused one is replaced
  on(h.body, "paste", (e) => {
    const k = e.target.dataset?.k;
    if (k === "key" || k === "code" || (k === "address" && err)) e.target.select?.();
  });
  on(h.body, "input", (e) => {
    // typed, filled by a password manager or pasted: the button under the field follows what is in it
    if (e.target.dataset?.k === "key" && chosen && !claudePlan()) {
      const button = h.body.querySelector(".si-go") as unknown as { outerHTML: string } | null;
      if (button) button.outerHTML = keyButton(chosen, !!(e.target.value ?? "").trim()); // standard-ok: fixed words and our own links
    }
    if (e.inputType !== "insertFromPaste") return;
    if (e.target.dataset?.k === "code") sendCode(e.target.value ?? "");
    else if (e.target.dataset?.k === "key" && !needAddress) saveKey(e.target.value ?? "");
  });
  on(h.body, "keydown", (e) => {
    const k = e.target.dataset?.k;
    if (e.key !== "Enter" || e.isComposing || !k) return;
    e.preventDefault?.();
    if (k === "code") sendCode(e.target.value ?? "", true);
    else if (k === "key" && !needAddress) saveKey(e.target.value ?? "");
    else submit();
  });

  drawRow();
  draw();
  const r = run;
  h.call("providers.local_signins", {}).then(
    (x) => {
      if (finished || h.signal.aborted) return;
      found = !!(x as { claudeCode?: unknown } | null)?.claudeCode;
      drawRow();
      // a sign-in already under way is not drawn over
      if (r === run) draw();
    },
    // none known: it signs in
    () => undefined,
  );
  return { pick: () => pick(null) };
}
