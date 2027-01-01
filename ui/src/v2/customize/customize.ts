// "Customize": a bar at the bottom of the screen you are already on. A press marks a part of the screen instead of using it, and what is typed goes to your agent
// with the screen's name and the marked part's words. Nothing is changed here: the agent answers in its chat.
import type { App } from "../shell/app.ts";
import { addHtml } from "../shell/dom.ts";
import { ic } from "../shell/util.ts";

const EMPTY = "Change anything. Press it, or say it.";
const VAULT = "Nothing is sent from the Vault, so a key cannot reach an agent.";
/* what counts as one part of a screen; a press on anything else marks the very thing pressed */
const PART = "button,a,li,tr,h1,h2,h3,h4,p,label,input,textarea,select,section,header,nav,article:not(.sg-pane),[role]:not([role=presentation]),[data-act],[data-a]";
/* the frame itself is not a part */
const FRAME = ".v2-shell,.sg,.sg-stage,.sg-panes,.sg-pane,.sg-floor,.fl-in";
const HELD = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "dragstart", "submit"];

interface Mark {
  el: Element;
  words: string;
  screen: string;
  vault: boolean;
}
const open = new WeakMap<App, () => void>();

/** The words a person sees on a part. A field's typed value is never read: it may be private. */
export function partWords(el: Element): string {
  const field = el.matches("input,textarea,select");
  const seen = el.getAttribute("aria-label") || (field ? el.getAttribute("placeholder") : (el as HTMLElement).innerText) || el.getAttribute("title") || el.getAttribute("alt") || "";
  const one = seen.replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 77).trim()}...` : one;
}

/** The sentence the agent gets. */
export const message = (screen: string, words: string | null, text: string): string =>
  `About the ${screen} screen${words === null ? "" : words ? `, the part that reads "${words}"` : ", a part with no words on it"}: ${text}`;

/** The screen a part is on, or the one in front when nothing is marked. */
function screenOf(app: App, el?: Element): { screen: string; vault: boolean } {
  const st = app.S.stage;
  const inside = el ? [...app.live.values()].find((l) => l.article.contains(el))?.pane : undefined;
  const p = inside ?? (st.wallOver || st.focus == null ? undefined : st.panes[st.focus]);
  const beside = !st.wallOver && st.panes.some((x) => x.surface === "vault");
  return { screen: p?.title ?? "Home", vault: p?.surface === "vault" || (!el && beside) };
}

export function closeCustomize(app: App): void {
  open.get(app)?.();
}

export function openCustomize(app: App): void {
  app.closeLayers();
  app.renderTop();
  app.renderLayers();
  const there = app.sg.querySelector<HTMLInputElement>(".x7-cz input");
  if (there) return there.focus();
  addHtml(
    app.sg,
    "beforeend",
    `<div class="x7-cz" role="group" aria-label="Customize"><p class="x7-cz-note" role="status" hidden></p><div class="x7-cz-bar"><button type="button" data-cz="settings" aria-label="Settings" title="Settings">${ic("queue")}</button>` +
      `<input type="text" placeholder="${EMPTY}" aria-label="Customize" autocomplete="off"><button type="button" data-cz="send" aria-label="Send" title="Send">${ic("up")}</button>` +
      `<button type="button" data-cz="close" aria-label="Close" title="Close">${ic("close")}</button></div></div>`,
  );
  const bar = app.sg.querySelector<HTMLElement>(".x7-cz")!;
  const input = bar.querySelector("input")!;
  const note = bar.querySelector<HTMLElement>(".x7-cz-note")!;
  let mark: Mark | null = null;
  app.sg.classList.add("x7-czon");

  const unmark = (): void => {
    mark?.el.classList.remove("x7-cz-mark");
    mark = null;
    input.placeholder = EMPTY;
  };
  const press = (t: Element): void => {
    const near = t.closest(PART);
    const el = near && !near.matches(FRAME) ? near : t;
    const again = mark?.el === el;
    unmark();
    note.hidden = true;
    if (again || el.matches(FRAME)) return;
    const at = screenOf(app, el);
    mark = { el, ...at, words: at.vault ? "" : partWords(el) };
    el.classList.add("x7-cz-mark");
    input.placeholder = mark.words ? `Change "${mark.words}". Say how.` : "Change this part. Say how.";
  };
  const send = (): void => {
    const text = input.value.trim();
    if (!text) return input.focus();
    const at = mark ?? screenOf(app);
    if (at.vault) {
      note.textContent = VAULT;
      note.hidden = false;
      return;
    }
    const said = message(at.screen, mark ? mark.words : null, text);
    close();
    void app.ask(said, undefined, { own: true });
  };

  const held = (e: Event): void => {
    const t = e.target as Element;
    if (!app.root.contains(t) || bar.contains(t)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === "click") press(t);
  };
  const keys = (e: KeyboardEvent): void => {
    const t = e.target as Element;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return close();
    }
    /* a shortcut that goes somewhere puts the bar away first */
    if (e.metaKey || e.ctrlKey) return /^[k\[\]1-9]$/i.test(e.key) ? close() : undefined;
    if (e.key === "Tab") return;
    if (bar.contains(t)) {
      if (t === input && e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        send();
      }
      return;
    }
    /* Enter or Space on a focused button still presses it, and that press marks it */
    if ((e.key === "Enter" || e.key === " ") && t.matches("button,a")) return e.stopImmediatePropagation();
    if (app.root.contains(t) || t === document.body) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  function close(): void {
    for (const type of HELD) window.removeEventListener(type, held, true);
    window.removeEventListener("keydown", keys, true);
    unmark();
    bar.remove();
    app.sg.classList.remove("x7-czon");
    open.delete(app);
  }
  bar.addEventListener("click", (e) => {
    const what = (e.target as Element).closest<HTMLElement>("[data-cz]")?.dataset["cz"];
    if (what === "close") return close();
    if (what === "send") return send();
    if (what === "settings") {
      close();
      void app.go({ kind: "settings" });
    }
  });
  for (const type of HELD) window.addEventListener(type, held, true);
  window.addEventListener("keydown", keys, true);
  open.set(app, close);
  input.focus();
}
