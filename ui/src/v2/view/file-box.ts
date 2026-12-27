// A page's own box, where the screen around it has none: a phone shows a page full window. What is typed goes the same way as words from the shell's box.
import { esc as E, icon } from "./dom.ts";

export interface FileBox {
  /** Puts the box at the foot of the page, or takes it away. `typing` is for a page that wipes itself before it puts the box back. */
  place(root: HTMLElement | null, show: boolean, typing?: boolean): void;
  /** The person is in the box now. */
  typing(): boolean;
  /** Words that were not sent come back to it. False: it is not on the page, so they are somebody else's to keep. */
  back(text: string): boolean;
}

const UP = icon('<path d="M8 13V3M4 7l4-4 4 4"/>');

export function fileBox(say: (text: string) => boolean, hint = "Ask or change this file"): FileBox {
  const node = document.createElement("form");
  node.className = "vbox";
  node.innerHTML = `<input type="text" placeholder="${E(hint)}" aria-label="${E(hint)}" enterkeyhint="send" autocomplete="off"><button type="submit" aria-label="Send" title="Send">${UP}</button>`; // standard-ok: fixed words and an escaped hint
  const field = node.querySelector("input") as HTMLInputElement;
  node.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = field.value;
    if (say(text)) field.value = "";
  });
  const typing = (): boolean => document.activeElement === field;
  return {
    typing,
    place(root, show, was = typing()) {
      if (!root || !show) return void node.remove();
      /* a redraw keeps the person's place in what they are typing */
      if (node.parentElement !== root || root.lastElementChild !== node) root.append(node);
      if (was) field.focus({ preventScroll: true });
    },
    back(text) {
      if (!node.isConnected) return false;
      field.value = field.value.trim() ? `${text} ${field.value}` : text;
      return true;
    },
  };
}
