// Text from data reaches the screen as text, never as HTML (surface rule 6). Use esc() inside static markup strings, setText() on an element.

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

/** Escape a value for use inside an HTML string (text or a quoted attribute). Null and undefined are empty. */
export function esc(text: unknown): string {
  return String(text ?? "").replace(/[&<>"'`]/g, (c) => ENTITIES[c]!);
}

/** Set an element's text with no markup parsed. */
export function setText(el: Element, text: unknown): void {
  el.textContent = String(text ?? "");
}

// ---- links and attributes from outside text: the one place that decides what may reach an attribute ----

const CONTROL = /[\u0000-\u0020\u007f-\u009f\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u2064\u3000\ufeff\\]/;
const ABSOLUTE = /^(?:https?:\/\/|mailto:)/i;

/**
 * The address to put in an href or src, or null when it is not safe. Allowed: http:, https: and mailto: addresses, and relative app routes that `routes` names
 * (each a path such as "/v2" or "/open"; the address must be that path, or go on with "/", "?" or "#"). Everything else is null: javascript:, data:, vbscript:, blob:, file:, any odd casing or spacing of those,
 * leading or trailing space, any control or invisible character, a backslash, a protocol-relative "//host", a web address with a name and password in it, and an empty value.
 */
export function safeHref(url: string, routes: readonly string[] = []): string | null {
  if (typeof url !== "string" || url === "" || url.length > 4096) return null;
  // spaces and invisible characters hide a scheme from a reader and are dropped by a browser's parser; a backslash is read as a slash
  if (CONTROL.test(url)) return null;
  if (url.startsWith("/")) {
    if (url.startsWith("//")) return null;
    const ok = routes.some((r) => url === r || (url.startsWith(r) && "/?#".includes(url[r.length] ?? "")));
    return ok ? url : null;
  }
  if (!ABSOLUTE.test(url)) return null;
  if (/^https?:/i.test(url)) {
    // no host ("https:///x"), or a name and password before it ("https://@x", "https://a:b@x")
    if (/^https?:\/\/(?:[/?#]|[^/?#]*@)/i.test(url)) return null;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (!u.hostname || u.username || u.password) return null;
  }
  return url;
}

const URL_ATTRS = new Set(["href", "src", "action", "formaction", "poster", "xlink:href", "ping", "background"]);
const NEVER_ATTRS = new Set(["style", "srcdoc", "srcset", "is"]);

/**
 * Set an attribute from outside text. Refused (returns false, sets nothing): every on* attribute, style, srcdoc, srcset, a name that is not a plain attribute name, and an href, src, action,
 * formaction, poster or xlink:href whose value safeHref refuses. A null value removes the attribute.
 */
export function setAttr(el: Element, name: string, value: unknown, routes: readonly string[] = []): boolean {
  const n = String(name).toLowerCase();
  if (!/^[a-z][a-z0-9:_-]*$/.test(n) || n.startsWith("on") || NEVER_ATTRS.has(n)) return false;
  if (value === null || value === undefined) {
    el.removeAttribute(n);
    return true;
  }
  const v = String(value);
  if (URL_ATTRS.has(n)) {
    const safe = safeHref(v, routes);
    if (safe === null) return false;
    el.setAttribute(n, safe);
    return true;
  }
  el.setAttribute(n, v);
  return true;
}

/** Text that will be shown as a link's words or a name: bidirectional controls removed (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C), which can make a link read as another address. */
export function stripBidi(text: unknown): string {
  return String(text ?? "").replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g, "");
}
