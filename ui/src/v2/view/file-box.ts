// The file's own box, where the screen around it has none: a phone shows a file full window. What is typed goes the same way as words from the shell's box.
import { esc as E, icon } from "./dom.ts";

export interface FileBox {
  /** Puts the box at the foot of the page, or takes it away. */
  place(root: HTMLElement | null, show: boolean): void;
  /** Words that were not sent come back to it. False: it is not on the page, so they are somebody else's to keep. */
  back(text: string): boolean;
}

const HINT = "Ask or change this file";
const UP = icon('<path d="M8 13V3M4 7l4-4 4 4"/>');

export function fileBox(say: (text: string) => boolean): FileBox {
  const node = document.createElement("form");
  node.className = "vbox";
  node.innerHTML = `<input type="text" placeholder="${E(HINT)}" aria-label="${E(HINT)}" enterkeyhint="send" autocomplete="off"><button type="submit" aria-label="Send" title="Send">${UP}</button>`; // standard-ok: fixed words
  const field = node.querySelector("input") as HTMLInputElement;
  node.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = field.value;
    if (say(text)) field.value = "";
  });
  return {
    place(root, show) {
      if (!root || !show) return void node.remove();
      /* a redraw keeps the person's place in what they are typing */
      const typing = document.activeElement === field;
      if (node.parentElement !== root || root.lastElementChild !== node) root.append(node);
      if (typing) field.focus({ preventScroll: true });
    },
    back(text) {
      if (!node.isConnected) return false;
      field.value = field.value.trim() ? `${text} ${field.value}` : text;
      return true;
    },
  };
}
