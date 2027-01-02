// A redraw that leaves one element where it is. Taken out of the page and put back, the live picture loses the press that is held on it: no click ever comes.

const like = (a: Element, b: Element): boolean => a.tagName === b.tagName && a.classList[0] === b.classList[0];

/** Draws `html` inside `root` around `keep`, which is never detached. False, with nothing touched, when the new page has no such place for it. */
export function graft(root: Element, html: string, keep: Element | null | undefined): boolean {
  if (!keep || keep === root || !root.contains(keep)) return false;
  const next = document.createElement("div");
  next.innerHTML = html; // standard-ok: the caller hands over its own built markup
  const path: Element[] = [];
  for (let n: Element | null = keep; n && n !== root; n = n.parentElement) path.unshift(n);
  const news: Element[] = [next];
  for (const old of path.slice(0, -1)) {
    const found = Array.from(news.at(-1)!.children).find((c) => like(c, old));
    if (!found) return false;
    news.push(found);
  }
  let at = root;
  path.forEach((old, i) => {
    const fresh = news[i]!;
    const match = news[i + 1]; // none at the last step: everything new goes in front of the kept element
    for (const n of Array.from(at.childNodes)) if (n !== old) n.remove();
    let after = false;
    for (const n of Array.from(fresh.childNodes)) {
      if (n === match) after = true;
      else at.insertBefore(n, after ? old.nextSibling : old);
    }
    if (match) {
      for (const a of Array.from(old.attributes)) if (!match.hasAttribute(a.name)) old.removeAttribute(a.name);
      for (const a of Array.from(match.attributes)) old.setAttribute(a.name, a.value);
    }
    at = old;
  });
  return true;
}
