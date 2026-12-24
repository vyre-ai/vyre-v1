// Redraw by changing only what changed. A row that was there stays the same element, so a photo, a face that is moving and the keyboard's spot all survive, and a row can be moved smoothly.
// Rows are matched by data-key; everything else by its place among siblings of the same tag and class.

const idOf = (el: Element): string => el.getAttribute("data-key") ?? `${el.tagName}.${el.getAttribute("class") ?? ""}`;

function attributes(from: Element, to: Element): void {
  for (const name of from.getAttributeNames()) {
    // a photo's bytes are put in after the drawing (files.ts), so the new markup never has them
    if (!to.hasAttribute(name) && !(name === "src" && from.tagName === "IMG")) from.removeAttribute(name);
  }
  for (const name of to.getAttributeNames()) {
    const value = to.getAttribute(name)!;
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
}

function children(from: Node, to: Node): void {
  const spare = new Map<string, Element[]>();
  for (const c of Array.from(from.childNodes)) {
    if (c.nodeType !== 1) continue;
    const id = idOf(c as Element);
    spare.set(id, [...(spare.get(id) ?? []), c as Element]);
  }
  let at = from.firstChild;
  for (const want of Array.from(to.childNodes)) {
    let have: Node | null = null;
    if (want.nodeType === 1) have = spare.get(idOf(want as Element))?.shift() ?? null;
    else if (at && at.nodeType === want.nodeType) have = at;
    if (!have) {
      from.insertBefore(want, at);
      continue;
    }
    if (have !== at) from.insertBefore(have, at);
    else at = at.nextSibling;
    // most of the list is the same as it was: one native look spares walking every part of it
    if (have.isEqualNode(want)) continue;
    if (have.nodeType === 1) {
      attributes(have as Element, want as Element);
      children(have, want);
    } else if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
  }
  while (at) {
    const next: ChildNode | null = at.nextSibling;
    from.removeChild(at);
    at = next;
  }
}

/** Make `el` hold what `html` says. `html` must come from render(), which puts every value through esc(). */
export function patch(el: Element, html: string): void {
  const next = el.ownerDocument.createElement("template");
  next.innerHTML = html; // standard-ok: render() puts every value through esc()
  children(el, next.content);
}
