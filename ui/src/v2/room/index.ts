// The conversation surface: the head, the messages, the composer and the thread menu. Nothing global; two mounts share nothing.
import { picksAWord } from "../keys.ts";
import { onRightClick } from "../../Menu/right-click.ts";
import { createRoom } from "./room.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { face as drawFace, faceStack as drawStack } from "../faces/index.ts";
import { materialize } from "./vnode.ts";
import type { Draw, Own } from "./vnode.ts";

export type { Surface, SurfaceCtx } from "../surface.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  const doc = el.ownerDocument;
  const root = doc.createElement("div");
  root.className = "v2-room";
  root.dataset["theme"] = ctx.theme;
  el.appendChild(root);

  let shownThread: string | null = null;

  /** Faces come from the shared faces module, never from text in the tree. */
  const drawFaces = (el: HTMLElement, d: Exclude<Draw, Own>): void => {
    if (d.kind === "face")
      drawFace(el, d.id, d.size, { ...(d.name ? { name: d.name } : {}), ...(d.state ? { state: d.state } : {}) });
    else drawStack(el, d.ids, d.size, d.names ? { names: d.names } : {});
  };

  const paint = (): void => {
    const active = doc.activeElement as HTMLElement | null;
    const keep = active && root.contains(active) ? active.id : "";
    const sel =
      active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement
        ? [active.selectionStart, active.selectionEnd]
        : null;
    const old = root.querySelector<HTMLElement>("#rm-scroll");
    const atBottom = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 48;
    const top = old?.scrollTop ?? 0;
    root.replaceChildren(materialize(doc, room.tree(), drawFaces));

    const field = root.querySelector<HTMLTextAreaElement>("#rm-field");
    if (field) {
      field.value = room.state.draft;
      grow(field);
    }
    const edit = root.querySelector<HTMLTextAreaElement>("#rm-edit");
    if (edit) edit.value = room.state.msg?.edit?.text ?? "";
    const filter = root.querySelector<HTMLInputElement>("#rm-filter");
    if (filter) filter.value = room.state.menu.filter;

    const name = root.querySelector<HTMLInputElement>("#rm-cmname");
    if (name && keep !== "rm-cmname") {
      name.focus();
      name.select();
    }

    const want = room.takeFocus();
    const target =
      want === "filter"
        ? filter
        : want === "field"
          ? field
          : want === "edit"
            ? edit
            : want === "thread"
              ? root.querySelector<HTMLElement>(".rm-thread")
              : keep
                ? root.querySelector<HTMLElement>("#" + CSS.escape(keep))
                : null;
    if (target) {
      target.focus({ preventScroll: true });
      if (
        !want &&
        sel &&
        (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
        sel[0] != null &&
        sel[1] != null
      )
        target.setSelectionRange(sel[0], sel[1]);
    }

    const sc = root.querySelector<HTMLElement>("#rm-scroll");
    if (sc) {
      const id = room.state.view?.thread.id ?? null;
      if (id !== shownThread && id) {
        shownThread = id;
        const since = sc.querySelector<HTMLElement>(".since");
        if (since) sc.scrollTop = Math.max(0, since.offsetTop - 80);
        else sc.scrollTop = sc.scrollHeight;
      } else if (atBottom) sc.scrollTop = sc.scrollHeight;
      else sc.scrollTop = top;
      // a menu that would run under the writing box opens upwards
      const menu = sc.querySelector<HTMLElement>(".rm-mmenu");
      if (menu && menu.getBoundingClientRect().bottom > sc.getBoundingClientRect().bottom) menu.classList.add("up");
    }
    // arrow up can edit a message that is scrolled away
    if (want === "edit") edit?.scrollIntoView({ block: "nearest" });
  };

  const grow = (f: HTMLTextAreaElement): void => {
    f.style.height = "auto";
    f.style.height = Math.min(168, Math.max(40, f.scrollHeight)) + "px";
  };

  const room = createRoom(ctx, paint);
  paint();

  root.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    const b = t?.closest<HTMLElement>("[data-act]");
    if (b && root.contains(b)) {
      if (b.dataset["act"] === "copyctx") void room.copyContext(b);
      else void room.act(b.dataset["act"] ?? "", { ...b.dataset } as Record<string, string>);
      return;
    }
    if (!t?.closest(".rm-menu, .rm-pop, .rm-mmenu")) void room.act("dismiss");
  });
  onRightClick(root, (t) => {
    const id = t.closest<HTMLElement>(".msg[data-mk]")?.dataset["mk"];
    // a link, a box and selected words keep the browser's own menu
    if (!id || t.closest("a, textarea") || doc.getSelection()?.toString()) return false;
    void room.act("msgmenu", { id });
    return true;
  });
  root.addEventListener("input", (e) => {
    const t = e.target;
    if (t instanceof HTMLTextAreaElement && t.id === "rm-field") {
      grow(t);
      if (room.input("field", t.value)) paint();
    } else if (t instanceof HTMLTextAreaElement && t.id === "rm-edit") room.input("edit", t.value);
    else if (t instanceof HTMLInputElement && t.dataset["own"]) room.input(`own:${t.dataset["own"]}`, t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-filter") room.input("filter", t.value);
    else if (t instanceof HTMLInputElement && t.id === "rm-cmname") room.input("cmname", t.value);
  });
  root.addEventListener("keydown", (e) => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    // Enter in a question's own-answer box sends it
    const own = t?.dataset["own"];
    if (own) {
      if (e.key === "Enter" && !picksAWord(e)) void room.act("qsend", { id: own });
      return;
    }
    const scope =
      t?.id === "rm-field" ? "field" : t?.id === "rm-filter" ? "filter" : t?.id === "rm-edit" ? "edit" : "menu";
    if (room.key(scope, e.key, { shift: e.shiftKey, composing: picksAWord(e) })) e.preventDefault();
  });
  // Escape closes the chat's menu and a message's menu wherever the focus is, also outside the room
  const away = new AbortController();
  doc.addEventListener(
    "keydown",
    (e) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        (room.state.chat || room.state.msg?.menu) &&
        !root.contains(e.target as Node)
      )
        room.key("menu", "Escape");
    },
    { signal: away.signal },
  );

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) room.setWidth(w);
    });
    ro.observe(root);
  }

  return {
    update(next) {
      if (next.theme) root.dataset["theme"] = next.theme;
      room.setCtx(next);
    },
    say: (text, files) => room.say(text, files),
    hint: () => room.hint(),
    unmount() {
      ro?.disconnect();
      away.abort();
      room.destroy();
      root.remove();
    },
  };
}
