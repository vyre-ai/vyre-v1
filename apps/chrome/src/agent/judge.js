// @ts-check
// Which act a press is, judged in code from facts the page's own DOM gives (never by a model, never from the words around a control). The one implementation: the person's Chrome
// (apps/chrome/src/agent/consequence.js) and the server-side browser (images/agent-computer/agentd/chrome.ts) both call judgeFacts; agentd holds a byte-identical copy of this file and
// of judge-words.js, kept equal by modules/computers/tests/act-judge.test.ts.
//
// Two halves. `pageFacts` runs inside the page and reads the element: its names (label, text, title, value, accessible name), its form (method, action and whether it submits, read from
// the attributes, never from `form.method` or `form.action`, which a field named "action" replaces), roles, whether the page is signed in, and whether it can be read at all (a canvas, a
// frame, a shadow tree it cannot see into). `judgeFacts` runs outside it, on those facts, and answers none, send, delete or pay. A page can say anything in its text; it cannot change what a
// form's attributes say without that being the thing that is judged.
import { BENIGN_GET_NAMES, HREF_WORDS, PASSIVE_ROLES, RANK, WORDS } from "./judge-words.js";

/** @typedef {"none" | "send" | "delete" | "pay"} Act */
/**
 * @typedef {{
 *   tag: string, role: string, type: string, names: string[], passiveKind: boolean, nameless: boolean, inForm: boolean, formMethod: "get" | "post" | "dialog" | "", formAction: string, actionOrigin: string, pageOrigin: string,
 *   submits: boolean, scripted: boolean, hasPassword: boolean, defaultSubmitNames: string[], href: string, handlerRisk: boolean, opaque: string, signedIn: boolean | null, origin: string, path: string, stable: string
 * }} Facts
 * @typedef {{ act: Act, kind: string, why: string, cantTell: boolean, signIn?: boolean }} Verdict
 */

const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** @type {Array<{ act: "send" | "pay" | "delete", re: RegExp }>} */
const NAME_RES = [];
for (const lang of Object.values(WORDS))
  for (const act of /** @type {const} */ (["send", "pay", "delete"]))
    for (const w of lang[act]) NAME_RES.push({ act, re: new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc(w).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu") });
/** A price in a name ("$19", "USD 40", a euro or pound sign with a number) is a payment. */
const PRICE = /(?:[$€£¥]\s?\d|\b\d+(?:[.,]\d{2})?\s?(?:usd|eur|gbp)\b|\b(?:usd|eur|gbp)\s?\d)/i;

/** The highest act any of these names says, and the word that said it. @param {string[]} names @returns {{ act: Act, word: string }} */
export function wordAct(names) {
  /** @type {{ act: Act, word: string }} */
  let best = { act: "none", word: "" };
  for (const n of names) {
    const name = String(n || "").slice(0, 200);
    for (const { act, re } of NAME_RES) {
      const m = re.exec(name);
      if (m && RANK[act] > RANK[best.act]) best = { act, word: m[0].replace(/^[^\p{L}\p{N}]/u, "").trim() };
    }
    if (PRICE.test(name) && RANK.pay > RANK[best.act]) best = { act: "pay", word: "a price" };
  }
  return best;
}

/** What an address says by its path and query words. @param {string} href @returns {Act} */
export function hrefAct(href) {
  let text = String(href || "");
  try {
    const u = new URL(text, "https://x.invalid/");
    text = `${u.pathname} ${u.search}`;
  } catch { // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
    /* judge the raw text */
  }
  const parts = text.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  /** @type {Act} */
  let best = "none";
  for (const act of /** @type {const} */ (["send", "delete", "pay"]))
    if (HREF_WORDS[act].some((w) => parts.includes(w)) && RANK[act] > RANK[best]) best = act;
  return best;
}

/** @param {Act} act @param {string} kind @param {string} why @param {boolean} [cantTell] @returns {Verdict} */
const v = (act, kind, why, cantTell = false) => ({ act, kind, why, cantTell });
/** A form with a password field that posts to the page's own site: a sign-in. Read from the form, never from its words, so a page cannot make a sign-in of anything else. */
const isSignIn = (/** @type {Facts} */ f) => f.hasPassword && f.pageOrigin !== "" && f.actionOrigin === f.pageOrigin;
const quote = (/** @type {string[]} */ names) => JSON.stringify(names.find((n) => n) || "");

/**
 * The act a press, a typed Return or a file drop is. `how`: press (click, tap, Enter or Space on a button or link), enter (Return in a field), drop (a file given to the page).
 * Held (anything but none) when it submits a form that is not a GET, when a name says send, post, publish, pay, buy, delete, remove, confirm, transfer, invite or share (judge-words.js),
 * and when it cannot be told at all.
 * @param {Facts} f @param {"press" | "enter" | "drop"} [how] @returns {Verdict}
 */
export function judgeFacts(f, how = "press") {
  if (how === "drop") return v("send", "drop", "A file given to a page leaves with the page's next send, so it is held.");
  if (f.opaque) return v("send", "unreadable", `Cannot tell what this does: ${f.opaque}. It is held.`, true);
  if (f.tag === "html" || f.tag === "body") return v("none", "none", "empty space on the page");
  const names = f.names.filter(Boolean);
  const nonGet = f.inForm && (f.formMethod === "post" || f.formMethod === "");
  const formWords = wordAct([...f.defaultSubmitNames, f.formAction]);
  if (how === "enter") {
    if (!f.inForm) return f.handlerRisk ? v("send", "unreadable", "A script on this field may send on Return. It is held.", true) : v("none", "none", "Return in a field with no form to submit");
    if (f.formMethod === "dialog") return v("none", "none", "a dialog form closes a dialog; it sends nothing");
    const w = wordAct(f.defaultSubmitNames);
    if (nonGet && w.act === "none" && isSignIn(f)) return { ...v("send", "signin", `Return would sign in to ${f.pageOrigin}`), signIn: true };
    if (nonGet) return v(w.act === "none" ? "send" : w.act, w.act === "none" ? "form" : w.act, `Return would submit a form that is not a plain look-up (${f.formMethod || "post"} to ${f.actionOrigin || "this page"})`);
    if (w.act !== "none") return v(w.act, w.act, `Return would press ${quote(f.defaultSubmitNames)}, which says ${w.word}`);
    const h = hrefAct(f.formAction);
    return h === "none" ? v("none", "none", "Return in a look-up form") : v(h, "link", "Return would open an address that changes something");
  }
  if (f.passiveKind && PASSIVE_ROLES.includes(f.role || f.type)) {
    return f.handlerRisk ? v("send", "unreadable", "A script on this control may send when it changes. It is held.", true) : v("none", "none", "typing, focusing or setting a field");
  }
  if (f.submits) {
    if (f.formMethod === "dialog") return v("none", "none", "a dialog form closes a dialog; it sends nothing");
    const w = wordAct([...names, f.formAction]);
    if (nonGet && w.act === "none" && isSignIn(f)) return { ...v("send", "signin", `${quote(names)} signs in to ${f.pageOrigin}`), signIn: true };
    if (nonGet) return v(w.act === "none" ? "send" : w.act, w.act === "none" ? "form" : w.act, `${quote(names)} submits a form that is not a plain look-up (${f.formMethod || "post"} to ${f.actionOrigin || "this page"})`);
    if (w.act !== "none") return v(w.act, w.act, `${quote(names)} says ${w.word}`);
    const h = hrefAct(f.formAction);
    if (h !== "none") return v(h, "link", `${quote(names)} opens an address that changes something`);
    return v("none", "none", BENIGN_GET_NAMES.includes(String(names[0] || "").toLowerCase().trim()) ? "a look-up form" : "a form that only looks something up (a GET)");
  }
  const w = wordAct(names);
  if (w.act !== "none") return v(w.act, w.act, `${quote(names)} says ${w.word}`);
  if (f.href) {
    if (/^\s*(javascript:|#|$)/i.test(f.href)) return v("send", "script", "A link that runs a script cannot be read from outside. It is held.", true);
    const h = hrefAct(f.href);
    if (h !== "none") return v(h, "link", `${quote(names)} leads to a page that changes something`);
    return v("none", "none", "navigating to a page");
  }
  if (f.nameless) return v("send", "unreadable", "Cannot read what this control does. It is held.", true);
  if (f.handlerRisk) return v("send", "unreadable", "A script on this control may send. It is held.", true);
  if (f.scripted) return v("send", "script", "The page handles this press in script, so what it does cannot be read from here. It is held.", true);
  return v("none", "none", "navigating, focusing or selecting");
}

/** The highest of two acts. @param {Act} a @param {Act} b @returns {Act} */
export const higher = (a, b) => (RANK[a] >= RANK[b] ? a : b);

/**
 * Runs inside the page (stringified and evaluated there, so it uses nothing outside itself). `el` is the control, or the field that has focus for how = "enter". Returns plain data.
 * @param {Element | null} el @returns {Facts}
 */
export function pageFacts(el) {
  const w = /** @type {any} */ (globalThis);
  const doc = w.document;
  const pageOrigin = String(w.location.origin || "");
  const base = { origin: pageOrigin, path: String(w.location.pathname || "") };
  /** @type {Facts} */
  const out = {
    tag: "", role: "", type: "", names: [], passiveKind: false, nameless: false, inForm: false, formMethod: "", formAction: "", actionOrigin: "", pageOrigin,
    submits: false, scripted: false, hasPassword: false, defaultSubmitNames: [], href: "", handlerRisk: false, opaque: "", signedIn: null, ...base, stable: "",
  };
  const clip = (/** @type {unknown} */ s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 120);
  // is anyone signed in: a control that says so, or a password field that says no
  try {
    const all = doc.querySelectorAll("a,button,[role=button],[role=menuitem]");
    let out1 = false;
    for (let i = 0; i < all.length && i < 400; i++) if (/^(sign out|log ?out|sign off)$/i.test(clip(all[i].innerText || all[i].getAttribute("aria-label"))) ) out1 = true;
    out.signedIn = out1 ? true : doc.querySelector("input[type=password]") ? false : null;
  } catch {
    out.signedIn = null;
  }
  if (!el) {
    out.opaque = "nothing is there";
    return out;
  }
  const tag = String(el.tagName || "").toLowerCase();
  out.tag = tag;
  const attr = (/** @type {string} */ n) => {
    try {
      return el.getAttribute(n) || "";
    } catch {
      return "";
    }
  };
  out.role = attr("role").toLowerCase();
  out.type = attr("type").toLowerCase();
  // what the element is made of that the page cannot read for us
  if (tag === "canvas" || tag === "iframe" || tag === "frame" || tag === "embed" || tag === "object") out.opaque = `a ${tag} (its inside cannot be read)`;
  else if (tag.includes("-") && !(/** @type {any} */ (el).shadowRoot) && el.childElementCount === 0) out.opaque = "a custom element whose inside cannot be read (a closed shadow tree)";
  // names: every way the page names it
  const names = [];
  const ln = attr("aria-labelledby");
  if (ln) {
    const t = ln.split(/\s+/).map((/** @type {string} */ id) => { const n = doc.getElementById(id); return n ? clip(n.textContent) : ""; }).join(" ");
    if (t.trim()) names.push(clip(t));
  }
  names.push(clip(attr("aria-label")));
  try {
    const labels = /** @type {any} */ (el).labels;
    if (labels && labels.length) names.push(clip(labels[0].textContent));
  } catch { // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
    /* no labels */
  }
  names.push(clip(/** @type {any} */ (el).innerText), clip(el.textContent), clip(attr("value")), clip(attr("title")), clip(attr("alt")));
  out.nameless = names.filter(Boolean).length === 0;
  names.push(clip(attr("name")));
  try {
    const img = el.querySelector("img[alt],svg title");
    if (img) names.push(clip(img.getAttribute("alt") || img.textContent));
  } catch { // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
    /* none */
  }
  out.names = [...new Set(names.filter(Boolean))].slice(0, 8);
  const passive = (/^(input|textarea|select)$/.test(tag) && !/^(submit|button|image|reset)$/.test(out.type)) || /** @type {any} */ (el).isContentEditable === true;
  out.passiveKind = passive;
  if (passive && !out.role) out.role = tag === "select" ? "listbox" : out.type === "checkbox" ? "checkbox" : out.type === "radio" ? "radio" : out.type === "range" ? "slider" : out.type === "number" ? "spinbutton" : "textbox";
  // a script written into the markup itself (an attribute handler): visible to us, unlike one added from a file
  out.handlerRisk = [...el.attributes].some((a) => /^on(click|change|input|keydown|keyup|keypress|submit|mousedown|mouseup|pointerdown|pointerup)$/i.test(a.name) && /submit|fetch|xmlhttp|sendbeacon|location|\.open\(|\.post|ajax|\$\./i.test(a.value));
  // the form, read by attributes (a field named "action" or "method" replaces form.action and form.method)
  /** @type {any} */
  let form = null;
  try {
    form = /** @type {any} */ (el).form || el.closest("form");
  } catch {
    form = el.closest("form");
  }
  if (form && String(form.tagName).toLowerCase() === "form") {
    out.inForm = true;
    const fa = (/** @type {string} */ n) => form.getAttribute(n) || "";
    const own = (/** @type {string} */ n) => (tag === "button" || tag === "input" ? attr(n) : "");
    const m = (own("formmethod") || fa("method") || "get").toLowerCase();
    out.formMethod = m === "post" ? "post" : m === "dialog" ? "dialog" : "get";
    const act = own("formaction") || fa("action");
    out.formAction = act;
    try {
      out.actionOrigin = act ? new URL(act, doc.baseURI).origin : pageOrigin;
    } catch {
      out.actionOrigin = "";
      out.opaque = out.opaque || "a form with an address that cannot be read";
    }
    out.hasPassword = Boolean(form.querySelector("input[type=password]"));
    out.submits = (tag === "button" && (out.type === "" || out.type === "submit" || !/^(button|reset)$/.test(out.type))) || (tag === "input" && (out.type === "submit" || out.type === "image"));
    const subs = form.querySelectorAll("button:not([type]),button[type=submit],input[type=submit],input[type=image]");
    for (let i = 0; i < subs.length && i < 3; i++) {
      const s = subs[i];
      out.defaultSubmitNames.push(clip(s.getAttribute("aria-label") || s.innerText || s.getAttribute("value") || s.getAttribute("title") || s.getAttribute("name")));
    }
  }
  if (tag === "a" || tag === "area") out.href = attr("href");
  // a press the page handles in script: not a link to a page, not a field, not the submit of a form that is a plain look-up. A listener added from a file cannot be seen, so what it does cannot be read from here.
  out.scripted = !passive && tag !== "html" && tag !== "body" && !((tag === "a" || tag === "area") && /^https?:/i.test(String(/** @type {any} */ (el).href || "")) && !/^\s*#/.test(attr("href"))) && !(out.submits && out.formMethod !== "post");
  if (el.getRootNode && el.getRootNode() !== doc && !(/** @type {any} */ (el.getRootNode()).host && /** @type {any} */ (el.getRootNode()).mode === "open")) out.opaque = out.opaque || "inside a shadow tree it cannot see into";
  // a stable name for the element: its place in the page, not the number a snapshot gave it
  const bits = [];
  /** @type {Element | null} */
  let n = el;
  for (let i = 0; n && n.parentElement && i < 40; i++, n = n.parentElement) {
    const sibs = [...n.parentElement.children].filter((c) => c.tagName === (n && n.tagName));
    bits.push(`${String(n.tagName).toLowerCase()}${sibs.length > 1 ? `[${sibs.indexOf(n)}]` : ""}${n.id ? `#${n.id}` : ""}`);
  }
  out.stable = bits.reverse().join(">");
  return out;
}

/** The source of pageFacts, to evaluate in a page: `(${PAGE_FACTS})(element)`. */
export const PAGE_FACTS = pageFacts.toString();
