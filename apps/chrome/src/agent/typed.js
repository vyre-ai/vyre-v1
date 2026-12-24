// @ts-check
// Runs in the page (chrome.scripting): is something typed or chosen in a form here that closing or sleeping the tab would lose? Answers yes or no only; no value leaves the page.

/** `from`: a part of the page to read instead of the whole document (a closed shadow root the caller got hold of). @param {any} [from] @returns {boolean} */
export function typedInForm(from) {
  const doc = /** @type {any} */ (document);
  const touched = () => /** @type {any} */ (globalThis).navigator?.userActivation?.hasBeenActive === true;
  // a form of several steps keeps what was written in its scripts, where no field shows it: from the first read on, a page that was typed into is remembered
  if (!doc.__vyreListening) {
    doc.__vyreListening = true;
    for (const type of ["input", "change"]) doc.addEventListener?.(type, (/** @type {Event} */ e) => e.isTrusted && (doc.__vyreTyped = true), true);
  }
  if (doc.__vyreTyped) return true;
  // typed before anything listened: a page somebody touched that has since moved on without loading anew may be on a later step
  const loaded = globalThis.performance?.getEntriesByType?.("navigation")[0]?.name;
  if (touched() && loaded && loaded.split("#")[0] !== String(globalThis.location?.href).split("#")[0]) return true;
  const found = () => {
    if (touched()) doc.__vyreTyped = true;
    return true;
  };
  const skip = new Set(["hidden", "submit", "button", "reset", "image"]);
  // many sites write what is typed back as the field's default (React), so a text field with anything in it counts: what it was served with cannot be known
  const written = new Set(["text", "search", "email", "url", "tel", "number", "password", "textarea", "date", "time", "datetime-local", "month", "week"]);
  // only an extension can ask for a closed shadow root; the shared browser reads those through DevTools (tidy.ts)
  const dom = /** @type {any} */ (globalThis).chrome?.dom;
  const roots = [from ?? doc];
  const moved = (/** @type {any} */ el) => {
    const min = Number(el.min || 0);
    const max = Number(el.max || 100);
    const step = el.step === "any" ? 0 : Number(el.step || 1);
    return Math.abs(Number(el.value) - (min + Math.max(0, max - min) / 2)) > step / 2;
  };
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    // an editor that makes the whole document writable has no field to read
    if (root.designMode === "on" && String(root.body?.textContent || "").trim()) return found();
    // fields inside a web component are in its shadow root
    for (const el of root.querySelectorAll("*")) {
      const inner = el.shadowRoot || (dom && el.namespaceURI === "http://www.w3.org/1999/xhtml" ? dom.openOrClosedShadowRoot(el) : null);
      if (inner) roots.push(inner);
    }
    for (const el of root.querySelectorAll("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) {
      if (el.tagName === "SELECT") {
        const options = [...el.options];
        const first = options.findIndex((o) => o.defaultSelected);
        if (el.multiple ? options.some((o) => o.selected !== o.defaultSelected) : el.selectedIndex !== Math.max(0, first)) return found();
        // a page may write the choice back as the default: anything off the first option counts
        if (!el.disabled && (el.multiple ? options.some((o) => o.selected) : el.selectedIndex > 0)) return found();
      } else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        const type = String(el.type).toLowerCase();
        if (skip.has(type)) continue;
        if (type === "checkbox" || type === "radio") {
          // written back the same way, so a ticked one counts
          if (el.checked !== el.defaultChecked || (el.checked && !el.disabled)) return found();
        } else if (el.value !== el.defaultValue || (written.has(type) && el.value !== "" && !el.readOnly && !el.disabled)) return found();
        // these always have a value: they count when it is not the one a browser gives a blank one
        else if (!el.disabled && ((type === "color" && el.value !== "#000000") || (type === "range" && moved(el)))) return found();
      } else if (String(el.textContent || "").trim()) return found();
    }
  }
  return false;
}
