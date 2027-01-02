// What a person typed on a line of a Word or slide page, piece by piece, in the order of the pieces the line is drawn in (each marked data-r).
// Typing over a whole line can make the browser drop those marks and put plain words in their place: those words belong to the piece before them, or to the first.
export function typedTexts(line: HTMLElement, pieces: number): string[] {
  const texts = Array.from({ length: pieces }, () => "");
  let loose = "";
  let at = -1;
  let first = -1;
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        if (at < 0) loose += child.textContent ?? "";
        else texts[at] += child.textContent ?? "";
        continue;
      }
      const el = child as HTMLElement;
      // a footnote number or a bullet is drawn, not typed
      if (el.nodeType !== 1 || el.getAttribute("contenteditable") === "false") continue;
      const mark = el.getAttribute("data-r");
      if (mark !== null) {
        at = Number(mark);
        if (first < 0) first = at;
      }
      walk(el);
    }
  };
  walk(line);
  const head = Math.max(first, 0);
  if (loose !== "" && head < pieces) texts[head] = loose + texts[head];
  return texts;
}
