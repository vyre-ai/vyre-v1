// What a press and a key do on the Forum.
import type { View } from "./render.ts";

export interface InputHost {
  v: View;
  press(a: string, k: string, on: boolean): void;
  save(postId: string, file: string): void;
  go(postId: string): void;
  back(): void;
  send(): void;
  /** the search words changed */
  typed(): void;
  draw(): void;
}

export function inputs(el: HTMLElement, field: HTMLTextAreaElement, search: HTMLInputElement, host: InputHost): { click(e: Event): void; key(e: KeyboardEvent): void } {
  const v = host.v;
  const unstamp = (): void => {
    v.stamp = "";
    host.draw();
  };
  return {
    click(e) {
      const t = e.target as Element;
      const b = t.closest("[data-a]") as HTMLElement | null;
      if (b) {
        e.preventDefault();
        if (b.dataset["a"] === "save") return host.save(b.dataset["k"]!, b.dataset["f"]!);
        return host.press(b.dataset["a"]!, b.dataset["k"] ?? "", b.dataset["on"] === "1");
      }
      const op = t.closest("[data-open]") as HTMLElement | null;
      if (op && !t.closest(".f-card") && !String(el.ownerDocument.getSelection() ?? "")) return host.go(op.dataset["open"]!);
      if (v.stamp && !t.closest(".f-card")) unstamp();
    },
    key(e) {
      const t = e.target as HTMLElement;
      if (e.isComposing) return; // Enter that picks a word in Japanese or Chinese typing is not ours
      if (t === field && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        return host.send();
      }
      if (e.key === "Enter" && t.dataset["open"] && t.tagName !== "BUTTON") {
        e.preventDefault();
        return host.go(t.dataset["open"]);
      }
      if (e.key !== "Escape") return;
      if (t === search && search.value) {
        search.value = "";
        host.typed();
        e.stopPropagation();
        return e.preventDefault();
      }
      if (v.stamp) unstamp();
      else if (v.at) host.back();
      else return;
      e.stopPropagation();
    },
  };
}
