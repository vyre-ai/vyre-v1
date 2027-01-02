// The place a person signs in: the agent's browser or terminal, live, at the side (the whole screen when narrow). It stands on the page itself, outside the chat's redraws, so the picture and the
// keyboard stay. What is typed here goes down the computer's own line and nowhere else: not into the chat, not to the agent.
import type { SurfaceData } from "../surface.ts";
import { addressOf } from "./signin-address.ts";
import { createLiveView } from "../work/liveview.ts";
import { followTerm } from "../work/term-feed.ts";
import type { Signin } from "./queries.ts";
import { handBack, takeOver } from "./signin.ts";

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, text: string, press: () => void): HTMLButtonElement => {
  const b = make("button", cls, text);
  b.type = "button";
  b.addEventListener("click", press);
  return b;
};
const sentence = (e: unknown): string => (e as { sentence?: string } | null)?.sentence ?? "That did not work.";

export interface SigninPanel {
  /** Close without an answer. Resolves when the computer is handed back. */
  close(): Promise<void>;
  isOpen(): boolean;
  focus(): void;
}

/** `after`: an earlier panel is still handing a computer back; the take-over waits for that, or the late give-back would take it from this one. */
export function openSigninPanel(o: { data: SurfaceData; signin: Signin; at: { thread: string; block: string }; after?: Promise<void> | undefined; ended(): void }): SigninPanel {
  const sg = o.signin;
  const term = sg.surface === "terminal";
  // never the agent's words: what is open is read from the browser and shown under this
  const name = term ? "Terminal" : "Browser";
  const root = make("div", "v2 v2-signin");
  root.setAttribute("role", "dialog");
  root.setAttribute("data-closes", "");
  root.setAttribute("aria-label", name);
  const body = make("div", "si-body");
  const note = make("p", "si-note", "Opening");
  note.setAttribute("role", "status");
  let gone = false;
  let taken = false;
  let taking: Promise<void> = Promise.resolve();
  let ending: Promise<void> | null = null;
  let lease: { lease: string; nextSeq: number } | null = null;
  let off: (() => void) | null = null;
  let keys: ReturnType<typeof createLiveView> | null = null;
  const say = (text: string): void => {
    note.textContent = text;
    note.hidden = !text;
  };
  const drop = (): void => {
    gone = true;
    off?.();
    root.remove();
  };
  /** Close without an answer: the computer goes back, the card stays. */
  const close = (): Promise<void> => {
    if (ending) return ending;
    drop();
    // a take-over still on its way is waited for, then handed back
    ending = taking.then(() => (taken ? handBack(o.data, sg, o.at) : undefined));
    return ending;
  };
  const done = button("si-done", "Done", () => {
    done.disabled = true;
    say("");
    // controls that are no longer ours are not handed back: they may be another person's now
    const back = handBack(o.data, sg, o.at, sg.look ? undefined : "done", taken);
    ending = back.then(
      () => {
        drop();
        o.ended();
      },
      () => {
        done.disabled = false;
        ending = null;
        // the controls may be given back already: the typing part closes and says so, Done can be tried again
        lost("Your answer was not saved. Press Done to try again.");
      },
    );
  });
  done.disabled = true;
  const x = button("si-x", "×", () => void close());
  const again = button("si-again", "Take over again", () => take());
  again.hidden = true;
  x.setAttribute("aria-label", "Close");
  x.setAttribute("data-shut", "");
  const kb = button("si-kb", "Keyboard", () => keys?.keyboard());
  const head = make("div", "si-head");
  head.append(make("b", "si-name", name), ...(term ? [] : [kb]), done, x);
  const at = make("p", "si-at");
  const warn = make("p", "si-warn");
  warn.setAttribute("role", "alert");
  at.hidden = warn.hidden = true;
  const where = (url: string): void => {
    const a = addressOf(url, sg.site ?? "");
    at.replaceChildren(make("b", "", a.host), make("span", "", a.rest));
    at.hidden = false;
    warn.textContent = a.warn;
    warn.hidden = !a.warn;
    warn.classList.toggle("other", a.other);
  };
  /** The controls are gone: it is said, and nothing typed here goes anywhere until they are taken again. */
  const lost = (why: string): void => {
    taken = false;
    off?.();
    off = null;
    keys = null;
    body.replaceChildren();
    say(`You do not have the controls. ${why}`);
    again.hidden = false;
  };
  root.append(head, at, warn, note, again, body);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") void close();
  });
  document.body.append(root);

  const browser = (): void => {
    const view = createLiveView({ control: true, tab: true, page: (p) => where(p.url), stream: (_c, on) => o.data.stream("room.signin.frames", { agentId: sg.agentId }, on), note: (text, gone) => (gone ? lost(text) : say(text)) });
    keys = view;
    body.append(view.el);
    off = () => view.dispose();
    view.el.focus({ preventScroll: true });
  };
  const terminal = (): void => {
    const screen = make("pre", "si-term");
    const form = make("form", "si-line");
    const box = make("input", "si-in");
    box.autocomplete = "off";
    box.spellcheck = false;
    box.setAttribute("autocapitalize", "off");
    box.setAttribute("aria-label", "Type in the terminal");
    box.placeholder = "Type here, then press Enter";
    form.append(box);
    // whether the line may be shown, as the server last said it (undefined: it has not said, as after a dropped line); `secret`: what is in the box was typed at a hidden question
    let hidden: boolean | undefined;
    let secret = false;
    // the question ended under their fingers: the Enter they were about to press sends nothing
    let over = false;
    box.addEventListener("input", () => {
      secret = secret || hidden !== false;
      over = false;
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      // a password waits until the server says the question is still there: otherwise it could land on the command line
      if (secret && hidden !== true) return say("Not sent yet. The terminal is reconnecting.");
      secret = false;
      const line = box.value;
      if (over && !line) return void (over = false);
      box.value = "";
      // one after another, each numbered: the server types them only while this take-over holds
      sending = sending.then(async () => {
        if (!lease || !taken) return;
        const seq = lease.nextSeq++;
        await o.data.act("room.signin.input", { terminalId: sg.terminalId, lease: lease.lease, seq, line }).then(
          () => say(""),
          (err: unknown) => lost(sentence(err)),
        );
      });
    });
    let sending = Promise.resolve();
    body.append(screen, form);
    const feed: SurfaceData = {
      ...o.data,
      watch: (_q, input, on) => o.data.watch("room.signin.term", input, on),
      stream: (_n, input, on) => o.data.stream("room.signin.term.live", input, on),
    };
    off = followTerm(feed, { project: "", term: sg.terminalId ?? "" }, (v) => {
      const end = screen.scrollTop + screen.clientHeight >= screen.scrollHeight - 4;
      screen.textContent = v.lines.map((l) => l[1]).join("\n");
      // only a server that says the line may be shown shows it: a dropped line says nothing
      hidden = v.hidden;
      // the password question ended while somebody typed: what they typed is thrown away, never shown and never sent
      if (hidden === false && secret && box.value) {
        box.value = "";
        over = true;
        say("The password question is over. Nothing was sent.");
      }
      if (hidden === false) secret = false;
      box.type = hidden === false ? "text" : "password";
      if (end) screen.scrollTop = screen.scrollHeight;
    });
    box.focus({ preventScroll: true });
  };

  const take = (): void => {
    again.hidden = true;
    say("Opening");
    taking = (o.after ?? Promise.resolve())
      .then(() => (gone ? undefined : takeOver(o.data, sg).then((l) => void ((lease = l), (taken = true)))))
      .then(
        () => {
          if (gone) return;
          done.disabled = false;
          say("");
          if (term) terminal();
          else browser();
        },
        (e: unknown) => say(sentence(e)),
      );
  };
  take();
  return { close, isOpen: () => !gone, focus: () => void (body.querySelector<HTMLElement>(".w-live, .si-in") ?? root).focus({ preventScroll: true }) };
}
