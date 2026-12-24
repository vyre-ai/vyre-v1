// @ts-check
// Does a script listen for a change, an input or a click on a native checkbox, radio or select, on its label, or on the form it is in when that form is not a look-up? A page can style one of these as a button and
// post from its handler, so a control that something listens to is a scripted press and is held in the person's own Chrome. A handler written into the markup is read from the element's attributes; a handler
// added from a script is read from the browser's own debugger (DOMDebugger.getEventListeners, which sees across shadow roots).
//
// None of it runs in the page's own world: the page can redefine anything a script of ours would call (a getter that throws made the earlier version read "no listener"). The control is found by the DOM
// domain from the point it sits at, the tree is read by the DOM domain, and the listeners by the debugger domain. And the answer fails closed: any failure, a control that cannot be found, an answer that
// does not come, counts as a listener, so the press is held. Nothing is read as "free" except an answer that says so.
//
// `send` is a DevTools protocol sender: (method, params) => Promise.

const LISTENED = ["change", "input", "click"];
const INLINE = ["onchange", "oninput", "onclick"];

/** @typedef {{ backendNodeId: number, nodeName: string, attributes?: string[], children?: Node[], contentDocument?: Node, shadowRoots?: Node[] }} Node */

/** @param {string[] | undefined} a @param {string} name */
const attr = (a, name) => {
  for (let i = 0; a && i + 1 < a.length; i += 2) if (a[i] === name) return String(a[i + 1]);
  return undefined;
};

/**
 * @param {Node} root @returns {{ parent: Map<number, Node | null>, byId: Map<number, Node>, labels: Node[] }}
 */
function index(root) {
  /** @type {Map<number, Node | null>} */
  const parent = new Map();
  /** @type {Map<number, Node>} */
  const byId = new Map();
  /** @type {Node[]} */
  const labels = [];
  /** @param {Node} n @param {Node | null} up */
  const walk = (n, up) => {
    parent.set(n.backendNodeId, up);
    byId.set(n.backendNodeId, n);
    if (n.nodeName === "LABEL") labels.push(n);
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? []), ...(n.contentDocument ? [n.contentDocument] : [])]) walk(c, n);
  };
  walk(root, null);
  return { parent, byId, labels };
}

/**
 * @param {(method: string, params?: object) => Promise<any>} send
 * @param {{ x: number, y: number }} at where the control is, on the page now
 * @returns {Promise<boolean>} true when something listens, or when that could not be told
 */
export async function fieldListens(send, at) {
  try {
    const found = await send("DOM.getNodeForLocation", { x: Math.round(at.x), y: Math.round(at.y), includeUserAgentShadowDOM: false });
    const target = found && found.backendNodeId;
    if (typeof target !== "number") return true;
    const doc = await send("DOM.getDocument", { depth: -1, pierce: true });
    const { parent, byId, labels } = index(doc.root);
    if (!byId.has(target)) return true;
    /** @type {Node[]} */
    const around = [];
    // the control itself is the element under the point, or the nearest input or select around it (a click lands on the box a label draws)
    let el = byId.get(target) ?? null;
    while (el && el.nodeName !== "INPUT" && el.nodeName !== "SELECT" && parent.get(el.backendNodeId)) el = parent.get(el.backendNodeId) ?? null;
    if (!el || (el.nodeName !== "INPUT" && el.nodeName !== "SELECT")) el = byId.get(target) ?? null;
    if (!el) return true;
    // the control, the label that wraps it or names it, and the form it is in when that form is not a look-up. Not the other elements around it: a framework puts its own listeners on a root that is an
    // ancestor of every control, which says nothing about this one, and the send such a listener makes is caught on the wire by the hold on the page's own sends (reqhold.js).
    around.push(el);
    /** @type {Node | null} */
    let up = parent.get(el.backendNodeId) ?? null;
    while (up && up.nodeName !== "BODY") {
      if (up.nodeName === "LABEL") around.push(up);
      if (up.nodeName === "FORM" && String(attr(up.attributes, "method") ?? "get").toLowerCase() !== "get") around.push(up);
      up = parent.get(up.backendNodeId) ?? null;
    }
    const id = attr(el.attributes, "id");
    for (const l of labels) if (id !== undefined && attr(l.attributes, "for") === id && !around.includes(l)) around.push(l);
    for (const n of around) if (INLINE.some((a) => attr(n.attributes, a) !== undefined)) return true;
    for (const n of around) {
      const obj = await send("DOM.resolveNode", { backendNodeId: n.backendNodeId });
      const objectId = obj && obj.object && obj.object.objectId;
      if (typeof objectId !== "string") return true;
      const l = await send("DOMDebugger.getEventListeners", { objectId, depth: 0, pierce: true });
      if (!l || !Array.isArray(l.listeners)) return true;
      if (l.listeners.some((/** @type {{ type: string }} */ x) => LISTENED.includes(x.type))) return true;
    }
    return false;
  } catch {
    // anything that goes wrong is a listener nobody could rule out: the press is held
    return true;
  }
}

/** A native checkbox, radio or select, by what the reader says it is. @param {{ field?: boolean, role?: string } | undefined} c */
export const isChoice = (c) => Boolean(c && c.field === true && /^(checkbox|radio|listbox|combobox)$/.test(String(c.role || "")));
