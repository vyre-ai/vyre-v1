// Calling a number: a small card in the lower corner on a computer, a sheet from the bottom on a phone. The call itself (the audio device, the server's record of it) is the host's;
// this draws what the controller says and presses its buttons. It also comes up on its own when a call comes in.
import type { PhoneController, PhoneState } from "../../Softphone/index.tsx";

export interface DialNumber {
  id: string;
  num: string;
  label: string;
}

export interface DialDeps {
  /** Null while this Space has no calling set up (no audio device). */
  controller: PhoneController | null;
  /** The numbers a call may be made from. */
  numbers(): Promise<readonly DialNumber[]>;
  from(id: string): void;
  /** How a number reads: `+1 415 555 0132`. */
  pretty(n: string): string;
}

export interface Dialer {
  open(): void;
  /** Says one line on the card, opening it if it is shut. */
  tell(note: string): void;
  destroy(): void;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

const E = (s: string): string => s.replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));

const clock = (secs: number): string => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

/** What was typed, without the spaces and brackets people put in a number. */
export const toDial = (typed: string): string => typed.replace(/[\s().-]/g, "");

interface View {
  typed: string;
  numbers: readonly DialNumber[] | null;
  fromId: string;
  pad: boolean;
  note: string;
}

export function dialHtml(s: PhoneState | null, v: View, pretty: (n: string) => string): string {
  const head = (title: string, close: boolean): string =>
    `<div class="v2-dial-h"><b>${E(title)}</b>${close ? '<button class="v2-dial-x" data-d="close" aria-label="Close">×</button>' : ""}</div>`;
  const note = v.note ? `<p class="v2-dial-n" role="status">${E(v.note)}</p>` : "";
  const keys = (what: string): string => `<div class="v2-dial-k">${KEYS.map((k) => `<button data-d="${what}" data-k="${k}">${k}</button>`).join("")}</div>`;
  const phase = s?.phase ?? "idle";
  if (phase === "incoming" && s)
    return `${head("Incoming call", false)}<p class="v2-dial-who">${E(pretty(s.peer))}</p>${note}<div class="v2-dial-b"><button class="go" data-d="answer">Answer</button><button class="end" data-d="decline">Hang up</button></div>`;
  if ((phase === "calling" || phase === "live" || phase === "held") && s) {
    const on = phase !== "calling";
    const btn = (what: string, label: string, pressed: boolean): string => `<button data-d="${what}" aria-pressed="${pressed}">${label}</button>`;
    return `${head(phase === "calling" ? "Calling" : phase === "held" ? "On hold" : "On a call", false)}
      <p class="v2-dial-who">${E(pretty(s.peer))}</p><p class="v2-dial-t">${on ? clock(s.secs) : "Ringing"}</p>
      ${s.recording ? '<p class="v2-dial-n">Recording. Tell the other person.</p>' : ""}${note}
      ${on ? `<div class="v2-dial-c">${btn("mute", "Mute", s.muted)}${btn("hold", "Hold", s.held)}${btn("record", "Record", s.recording)}${btn("pad", "Keypad", v.pad)}</div>` : ""}
      ${on && v.pad ? `${s.digits ? `<p class="v2-dial-t">${E(s.digits)}</p>` : ""}${keys("tone")}` : ""}
      <div class="v2-dial-b"><button class="end" data-d="hangup">Hang up</button></div>`;
  }
  if (phase === "ended" && s) {
    const failed = s.ended?.reason === "error";
    return `${head(failed ? "The call did not go through" : "Call ended", true)}<p class="v2-dial-who">${E(pretty(s.peer))}</p>
      <p class="v2-dial-t">${E(failed ? (s.error ?? "") : clock(s.secs))}</p><div class="v2-dial-b"><button class="go" data-d="again">Call again</button><button data-d="close">Close</button></div>`;
  }
  if (v.numbers === null) return `${head("Call a number", true)}<p class="v2-dial-t">One moment.</p>`;
  if (v.numbers.length === 0) return `${head("Call a number", true)}<p class="v2-dial-n">Calls are not set up yet. Add a phone number under Phone numbers in Settings.</p>`;
  if (s === null) return `${head("Call a number", true)}<p class="v2-dial-n">Calls are not ready yet. Close this and try again in a moment.</p>`;
  const one = v.numbers.length === 1 ? v.numbers[0] : undefined;
  const from = one
    ? `<p class="v2-dial-t">From ${E(one.num)}</p>`
    : `<label class="v2-dial-f">From <select data-d="from">${v.numbers.map((n) => `<option value="${E(n.id)}"${n.id === v.fromId ? " selected" : ""}>${E(n.label)} ${E(n.num)}</option>`).join("")}</select></label>`;
  return `${head("Call a number", true)}${from}
    <input class="v2-dial-in" data-d="typed" type="tel" inputmode="tel" autocomplete="off" placeholder="Number, with country code" aria-label="Number" value="${E(v.typed)}">
    ${keys("type")}${note}<div class="v2-dial-b"><button class="go" data-d="call">Call</button></div>`;
}

export function mountDialer(on: HTMLElement, theme: () => string, d: DialDeps): Dialer {
  const doc = on.ownerDocument;
  const box = doc.createElement("div");
  box.className = "v2 v2-dialer";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Call");
  on.append(box);
  const c = d.controller;
  const v: View = { typed: "", numbers: null, fromId: "", pad: false, note: "" };

  const draw = (): void => {
    if (box.hidden) return;
    const typing = doc.activeElement?.getAttribute("data-d") === "typed" && box.contains(doc.activeElement);
    box.dataset["theme"] = theme();
    box.innerHTML = dialHtml(c ? c.state() : null, v, d.pretty); // standard-ok: dialHtml wraps every value from data in esc(), tested with a hostile number in dialer.test.ts
    if (typing) box.querySelector<HTMLInputElement>("[data-d=typed]")?.focus();
  };
  const show = (): void => {
    box.hidden = false;
    draw();
  };
  const close = (): void => {
    const phase = c?.state().phase;
    // a call that is on keeps its card: there is no other place to hang it up from
    if (phase === "calling" || phase === "incoming" || phase === "live" || phase === "held") return;
    box.hidden = true;
    v.note = "";
    if (phase === "ended") c?.dispatch({ type: "dismiss" });
  };
  const failed = (e: unknown): void => {
    v.note = e instanceof Error ? e.message : "That did not work. Try again.";
    draw();
  };
  const call = (to: string): void => {
    if (!c) return;
    if (!/^\+?\d{3,}$/.test(to)) {
      v.note = "Type the number first.";
      return draw();
    }
    v.note = "";
    v.pad = false;
    void c.dial(to).catch(failed);
  };

  const press = (e: Event): void => {
    const el = (e.target as Element).closest<HTMLElement>("[data-d]");
    if (!el || el.tagName !== "BUTTON") return;
    const what = el.dataset["d"];
    const k = el.dataset["k"] ?? "";
    v.note = "";
    if (what === "close") return close();
    if (what === "type") {
      v.typed += k;
      return draw();
    }
    if (what === "pad") {
      v.pad = !v.pad;
      return draw();
    }
    if (!c) return;
    if (what === "call") call(toDial(v.typed));
    else if (what === "again") {
      const to = toDial(c.state().peer);
      c.dispatch({ type: "dismiss" });
      call(to);
    } else if (what === "answer") c.answer();
    else if (what === "decline") c.decline();
    else if (what === "hangup") c.hangup();
    else if (what === "mute") c.mute();
    else if (what === "hold") void c.hold().catch(failed);
    else if (what === "record") void c.record().catch(failed);
    else if (what === "tone") c.sendDigit(k);
  };
  const typed = (e: Event): void => {
    const el = e.target as HTMLInputElement;
    if (el.dataset["d"] === "typed") v.typed = el.value;
    else if (el.dataset["d"] === "from") d.from((v.fromId = el.value));
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && (e.target as HTMLElement).dataset["d"] === "typed") call(toDial(v.typed));
  };
  box.addEventListener("click", press);
  box.addEventListener("input", typed);
  box.addEventListener("keydown", key);
  const off = c?.subscribe((s) => {
    if (s.phase === "incoming") show();
    else draw();
    if (s.phase === "idle") v.pad = false;
  });

  return {
    open() {
      v.note = "";
      show();
      box.querySelector<HTMLInputElement>("[data-d=typed]")?.focus();
      // asked every time: a number added a minute ago is there
      void d.numbers().then(
        (n) => {
          v.numbers = n;
          if (!n.some((x) => x.id === v.fromId)) d.from((v.fromId = n[0]?.id ?? ""));
          draw();
          box.querySelector<HTMLInputElement>("[data-d=typed]")?.focus();
        },
        (e: unknown) => {
          v.numbers = [];
          failed(e);
        },
      );
    },
    tell(note) {
      v.note = note;
      show();
    },
    destroy() {
      off?.();
      box.remove();
    },
  };
}
