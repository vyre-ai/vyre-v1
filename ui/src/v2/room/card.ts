// The chat's approval card on another screen. The screen leaves an empty `data-askcard="<message id>"` place; the card drawn into it is the room's own, with the same words and the same answers.
import { offerViews } from "./send-offer.ts";
import { face as drawFace, faceStack as drawStack } from "../faces/index.ts";
import type { SurfaceCtx } from "../surface.ts";
import { askNav } from "./ask-dock.ts";
import { createAsks } from "./asks.ts";
import type { Message, Person } from "./queries.ts";
import { atEnd } from "./atend.ts";
import { briefView } from "./job-brief.ts";
import type { BriefMessage } from "./job-brief.ts";
import { jobView, pressJob } from "./job.ts";
import type { JobMessage, JobPress } from "./job.ts";
import { copyCode } from "./copy.ts";
import { bindEditor } from "./mail-edit.ts";
import { morph } from "../morph.ts";
import { readGate } from "./read-gate.ts";
import { invitedViews } from "./invited.ts";
import { putSecrets, takeSecret } from "./needs.ts";
import { askView, face as faceOf, firstName, icon } from "./view.ts";
import { holdOf } from "./away.ts";
import { againLine } from "./connect.ts";
import type { CardState } from "./view.ts";
import { h, materialize } from "./vnode.ts";
import type { Draw, Own } from "./vnode.ts";

export type AskMessage = Extract<Message, { k: "ask" }>;
/** What has a place of its own on the phone: a request, a job made in the chat, or the job an automation gave. */
export type CardMessage = AskMessage | JobMessage | BriefMessage;

export interface Cards {
  /** Fills the places on the screen now; call it after each redraw. */
  draw(thread: string, asks: CardMessage[], me: string, names: Record<string, string>, boxed?: string): void;
  /** Words typed in the message box as the answer to a card on screen; gives back the line that held them, or null. */
  say(ask: AskMessage, text: string): Promise<string | null>;
  /** The cards drawn here that were put away: they wait for nobody, so the message box does not answer them. */
  away(): ReadonlySet<string>;
  stop(): void;
}

export function createCards(root: HTMLElement, ctx: () => SurfaceCtx, awayChanged: () => void = () => {}): Cards {
  const state: CardState = { me: "", people: new Map<string, Person>(), holds: {}, checking: {}, unfolded: {} };
  const notices = new Map<string, string>();
  let shown: CardMessage[] = [];
  let thread = "";
  let alive = true;
  const open = new Set<string>();
  let away = new Set<string>();
  const readAway = (): void => {
    const now = new Set(shown.filter((a) => a.k === "ask" && state.holds[holdOf(a) ?? ""]?.again === "away").map((a) => a.id));
    if (now.size === away.size && [...now].every((id) => away.has(id))) return;
    away = now;
    queueMicrotask(awayChanged);
  };
  /** The request in view where several wait together. */
  let openAsk = "";
  const gate = readGate(root, () => ctx().now(), (ms, fn) => ctx().later(ms, fn));
  const unedit = bindEditor(root, state);
  const faces = (el: HTMLElement, d: Exclude<Draw, Own>): void => {
    if (d.kind === "face") drawFace(el, d.id, d.size, { ...(d.name ? { name: d.name } : {}), ...(d.state ? { state: d.state } : {}) });
    else drawStack(el, d.ids, d.size, d.names ? { names: d.names } : {});
  };
  /** Several waiting requests stand in one place and show one at a time. An answered one has no card left, only its line, which stays. */
  const page = (): void => {
    const group = root.querySelector<HTMLElement>("[data-askgroup]");
    if (!group) return;
    // the cards stand over the end of the chat, so the chat makes room for them
    const room = (): void => {
      const dock = group.parentElement;
      const chat = root.querySelector<HTMLElement>(".at.thr");
      if (dock?.classList.contains("cm-dock") && chat) chat.style.paddingBottom = `${dock.offsetHeight + 64}px`;
    };
    group.querySelector(".rm-asknav")?.remove();
    const slots = Array.from(group.querySelectorAll<HTMLElement>("[data-askcard]"));
    const waiting = slots.filter((slot) => slot.querySelector(".askc"));
    const at = Math.max(0, waiting.findIndex((slot) => slot.dataset["askcard"] === openAsk));
    for (const slot of slots) slot.hidden = waiting.length > 1 && waiting.includes(slot) && slot !== waiting[at];
    if (waiting.length < 2) return room();
    openAsk = waiting[at]!.dataset["askcard"]!;
    group.prepend(materialize(root.ownerDocument, askNav(waiting.map((slot) => slot.dataset["askcard"]!), at), faces));
    room();
  };
  /** Draws the cards again. `stay`: the reader pressed Show all, so the chat stays at the words they were reading instead of going to its end, past them. */
  const fill = (stay = false): void => {
    const chat = root.querySelector<HTMLElement>(".at.thr");
    const end = chat ? atEnd(chat) : false;
    for (const slot of Array.from(root.querySelectorAll<HTMLElement>("[data-askcard]"))) {
      const ask = shown.find((a) => a.id === slot.dataset["askcard"]);
      if (ask?.k === "brief") {
        slot.replaceChildren(materialize(root.ownerDocument, briefView(ask, h("span", { cls: "jic" }, icon("hold")), open.has(ask.id)), faces));
        continue;
      }
      if (ask?.k === "job") {
        const lead = ask.by ? faceOf(state, ask.by, 28, ask.status === "on" ? "" : "needs") : h("span", { cls: "jic" }, icon("hold"));
        slot.replaceChildren(materialize(root.ownerDocument, jobView(ask, lead), faces), ...(notices.has(ask.id) ? [materialize(root.ownerDocument, h("div", { cls: "rm-notice", attrs: { role: "status" } }, notices.get(ask.id)!), faces)] : []));
        continue;
      }
      const t = ask ? holdOf(ask) : undefined;
      if (!ask || (t && (state.checking[t] || state.holds[t]?.closed))) {
        const result = t && state.holds[t]?.result;
        slot.replaceChildren(...(result ? [materialize(root.ownerDocument, ask && t && state.holds[t]?.again ? againLine(ask.id, result, state.holds[t]!.again!) : h("div", { cls: "rm-notice", attrs: { role: "status" } }, result), faces)] : []));
        continue;
      }
      const note = notices.get(ask.id);
      const nodes = [askView(state, ask), ...(note ? [h("div", { cls: "rm-notice", attrs: { role: "status" } }, note)] : [])];
      // words being typed stay where they are when the card is drawn again
      const active = root.ownerDocument.activeElement;
      const typing = active instanceof HTMLInputElement && slot.contains(active) ? { id: active.id, at: active.selectionStart } : null;
      // only what changed is changed: words being edited stay the ones they were
      const next = root.ownerDocument.createDocumentFragment();
      next.append(...nodes.map((n) => materialize(root.ownerDocument, n, faces)));
      morph(slot, next);
      putSecrets(slot, state);
      const back = typing ? slot.querySelector<HTMLInputElement>("#" + CSS.escape(typing.id)) : null;
      back?.focus({ preventScroll: true });
      if (back && typing?.at != null) back.setSelectionRange(typing.at, typing.at);
    }
    for (const place of Array.from(root.querySelectorAll<HTMLElement>("[data-asklinks]"))) place.replaceChildren(...[...invitedViews(state.links, thread), ...offerViews(state.sendOffers, thread)].map((n) => materialize(root.ownerDocument, n, faces)));
    page();
    readAway();
    gate.check();
    if (chat && end && !stay) chat.scrollTop = chat.scrollHeight;
  };
  // the screen's first context gives the data; the clock is the same on every later one
  let asks: ReturnType<typeof createAsks> | null = null;
  const onClick = (e: Event): void => {
    const go = (e.target as HTMLElement).closest<HTMLElement>("[data-askgroup] [data-act=askopen]");
    if (go) {
      openAsk = go.dataset["id"] ?? "";
      fill(true);
      return root.querySelector<HTMLElement>("#" + go.id)?.focus({ preventScroll: true });
    }
    const l = (e.target as HTMLElement).closest<HTMLElement>("[data-asklinks] [data-act]");
    if (l?.dataset["act"] === "copy-code") return copyCode(l, ctx());
    if (l?.dataset["act"] === "send-offer") {
      return void asks?.offered(l.dataset["id"] ?? "", l.dataset["keep"] === "1").then(() => fill(true), () => fill(true));
    }
    if (l?.dataset["act"] === "invited-done") {
      delete state.links?.[l.dataset["id"] ?? ""];
      return fill(true);
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-askcard] [data-act]");
    const id = b?.closest<HTMLElement>("[data-askcard]")?.dataset["askcard"];
    const ask = shown.find((a) => a.id === id);
    if (!b || !ask || !asks) return;
    const act = b.dataset["act"] ?? "";
    // the link on a thread's card opens that thread; it answers nothing
    if (act === "thread") return void ctx().onOpen({ kind: "chat", id: b.dataset["id"] ?? "" });
    if (ask.k === "brief") {
      if (!open.delete(ask.id)) open.add(ask.id);
      return fill(true);
    }
    if (ask.k === "job") {
      notices.delete(ask.id);
      return void pressJob(ctx(), ask, act as JobPress).then(
        () => fill(true),
        (err: unknown) => {
          notices.set(ask.id, (err as { sentence?: string }).sentence ?? "That did not work.");
          fill(true);
        },
      );
    }
    if (b.dataset["act"] === "unfold") {
      if (ask.task) (state.unfolded ??= {})[ask.task] = true;
      return fill(true);
    }
    notices.delete(ask.id);
    if (b.dataset["act"] === "signopen") return asks.signin(thread, ask, () => fill());
    if (b.dataset["act"] === "qaway") return send(ask, asks.putAway(thread, ask));
    if (b.dataset["act"] === "qaback") return send(ask, asks.bringBack(ask));
    send(ask, b.dataset["act"] === "answer" ? asks.answer(thread, ask, b.dataset["answer"] === "always" ? "always" : b.dataset["answer"] === "yes") : asks.question(thread, ask, b.dataset["key"]));
  };
  const send = (ask: CardMessage, away: Promise<string | null>): void => {
    void away.then(
      (held) => {
        if (held) notices.set(ask.id, held);
        fill();
      },
      (err: unknown) => {
        notices.set(ask.id, (err as { sentence?: string }).sentence ?? (err instanceof Error ? err.message : "That did not work."));
        fill();
      },
    );
  };
  const own = (e: Event): { ask: AskMessage; box: HTMLInputElement } | null => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement)) return null;
    const id = box.dataset["own"] ?? (box.dataset["secret"] ? box.dataset["ask"] : undefined);
    const ask = id ? shown.find((a) => a.id === id) : undefined;
    return ask?.k === "ask" ? { ask, box } : null;
  };
  const onInput = (e: Event): void => {
    const at = own(e);
    if (!at) return;
    if (at.box.dataset["secret"]) takeSecret(state, at.box.dataset["secret"], at.box.value);
    else (state.typed ??= {})[at.ask.id] = at.box.value;
  };
  const onKey = (e: KeyboardEvent): void => {
    const at = e.key === "Enter" && !e.isComposing ? own(e) : null;
    if (at && asks) send(at.ask, asks.question(thread, at.ask));
  };
  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onKey);
  return {
    draw(at, messages, me, names, boxed) {
      thread = at;
      shown = messages;
      state.me = me;
      if (boxed === undefined) delete state.boxed;
      else state.boxed = boxed;
      state.people = new Map(Object.entries(names).map(([id, name]) => [id, { id, name, agent: id.startsWith("agt_") }]));
      asks ??= createAsks(ctx(), state, (id) => firstName(state, id), () => fill(), () => alive);
      asks.read({ messages: messages.filter((m) => m.k === "ask") });
      fill();
    },
    say: (ask, text) => (asks ? asks.say(thread, ask, text) : Promise.resolve("That did not work.")),
    away: () => away,
    stop() {
      alive = false;
      gate.stop();
      unedit();
      asks?.stop();
      root.removeEventListener("click", onClick);
      root.removeEventListener("input", onInput);
      root.removeEventListener("keydown", onKey);
    },
  };
}
