// Redraw by changing only what changed. A part that was there stays the same element, so a button being held, a box being typed in, a photo, a face that is moving and a reader's place all survive.
// Parts are matched by data-key; everything else by tag, first class and what a press on it would do, in order among its siblings.

/** What tells two parts of one kind apart: a row's button must never become the next row's button under the finger. */
const MARKS = ["data-act", "data-id", "data-mk", "data-old-mk", "data-own", "data-secret", "data-askcard", "data-asklinks", "id"];
const idOf = (el: Element): string =>
  el.getAttribute("data-key") ?? [el.tagName, (el.getAttribute("class") ?? "").split(" ")[0], ...MARKS.map((m) => el.getAttribute(m) ?? "")].join("|");

/** A place the drawing leaves empty for another part to fill, such as the approval card on the phone. What is in it is not the drawing's: emptying it would shut an open menu and drop typed words. */
const filledElsewhere = (el: Element): boolean => el.hasAttribute("data-askcard") || el.hasAttribute("data-asklinks");

/** A part something else put on the page (a list that opened under a box): not the drawing's to take away. */
const kept = (n: Node): boolean => n.nodeType === 1 && (n as Element).hasAttribute("data-kept");

function attributes(from: Element, to: Element): void {
  // a button being held down: its mark and how long it fills are the press's, not the drawing's
  const held = from.hasAttribute("data-holding");
  for (const name of from.getAttributeNames()) {
    // what is put in after the drawing, so the new one never has it: a photo's bytes, a writing box's height
    const later = (name === "src" && from.tagName === "IMG") || (name === "style" && from.tagName === "TEXTAREA") || (held && (name === "data-holding" || name === "style")) || (name === "open" && from.tagName === "DETAILS"); // opened by the reader: a redraw must not shut it
    if (!to.hasAttribute(name) && !later) from.removeAttribute(name);
  }
  for (const name of to.getAttributeNames()) {
    const value = to.getAttribute(name)!;
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
}

/** Make the children of `from` the children of `to`. `to` is used up: its new parts are moved over. */
export function morph(from: Node, to: Node): void {
  const spare = new Map<string, Node[]>();
  const keyOf = (n: Node): string => (n.nodeType === 1 ? idOf(n as Element) : `#${n.nodeType}`);
  for (const c of Array.from(from.childNodes)) {
    if (kept(c)) continue;
    const id = keyOf(c);
    spare.set(id, [...(spare.get(id) ?? []), c]);
  }
  const pairs = Array.from(to.childNodes, (want) => ({ want, have: spare.get(keyOf(want))?.shift() }));
  // what has no place any more goes first, so that nothing that stays has to move (a moved box loses the cursor)
  for (const gone of spare.values()) for (const n of gone) from.removeChild(n);
  let at = from.firstChild;
  for (const { want, have } of pairs) {
    while (at && kept(at)) at = at.nextSibling;
    if (!have) {
      from.insertBefore(want, at);
      continue;
    }
    if (have !== at) from.insertBefore(have, at);
    else at = at.nextSibling;
    // most of the page is the same as it was: one native look spares walking every part of it
    if (have.isEqualNode(want)) continue;
    if (have.nodeType === 1) {
      attributes(have as Element, want as Element);
      // what a person writes in is theirs: its insides are drawn once (a new data-key draws it anew)
      if (!(have as Element).hasAttribute("data-typed") && !filledElsewhere(have as Element)) morph(have, want);
    } else if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
  }
}

/** Make `el` hold what `html` says. `html` must come from render(), which puts every value through esc(). */
export function patch(el: Element, html: string): void {
  const next = el.ownerDocument.createElement("template");
  next.innerHTML = html; // standard-ok: render() puts every value through esc()
  morph(el, next.content);
}
