// Put a slide in another place by dragging it. Down the side on a wide screen, across when the slides lie in a row.
export interface Drag {
  /** True while a slide is in the hand: the list must not be rebuilt under it. */
  holding(): boolean;
  /** True once, for the press that ended a drag. */
  dragged(): boolean;
  stop(): void;
}

export function drag(el: HTMLElement, may: () => boolean, done: (id: string, to: number) => void): Drag {
  let moved = false;
  let end: () => void = () => {};
  let held = false;

  const down = (e: PointerEvent): void => {
    moved = false;
    const target = e.target as HTMLElement;
    const thumb = target.closest<HTMLElement>(".th");
    if (!may() || e.button || !thumb || thumb.dataset["id"] === "add" || target.closest(".x")) return;
    const box = thumb.parentElement!;
    const { clientX: x0, clientY: y0 } = e;
    let on = false;
    const move = (v: PointerEvent): void => {
      if (!on && Math.hypot(v.clientX - x0, v.clientY - y0) < 6) return;
      on = held = true;
      thumb.classList.add("dr");
      const flat = getComputedStyle(box).flexDirection === "row";
      const before = Array.from(box.querySelectorAll<HTMLElement>(".th:not(.dr)")).find((t) => {
        const r = t.getBoundingClientRect();
        return t.dataset["id"] === "add" || (flat ? v.clientX < r.left + r.width / 2 : v.clientY < r.top + r.height / 2);
      });
      if (before && before !== thumb.nextElementSibling) box.insertBefore(thumb, before);
      else if (!before) box.append(thumb);
    };
    const up = (): void => {
      end();
      if (!on) return;
      moved = true;
      thumb.classList.remove("dr");
      const ids = Array.from(box.querySelectorAll<HTMLElement>(".th")).map((t) => t.dataset["id"]).filter((i) => i !== "add");
      done(thumb.dataset["id"] ?? "", ids.indexOf(thumb.dataset["id"]));
    };
    end = () => {
      held = false;
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };

  el.addEventListener("pointerdown", down);
  return {
    holding: () => held,
    dragged() {
      const was = moved;
      moved = false;
      return was;
    },
    stop() {
      end();
      el.removeEventListener("pointerdown", down);
    },
  };
}
