// The one place the Library turns a markup string into elements. Every drawer in index.ts and bits.ts builds its string with esc() around each value from data,
// so a name or a note from outside is text here and never markup.

/** Replace what is inside `el` with the drawn markup. */
export function setMarkup(el: Element, html: string): void {
  el.innerHTML = html; // standard-ok: every value in the string was escaped with esc() where it was built
}

/** The drawn markup as nodes, to put in place of an element. */
export function fragment(html: string): DocumentFragment {
  const t = document.createElement("template");
  t.innerHTML = html; // standard-ok: every value in the string was escaped with esc() where it was built
  return t.content;
}
