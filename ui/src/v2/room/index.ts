// The conversation surface: the head, the messages, the composer and the thread menu. Nothing global; two mounts share nothing.
import { createMoves, moveAgain } from "./emoji-move.ts";
import { olderTalk } from "../fresh.ts";
import { agentMain } from "./agent-side.ts";
import { chatColour } from "./composer.ts";
import { growField } from "../grow-field.ts";
import { copyCode } from "./copy.ts";
import { filesIn } from "../drop-files.ts";
import { atList, atNames } from "../at-list.ts";
import { picksAWord } from '../keys.ts';
import { onRightClick } from "../../Menu/right-click.ts";
import { holdDate } from "./held-date.ts";
import { heldPress } from "../files/press.ts";
import { createRoom } from "./room.ts";
import { createHosted } from "./hosted.ts";
import { shownHere } from "./offer.ts";
import { putSecrets } from "./needs.ts";
import { bindEditor } from "./mail-edit.ts";
import { askHold } from "./ask-hold.ts";
import { readGate } from "./read-gate.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { face as drawFace, faceStack as drawStack } from "../faces/index.ts";
import { materialize } from "./vnode.ts";
import { openAsks } from "./model.ts";
import { rowsOf } from "./turns.ts";
import { createMarks } from "./mark.ts";
import { morph } from "../morph.ts";
import { holdFlight } from "./flight.ts";
import { sideOpen, sidePanel, underChat } from "./work-side.ts";
import { createShown } from "./shown.ts";
import { holdFold } from "./fold.ts";
import { holdFollow, keepTime } from "./dock.ts";
import { fitMenu, focusMenu, menuPress } from "./ai-menu.ts";
import type { Draw, Own } from "./vnode.ts";
import { skillList } from "../skill-list.ts";
import { whose } from "./brain.ts";

export type { Surface, SurfaceCtx } from "../surface.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  const doc = el.ownerDocument;
  const root = doc.createElement("div");
  root.className = "v2-room";
  root.dataset["theme"] = ctx.theme;
  el.appendChild(root);

  let shownThread: string | null = null;
  /** The work beside the chat is being opened or closed: only the side and its rows change, not the whole chat. */
  let fastSide = false;
  /** A press in Chat options closes that panel and turns the side: two redraws asked for, one made. */
  let sideDue = false;
  /** The chat whose box was last given the cursor: once per chat opened. */
  let aimed = "";
  /** what the window was last told about who this chat is with */
  let saidWith = "|";
  const marks = createMarks(doc.defaultView as Window & typeof globalThis);
  /** which match was last brought into view: a new message does not pull the list back to it */
  let shownMatch = "";

  /** Lights the found words, writes the count, and brings the shown one into view when it is a different one. */
  const lightFound = (): void => {
    const f = room.state.find;
    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    const count = root.querySelector<HTMLElement>("#rm-fcount");
    if (!f || !sc || !count) {
      shownMatch = "";
      return marks.clear();
    }
    const { total, shown, on, range } = marks.light(sc, f.q, f.at, f.on);
    // steps go on from the one that is shown; the count runs from the oldest
    if (on !== undefined) [f.at, f.on] = [shown, on];
    const words = f.q.trim().length < 2 ? "" : total ? `${total - shown} of ${total}` : count.dataset["loading"] ? "" : "Nothing says that";
    const more = count.dataset["loading"] ? "Reading further back\u2026" : count.dataset["failed"] ? "Older messages could not be read" : "";
    count.textContent = [words, more].filter(Boolean).join(" \u00b7 ");
    const key = [f.q, on].join("|");
    if (!range || key === shownMatch) return;
    shownMatch = key;
    const at = range.getBoundingClientRect();
    const box = sc.getBoundingClientRect();
    if (at.top < box.top + 8 || at.bottom > box.bottom - 8) sc.scrollTop += at.top - box.top - box.height / 2;
  };

  const gate = readGate(root, () => ctx.now(), (ms, fn) => ctx.later(ms, fn), (task, ver) => ((room.state.seen ??= {})[task] = ver));
  const hold = askHold(root, {
    now: () => ctx.now(),
    busy: () => !!(room.state.chat || room.state.pop || room.state.msg?.menu || room.state.menu.open),
    yes: (id) => void room.act("answer", { id, answer: "yes" }),
  });
  // the card the mouse is on: one that ends under it waits there until the mouse moves away. A finger has no place to rest, so it is not counted
  const over = (e: Event): void => {
    if ((e as PointerEvent).pointerType === "touch") return;
    const card = e.type === "pointerleave" ? null : (e.target as Element).closest?.<HTMLElement>(".askbar[data-bar], .askc[data-ask]");
    room.point(card?.dataset["bar"] ?? card?.dataset["ask"]);
  };
  root.addEventListener("pointerover", over);
  root.addEventListener("pointerleave", over);
  let shownSpot: object | null = null;
  /** Marks the message the chat was opened at, and brings it into view once: from then on the reader is left where they are. */
  const lightSpot = (): void => {
    const s = room.state.spot;
    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    const message = s?.ready && sc ? sc.querySelector<HTMLElement>(s.at.startsWith("old:") ? `.rm-old [data-old-mk="${CSS.escape(s.at.slice(4))}"]` : `.msg[data-mk="${CSS.escape(s.at)}"]`) : null;
    if (!s || !sc || !message) return marks.unspot();
    const range = marks.spot(message, s.q);
    if (shownSpot === s) return;
    shownSpot = s;
    follow = false;
    const at = (range ?? message).getBoundingClientRect();
    const box = sc.getBoundingClientRect();
    sc.scrollTop += at.top - box.top - box.height / 3;
    lastTop = sc.scrollTop;
  };

  /** Where the title is that was pressed, when it is not the room's own (a window's pill). */
  let titleAt: (() => DOMRect | null) | null = null;
  /** True while the room is redrawn: a field taken out by a redraw has not been left. */
  let painting = false;
  const moves = createMoves(root, "#rm-scroll .rm-conv", () => ctx.now());
  // Whether the reader is at the end, so that new words follow them there. Only their own scrolling up ends it, and only their own scrolling down starts it again.
  let follow = true;
  let lastTop = 0;
  // a card under the list can grow after the chat was drawn (its email arrives): the newest message moves up with it
  const grew = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    if (sc && follow) lastTop = sc.scrollTop = sc.scrollHeight;
  });
  const look = (sc: HTMLElement): void => {
    const left = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
    if (left < 2) follow = true;
    else if (sc.scrollTop < lastTop) follow = false;
    else if (sc.scrollTop > lastTop && left < 48) follow = true;
    lastTop = sc.scrollTop;
  };

  let pinToken = 0;
  /** Holds the newest message at the bottom on every frame while the side changes the chat's width, not only once it ends. */
  const pinDuring = (sc: HTMLElement): void => {
    const view = doc.defaultView;
    if (!view) return;
    const token = ++pinToken;
    let frames = 0;
    const pin = (): void => {
      if (token !== pinToken || !sc.isConnected) return;
      if (follow) {
        if (sc.scrollHeight - sc.scrollTop - sc.clientHeight > 0.5) sc.scrollTop = sc.scrollHeight;
        lastTop = sc.scrollTop;
      }
      const moving = sc.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === "margin-right" && a.playState !== "finished" && a.playState !== "idle");
      frames++;
      if (moving || frames < 2) view.requestAnimationFrame(pin);
    };
    view.requestAnimationFrame(pin);
  };

  /** Faces come from the shared faces module, never from text in the tree. */
  const drawFaces = (el: HTMLElement, d: Exclude<Draw, Own>): void => {
    if (d.kind === "face") drawFace(el, d.id, d.size, { ...(d.name ? { name: d.name } : {}), ...(d.state ? { state: d.state } : {}) });
    else drawStack(el, d.ids, d.size, d.names ? { names: d.names } : {});
  };

  /** Opens or closes the side without drawing the chat again: a chat of thousands of messages must answer at once. */
  const drawSide = (): void => {
    const thread = room.state.view?.thread.id ?? "";
    const fly = holdFlight(root, thread);
    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    const top = sc?.scrollTop ?? 0;
    const atEnd = sc ? sc.scrollHeight - sc.scrollTop - sc.clientHeight < 2 : false;
    const open = sideOpen(room.state) && !hosted.el();
    const rm = root.querySelector<HTMLElement>(".rm");
    const wasOpen = rm ? rm.classList.contains("has-work") : false;
    if (rm) rm.classList.toggle("has-work", open);
    // pressed in Chat options: that panel goes, and its button says so
    if (!room.state.chat) {
      root.querySelector(".rm-chat")?.remove();
      root.querySelector('.rm-head [data-act="cmopen"]')?.setAttribute("aria-expanded", "false");
    }
    const oldSide = root.querySelector<HTMLElement>(".rm > .wr-side");
    const nextSide = hosted.el() ? null : sidePanel(room.state);
    const sideEl = nextSide ? materialize(doc, nextSide, drawFaces) : null;
    if (oldSide && sideEl) oldSide.replaceWith(sideEl);
    else if (oldSide) oldSide.remove();
    else if (sideEl && rm) rm.appendChild(sideEl);
    const conv = root.querySelector<HTMLElement>(".rm-conv");
    if (conv) {
      const oldWr = Array.from(conv.children).find((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("wr")) ?? null;
      const wr = underChat(room.state);
      const wrEl = wr ? materialize(doc, wr, drawFaces) : null;
      if (oldWr && wrEl) oldWr.replaceWith(wrEl);
      else if (oldWr) oldWr.remove();
      else if (wrEl) conv.appendChild(wrEl);
    }
    if (sc) {
      sc.scrollTop = atEnd ? sc.scrollHeight : top;
      follow = atEnd;
      lastTop = sc.scrollTop;
      if (wasOpen !== open) {
        if (atEnd) pinDuring(sc);
        else pinToken++;
      }
    }
    fly();
  };

  const shown = createShown(root, () => ctx);
  const older = olderTalk(root, "#rm-scroll");
  /* the Activity panel in the host's place beside the chat, when the host has one */
  const hosted = createHosted(doc, () => ctx, () => sidePanel(room.state), drawFaces, (e) => press(e), () => shownHere(room.state)?.title ?? "");
  const takeSide = (side: SurfaceCtx["side"]): void => {
    hosted.take(side ?? null);
    room.state.hosted = side ? { shown: side.shown, tabs: side.tabs, fresh: !!side.fresh, window: side.window, ask: side.ask, toggle: side.toggle } : null;
    paint();
  };
  const paint = (): void => {
    if (fastSide) {
      sideDue = true;
      return;
    }
    const active = doc.activeElement as HTMLElement | null;
    const keep = active && root.contains(active) ? active.id : "";
    const sel = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null;
    const old = root.querySelector<HTMLElement>("#rm-scroll");
    if (old) look(old);
    const top = old?.scrollTop ?? 0;
    // older messages come in above: what was first stays where it is on the screen
    const first = old?.querySelector<HTMLElement>(".msg[data-mk]");
    const firstAt = first?.offsetTop ?? 0;
    const fromBottom = old ? old.scrollHeight - old.scrollTop : 0;
    const named = !!root.querySelector("#rm-cmname");
    painting = true;
    // only what changed is changed: a button held down and a box being typed in stay the ones they were
    const next = doc.createDocumentFragment();
    next.appendChild(materialize(doc, room.tree(), drawFaces));
    const settle = holdFold(root);
    const stayAtEnd = holdFollow(root);
    const fly = holdFlight(root, room.state.view?.thread.id ?? "");
    morph(root, next);
    const colour = chatColour(room.state);
    const agent = room.state.head?.solo ? room.state.composer?.lead ?? "" : "";
    const agentName = agent ? room.state.people.get(agent)?.name ?? "" : "";
    const main = agentMain(room.state.mate, room.state.threads, room.state.view?.thread.id ?? "");
    const doing = !agent ? "" : openAsks(room.state.view?.messages ?? []).length ? "needs" : rowsOf(room.state.view?.live ?? room.state.live).some((r) => r.by === agent) ? "working" : "";
    if (`${agent}|${agentName}|${main}|${doing}` !== saidWith) {
      saidWith = `${agent}|${agentName}|${main}|${doing}`;
      ctx.onAction({ type: "with", agent, name: agentName, main, state: doing });
    }
    root.classList.toggle("tinted", !!colour);
    if (colour) root.style.setProperty("--c", colour);
    else root.style.removeProperty("--c");
    painting = false;
    stayAtEnd();
    settle(); // before the reader is placed: the end of the chat counts the held height
    putSecrets(root, room.state);
    shown.sync();
    hosted.draw();
    gate.check();
    hold.check();
    fly(); // last: the rows are where the reader will see them
    moves(room.state.view?.thread.id ?? "");

    const field = root.querySelector<HTMLTextAreaElement>("#rm-field");
    // a value that is already right is left alone: setting it again would move the cursor and break a half-typed character
    if (field) {
      if (field.value !== room.state.draft) field.value = room.state.draft;
      growField(field);
    }
    const edit = root.querySelector<HTMLTextAreaElement>("#rm-edit");
    if (edit && edit.value !== (room.state.msg?.edit?.text ?? "")) edit.value = room.state.msg?.edit?.text ?? "";
    const filter = root.querySelector<HTMLInputElement>("#rm-filter");
    if (filter && filter.value !== room.state.menu.filter) filter.value = room.state.menu.filter;

    const finder = root.querySelector<HTMLInputElement>("#rm-seek");
    if (finder && finder.value !== (room.state.find?.q ?? "")) finder.value = room.state.find?.q ?? "";

    const name = root.querySelector<HTMLInputElement>("#rm-cmname");
    const under = root.querySelector<HTMLElement>(".rm-chat.at-title");
    if (under) place(under);
    if (name && !named) {
      name.focus();
      name.select();
    }

    const asked = room.takeFocus();
    /* an empty chat asks for the cursor by itself: one an agent opened beside does not get it until the person is in it */
    const want = asked === "field" && root.closest("[data-quiet]") && !root.contains(doc.activeElement) ? null : asked;
    const item = want === "menu" ? root.querySelector<HTMLElement>(".rm-mmenu .opt") : null;
    const target = want === "menu" ? item : want === "find" ? finder : want === "filter" ? filter : want === "field" ? field : want === "edit" ? edit : want === "thread" ? root.querySelector<HTMLElement>(".rm-tlist") : keep ? root.querySelector<HTMLElement>("#" + CSS.escape(keep)) : null;
    fitMenu(root);
    if (want === "picker") focusMenu(root);
    if (target && (want || target !== doc.activeElement)) {
      target.focus({ preventScroll: true });
      if (!want && sel && (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) && sel[0] != null && sel[1] != null) target.setSelectionRange(sel[0], sel[1]);
    }

    // a chat opens with the cursor in its box; never taken from another field, and not on a phone, where it would raise the keyboard
    const opened = room.state.view?.thread.id ?? "";
    if (field && opened && opened !== aimed) {
      aimed = opened;
      const typing = active && !root.contains(active) && active.matches("input,textarea,[contenteditable]");
      if (!want && !typing && !root.closest("[data-quiet]") && !doc.defaultView?.matchMedia?.("(pointer: coarse)").matches) field.focus({ preventScroll: true });
    }

    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    if (sc) {
      // what a person writes themselves is shown to them, also when they had scrolled up; while finding, the found words stay
      if (room.takeSent() && !room.state.find) follow = true;
      const id = room.state.view?.thread.id ?? null;
      if (id !== shownThread && id) {
        shownThread = id;
        const since = sc.querySelector<HTMLElement>(".since");
        if (since) sc.scrollTop = Math.max(0, since.offsetTop - 80);
        else sc.scrollTop = sc.scrollHeight;
        follow = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 48;
      } else if (follow) sc.scrollTop = sc.scrollHeight;
      else {
        // older messages arrive above while finding: what is on screen stays on screen
        // otherwise the writing box was measured again, which can have pushed the reader; a place that did not move is not set, so a scroll under way goes on
        const stay = room.state.find?.loading ? sc.scrollHeight - fromBottom : top + (first?.isConnected ? first.offsetTop - firstAt : 0);
        if (sc.scrollTop !== stay) sc.scrollTop = stay;
      }
      lastTop = sc.scrollTop;
      grew?.disconnect();
      grew?.observe(sc);
      // a menu that would run under the writing box opens upwards
      const menu = sc.querySelector<HTMLElement>(".rm-mmenu");
      if (menu && menu.getBoundingClientRect().bottom > sc.getBoundingClientRect().bottom) menu.classList.add("up");
    }
    // arrow up can edit a message that is scrolled away
    if (want === "edit") edit?.scrollIntoView({ block: "nearest" });
    const jump = room.state.jump;
    if (jump && sc) {
      room.state.jump = null;
      for (const id of jump) {
        const to = sc.querySelector<HTMLElement>(`[data-mk="${CSS.escape(id)}"], .note[data-id="${CSS.escape(id)}"]`);
        if (!to) continue;
        sc.scrollTop += to.getBoundingClientRect().top - sc.getBoundingClientRect().top - 56;
        break;
      }
    }
    older.apply();
    lightFound();
    lightSpot();
  };

  /** The panel a title opened hangs under that title, not at the far right of the head. */
  const place = (panel: HTMLElement): void => {
    const head = root.querySelector<HTMLElement>(".rm-head");
    const title = titleAt ? titleAt() : root.querySelector<HTMLElement>(".rm-head .rm-proj.solo, .rm-head .rm-thread")?.getBoundingClientRect();
    if (!head || !title) return;
    const h = head.getBoundingClientRect();
    const wide = root.getBoundingClientRect();
    const left = Math.max(wide.left + 8, Math.min(title.left, wide.right - panel.offsetWidth - 8));
    panel.style.left = `${left - h.left}px`;
    panel.style.top = `${title.bottom - h.top + 6}px`;
    panel.style.right = "auto";
  };


  root.addEventListener("scroll", (e) => {
    if (e.target instanceof HTMLElement && e.target.id === "rm-scroll") {
      look(e.target);
      date.scrolled(e.target, follow);
    }
  }, { capture: true, passive: true });
  const room = createRoom(ctx, paint);
  const date = holdDate(root, room.state, (ms, fn) => ctx.later(ms, fn), () => ctx.now());
  root.addEventListener("change", (e) => {
    if (e.target instanceof HTMLInputElement && e.target.id === "rm-day") void room.act("day", { day: e.target.value });
  });
  const unedit = bindEditor(root, room.state);
  room.onHeard = (level) => {
    if (level !== undefined) root.querySelector<HTMLElement>("#rm-mic")?.style.setProperty("--level", level.toFixed(2));
    const f = root.querySelector<HTMLTextAreaElement>("#rm-field");
    if (level === undefined && f) {
      f.value = room.state.draft;
      growField(f);
      f.scrollTop = f.scrollHeight;
    }
  };
  paint();
  const offFiles = filesIn(root, (chosen) => room.addFiles(chosen), { over: () => room.filesOver(), say: (s) => room.filesSay(s) });

  function press(e: Event): void {
    const t = e.target instanceof Element ? e.target : null;
    const b = t?.closest<HTMLElement>("[data-act]");
    if (b && (root.contains(b) || hosted.el()?.contains(b))) {
      if (b.dataset["act"] === "cmtitle") titleAt = null;
      // the microphone answers to the pointer going down; a click with no pointer behind it is the keyboard
      if (b.dataset["act"] === "talk") {
        if ((e as MouseEvent).detail === 0) room.talk.press();
      } else if (b.dataset["act"] === "emoji") moveAgain(b);
      else if (b.dataset["act"] === "pick-day") date.open();
      else if (b.dataset["act"] === "copy-code") copyCode(b, ctx);
      else if (b.dataset["act"] === "copyctx") void room.copyContext(b);
      else if (b.dataset["act"] === "work-side" || b.dataset["act"] === "work-close") {
        fastSide = true;
        void room.act(b.dataset["act"] ?? "", { ...b.dataset } as Record<string, string>);
        fastSide = false;
        if (sideDue) {
          sideDue = false;
          drawSide();
          hosted.draw();
          shown.sync();
        }
      } else void room.act(b.dataset["act"] ?? "", { ...b.dataset } as Record<string, string>);
      if (b.dataset["act"] === "askopen") showOpened();
      return;
    }
    if (!t?.closest(".rm-menu, .rm-pop, .rm-mmenu")) void room.act("dismiss");
  }
  root.addEventListener("click", press);
  /** A request moved to is read from the top: the arrows stand at the start of the box and its card follows. */
  const showOpened = (): void => {
    const dock = root.querySelector<HTMLElement>(".rm-asks");
    const nav = dock?.querySelector<HTMLElement>(".rm-asknav");
    if (!dock || !nav) return;
    dock.scrollTop += nav.getBoundingClientRect().top - dock.getBoundingClientRect().top;
  };

  // a request being used stays open when another one arrives beside it
  const using = (e: Event): void => {
    const card = e.target instanceof Element ? e.target.closest<HTMLElement>(".rm-asks :is(.askc, .askbar)") : null;
    if (card) room.state.openAsk = card.dataset["ask"] ?? card.dataset["bar"] ?? "";
  };
  root.addEventListener("focusin", using);
  root.addEventListener("click", using, { capture: true });
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !(e.target instanceof Element) || !e.target.closest('[data-act="talk"]')) return;
    // the cursor stays where it is
    e.preventDefault();
    room.talk.down();
  });
  // a press inside the title's panel leaves the cursor in the name, so a line below is pressed and not lost to a redraw
  root.addEventListener("mousedown", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest(".rm-chat.at-title") && !t.closest("input")) e.preventDefault();
  });
  root.addEventListener("focusout", (e) => {
    const t = e.target;
    if (painting || !(t instanceof HTMLInputElement) || t.id !== "rm-cmname") return;
    if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".rm-chat")) return;
    void room.act("cmleft");
  });
  // a link, a box and selected words keep the browser's own menu
  const msgMenuAt = (t: Element): string => (t.closest("a, textarea") || doc.getSelection()?.toString() ? "" : (t.closest<HTMLElement>(".msg[data-mk]")?.dataset["mk"] ?? ""));
  const offRightClick = onRightClick(root, (t) => {
    const id = msgMenuAt(t);
    if (!id) return false;
    void room.act("msgmenu", { id });
    return true;
  });
  root.addEventListener("input", (e) => {
    const t = e.target;
    if (t instanceof HTMLTextAreaElement && t.id === "rm-field") {
      growField(t);
      if (room.input("field", t.value)) paint();
      else fitMenu(root);
    } else if (t instanceof HTMLTextAreaElement && t.id === "rm-edit") room.input("edit", t.value);
    else if (t instanceof HTMLInputElement && t.dataset["own"]) room.input(`own:${t.dataset["own"]}`, t.value);
    else if (t instanceof HTMLInputElement && t.dataset["secret"]) room.input(`secret:${t.dataset["secret"]}`, t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-filter") room.input("filter", t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-cmname") room.input("cmname", t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-find") room.input("find", t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-seek") {
      room.input("seek", t.value);
      lightFound();
    }
  });
  // after the room's own input listener: that one redraws the box on the first letter, and a list drawn before it would close with the old box
  // the skills of whoever answers here: the one written to, else who answers when nobody is named. A guest and a chat with nobody to answer get none.
  const answerer = (): string => (room.state.guest || !room.state.view ? "" : room.state.composer?.to || whose(room.state));
  const skills = skillList({ key: () => `${room.state.view?.thread.id ?? ""}:${answerer()}`, agent: async () => answerer(), read: (agentId) => ctx.data.get("room.skills", { agentId }) });
  const offAt = atList(root, (el) => el.id === "rm-field", atNames(ctx.data), (changed) => [...room.actions(), ...skills(changed)]);
  root.addEventListener("keydown", (e) => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    // Enter in a question's own-answer box sends it
    const own = t?.dataset["own"] ?? (t?.dataset["secret"] ? t.dataset["ask"] : undefined);
    if (own) {
      if (e.key === "Enter" && !picksAWord(e)) void room.act("qsend", { id: own });
      return;
    }
    const menu = t?.closest<HTMLElement>(".rm-mmenu");
    if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End")) {
      const lines = Array.from(menu.querySelectorAll<HTMLElement>(".opt"));
      const at = lines.indexOf(t!);
      const to = e.key === "Home" ? 0 : e.key === "End" ? lines.length - 1 : (at + (e.key === "ArrowDown" ? 1 : lines.length - 1)) % lines.length;
      lines[to]?.focus();
      e.preventDefault();
      return;
    }
    // the up key in an empty box first brings the faded talk back; pressed again it edits your last message, as before
    if (e.key === "ArrowUp" && t instanceof HTMLTextAreaElement && t.id === "rm-field" && t.value === "" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented && older.light()) {
      const sc = root.querySelector<HTMLElement>("#rm-scroll");
      if (sc) sc.scrollTop -= sc.clientHeight / 2;
      e.preventDefault();
      return;
    }
    // Escape hands the focus back to the button the menu hangs from
    const from = e.key === "Escape" ? room.state.msg?.menu?.id : undefined;
        if (menuPress(root, e)) return void e.preventDefault();
    const scope = t?.id === "rm-field" ? "field" : t?.id === "rm-filter" ? "filter" : t?.id === "rm-edit" ? "edit" : t?.id === "rm-seek" ? "seek" : "menu";
    // Enter on a line of the panel presses that line
    if (e.key === "Enter" && t instanceof HTMLButtonElement && t.closest(".rm-chat")) return;
    if (room.key(scope, e.key, { shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, picked: t instanceof HTMLTextAreaElement && t.selectionStart !== t.selectionEnd, composing: picksAWord(e), repeat: e.repeat })) e.preventDefault();
    if (from) root.querySelector<HTMLElement>(`.msg[data-mk="${CSS.escape(from)}"] [data-act="msgmenu"]`)?.focus({ preventScroll: true });
  });
  // Escape closes the chat's menu, an open list and a message's menu wherever the focus is, also outside the room
  const away = new AbortController();
  heldPress({
    el: root,
    selector: ".msg[data-mk]",
    later: (ms, fn) => ctx.later(ms, fn),
    signal: away.signal,
    allow: (target) => msgMenuAt(target) !== "",
    fire: (tile) => {
      const id = tile.dataset["mk"];
      if (id) void room.act("msgmenu", { id });
    },
  });
  doc.defaultView?.addEventListener("resize", () => fitMenu(root), { signal: away.signal });
  // the button is drawn anew while it is held, so letting go is heard on the whole page
  for (const up of ["pointerup", "pointercancel"]) doc.addEventListener(up, () => room.talk.up(), { signal: away.signal });
  doc.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || root.contains(e.target as Node)) return;
    if (room.state.chat || room.state.pop || room.state.msg?.menu) {
      room.key("menu", "Escape");
      return;
    }
    // clicking a message leaves the focus on the page, outside the room; Esc there still stops the work
    const t = e.target;
    const editing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
    if (editing || !root.getClientRects().length || !room.state.view) return;
    if (room.key("menu", "Escape", { repeat: e.repeat, composing: picksAWord(e) })) e.preventDefault();
  }, { signal: away.signal });

  // Cmd and backslash (Ctrl on others) hides the list of threads and brings it back
  doc.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key !== "\\" || e.defaultPrevented) return;
    const inFront = root.contains(e.target as Node) || e.target === doc.body;
    if (!inFront || !root.getClientRects().length || !room.state.sideFits) return;
    e.preventDefault();
    void room.act("list-toggle");
  }, { signal: away.signal });

  // Cmd F (Ctrl F) finds in this chat, when the chat is what is in front
  doc.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f" || e.defaultPrevented) return;
    const inFront = root.contains(e.target as Node) || e.target === doc.body;
    if (!inFront || !root.getClientRects().length || !room.state.view) return;
    e.preventDefault();
    const open = root.querySelector<HTMLInputElement>("#rm-seek");
    if (open) {
      open.focus();
      open.select();
    } else void room.act("findopen");
  }, { signal: away.signal });

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) room.setWidth(w);
      // another window beside this chat's: the chat is narrower when it opens and wider when it goes, so this hears both
      room.setCrowded((root.closest(".sg-panes")?.querySelectorAll(":scope > .sg-pane").length ?? 0) > 1);
    });
    ro.observe(root);
  }

  // the seconds on the lines above the box move without the chat being drawn again
  const offTime = keepTime(root, () => ctx.now(), (ms, fn) => ctx.later(ms, fn));

  return {
    update(next) {
      if (next.theme) {
        root.dataset["theme"] = next.theme;
        const el = hosted.el();
        if (el) el.dataset["theme"] = next.theme;
      }
      const { side, ...rest } = next;
      if (side !== undefined) takeSide(side);
      room.setCtx(rest);
      if (next.spot) room.spot(next.spot);
    },
    say: (text, files) => room.say(text, files),
    hint: () => room.hint(),
    begin: (way) => void room.begin(way),
    options() {
      titleAt = null;
      void room.act("cmopen");
    },
    rename(anchor) {
      if (!room.state.view || room.state.renamable !== room.state.view.thread.id) return;
      titleAt = anchor;
      void room.act("cmtitle");
    },
    unmount() {
      ro?.disconnect();
      grew?.disconnect();
      gate.stop();
      hold.stop();
      unedit();
      offTime();
      offRightClick();
      away.abort();
      marks.clear();
      marks.unspot();
      shown.stop();
      hosted.leave();
      offAt();
      offFiles();
      room.destroy();
      root.remove();
    },
  };
}
