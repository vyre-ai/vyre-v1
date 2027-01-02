// The public form pages (spec 2.11; ARCH 7.6): the host serves GET /f/<slug> (public, one-use and survey forms) and GET /book/<slug> (booking pages) as one self-contained HTML page.
// The page draws the form's questions in order, in the form's theme and custom CSS, with its consent statement, captcha, steps and conditional logic, and sends the answers to the capabilities that
// already exist: POST /f/submit, POST /book/create, GET /book/availability. Nothing is decided in the browser that the capability does not decide again; the page only saves a round trip.
//   1. who is asking: nobody signed in. The caller is an `actor` principal named by source address (ruling 67: act_anon_<16 hex of sha256(address)>), never a service, and each address has its
//      own page-view budget (ruling 64: the per-source rate scope). Over budget is 429 with Retry-After.
//   2. what is served: the module's read (deps.read) answers for a form that is published and of the right kind; anything else is the same 404 whether the slug never existed, is a draft or is closed.
//   3. one-use forms open from a link: GET /f/<slug>?t=<token> asks deps.link for the questions that link still needs and the answers saved so far; without a token a one-use form says so.
//   4. uploads: POST /f/upload/<slug>[?t=<token>] takes one file as the raw body (x-file-name names it), refuses it over the form's size or type policy while it streams (before any byte is stored),
//      has its own per-source budget beside the page's, and returns { data: { fileId } } where fileId is an upload id the forms module issued for this form and this visitor, never a Space file id. The store behind it is deps.upload and the folder is the form's upload policy folderId; without both the page draws no file chooser.
// The three public capabilities a page calls (POST /f/submit, POST /book/create, GET /book/availability) have no signed-in caller, so this route answers them too: it runs them through deps.call
// as the host and names the visitor from the socket (see publicCall). Nothing the client sends can name the visitor.
// The page is served with a strict content security policy (its own nonce for its one script, no outside scripts but the captcha's), no-store caching and nosniff. Anything else on these paths
// is 405 (GET and HEAD only; upload takes POST). The route is a request hook like the blob route: true when it answered, false when the daemon should carry on.
import type http from "node:http";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import type { ErrorCode } from "../../../packages/contracts/src/types.ts";
import { checkFormHtml, checkFormJs } from "../../../lib/form-source.ts";
import { sourceOf } from "../daemon/preauth.ts";
import { httpOf, isKnownCode, makeError } from "./errors.ts";
import { safeUrl } from "../safe-url.ts";

/** What the forms module's publicFormView answers (modules/forms/handlers/submit.ts); the host takes it as data, so the two sides meet only in this shape. */
export interface PublicFormView {
  slug: string;
  kind: "public" | "one_use" | "booking" | "survey";
  name: string;
  fields: {
    field: string;
    hidden: boolean;
    prefillKey?: string;
    step: number;
    title?: string;
    type?: string;
    required?: boolean;
    choices?: { key: string; title: string }[];
  }[];
  theme?: Record<string, unknown>;
  css?: string;
  /** the author's HTML template and script (lib/form-source.ts), checked again here before they are served */
  html?: string;
  js?: string;
  consentText?: string;
  captcha: boolean;
  logic?: { rules: unknown[] };
  thankYou?: { text?: string; redirect?: string };
  upload?: { fields: string[]; folderId?: string; maxBytes?: number; types: string[] };
  lengthMinutes?: number;
}

/** Types are MIME types ("application/pdf"), families ("image/*") or extensions (".pdf"); none listed means any. Same rule as the module's upload check. */
function typeAllowed(types: readonly string[], mime: string, name: string): boolean {
  if (types.length === 0) return true;
  const m = mime.toLowerCase();
  const n = name.toLowerCase();
  return types.some((t) =>
    t.startsWith(".") ? n.endsWith(t) : t.endsWith("/*") ? m.startsWith(t.slice(0, -1)) : m === t,
  );
}

export interface PageCaller {
  kind: "actor";
  id: string;
}
export interface LinkQuestions {
  fields: { field: string; step?: number }[];
  partial?: { answers: Record<string, unknown>; step?: number };
}
export interface CaptchaWidget {
  /** the provider's public site key */
  siteKey: string;
  /** the provider's script, for example https://challenges.cloudflare.com/turnstile/v0/api.js; its origin is the only outside script the page may load */
  scriptUrl: string;
  /** the widget's CSS class, for example cf-turnstile (Turnstile), h-captcha, g-recaptcha */
  className: string;
}

export interface FormsPageDeps {
  /** The form for this address, or null when it is not open. Runs as the given principal. */
  read(slug: string, page: "form" | "booking", caller: PageCaller): Promise<PublicFormView | null>;
  /** One-use forms: what a link still asks. Null when the link is not valid. */
  link?(slug: string, token: string, caller: PageCaller): Promise<LinkQuestions | null>;
  /** Store an uploaded file for a form; the policy was already applied to the size and declared type. Returns the file's id. */
  upload?(
    slug: string,
    file: { name: string; type: string; bytes: Uint8Array; folderId: string },
    caller: PageCaller,
    token?: string,
  ): Promise<string>;
  /**
   * Run a public capability for a signed-out visitor: the pipeline has no session to authorize, so the host calls it as itself and names the visitor in `visitor` (the route sets it from the
   * socket address and clears whatever the client sent). Throws the pipeline's error as is.
   */
  call?(
    cap: "forms.submit" | "bookings.book" | "bookings.availability",
    input: Record<string, unknown>,
    caller: PageCaller,
    trace?: { traceId: string; spanId: string },
  ): Promise<unknown>;
  captcha?: CaptchaWidget;
  /** Page views per source address per minute; default 120. */
  perMinute?: number;
  /** Uploads per source address per minute (its own budget beside the page's); default 10. */
  uploadsPerMinute?: number;
  /** Submits and bookings per source address per minute; default 20. */
  submitsPerMinute?: number;
  now?(): number;
}

const TRACE = "0".repeat(32);
const PAGE = /^\/(f|book)\/([a-z0-9][a-z0-9-]{0,63})\/?$/;
/** The public capabilities that have no signed-in caller: POST /f/submit, POST /book/create and GET /book/availability. The route answers them (deps.call) so a visitor needs no session. */
const CAPS: Record<
  string,
  { method: "GET" | "POST"; cap: "forms.submit" | "bookings.book" | "bookings.availability" }
> = {
  "/f/submit": { method: "POST", cap: "forms.submit" },
  "/book/create": { method: "POST", cap: "bookings.book" },
  "/book/availability": { method: "GET", cap: "bookings.availability" },
};
const BODY_CAP = 256 * 1024;
const DEFAULT_SUBMITS_PER_MINUTE = 20;
const UPLOAD = /^\/f\/upload\/([a-z0-9][a-z0-9-]{0,63})$/;
/** /book/availability and /book/create are capabilities, not pages; they are never a slug. */
const RESERVED = new Set(["availability", "create", "submit", "partial", "upload"]);
const DEFAULT_PER_MINUTE = 120;
const DEFAULT_UPLOADS_PER_MINUTE = 10;
const UPLOAD_CAP = 25 * 1024 * 1024;

const esc = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
/** JSON inside a script tag: no `<` can close the tag, and the two line separators stay escaped. */
const jsonIn = (v: unknown): string =>
  JSON.stringify(v).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");

function humanize(field: string): string {
  const words = field
    .replace(/[_.-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function inputType(field: string): { tag: "input" | "textarea"; type: string; autocomplete?: string } {
  const f = field.toLowerCase();
  if (f === "email" || f.endsWith("_email")) return { tag: "input", type: "email", autocomplete: "email" };
  if (/(^|_)(phone|mobile|tel)(_|$)/.test(f)) return { tag: "input", type: "tel", autocomplete: "tel" };
  if (/(^|_)date(_|$)|_at$|^dob$/.test(f)) return { tag: "input", type: "date" };
  if (/(^|_)(message|notes?|description|comments?|details|summary)(_|$)/.test(f))
    return { tag: "textarea", type: "text" };
  if (f === "name" || f === "full_name") return { tag: "input", type: "text", autocomplete: "name" };
  return { tag: "input", type: "text" };
}

// ---- theme -------------------------------------------------------------------------------------------------------

/** A theme value goes into a CSS custom property, so it may not carry anything that could end the declaration or load something. */
const SAFE_VALUE = /^[#\w\s.,%()'"/-]{1,80}$/;
const safeCss = (v: unknown): string | undefined =>
  typeof v === "string" && SAFE_VALUE.test(v) && !/url\s*\(|expression|@import/i.test(v) ? v.trim() : undefined;
const safeImage = (v: unknown): string | undefined =>
  typeof v === "string" && /^(https:\/\/|\/)[^\s"'<>()\\]{1,500}$/.test(v) && !v.startsWith("//") ? v : undefined;

function themeVars(theme: Record<string, unknown> | undefined): string {
  const t = theme ?? {};
  const pairs: [string, string | undefined][] = [
    ["--vf-accent", safeCss(t.accent)],
    ["--vf-on-accent", safeCss(t.accent) && "#fff"],
    ["--vf-bg", safeCss(t.background)],
    ["--vf-text", safeCss(t.text)],
    ["--vf-font", safeCss(t.font)],
    ["--vf-radius", safeCss(t.radius)],
    ["--vf-width", safeCss(t.maxWidth)],
  ];
  return pairs
    .filter((p): p is [string, string] => p[1] !== undefined)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

const BASE_CSS = `
:root{--vf-accent:var(--vf-text);--vf-on-accent:var(--vf-bg);--vf-bg:#fff;--vf-text:#0d0d0d;--vf-muted:#6e6e73;--vf-line:#d2d2d7;--vf-radius:8px;--vf-width:560px;--vf-font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
@media (prefers-color-scheme:dark){:root:not([data-themed]){--vf-bg:#1c1c1e;--vf-text:#ececec;--vf-muted:#98989d;--vf-line:#3a3a3c}}
*{box-sizing:border-box}
main a{color:var(--vf-accent)}
body{margin:0;background:var(--vf-bg);color:var(--vf-text);font:16px/1.45 var(--vf-font)}
main{max-width:var(--vf-width);margin:0 auto;padding:32px 16px 64px}
.vf-cover{width:100%;max-height:200px;object-fit:cover;border-radius:var(--vf-radius);margin-bottom:20px}
h1{font-size:26px;line-height:1.2;margin:0 0 20px}
.vf-field{margin:0 0 16px}
label,.vf-label{display:block;font-weight:600;font-size:14px;margin:0 0 6px}
input,textarea,select{width:100%;padding:10px 12px;font:inherit;color:inherit;background:transparent;border:1px solid var(--vf-line);border-radius:var(--vf-radius)}
textarea{min-height:110px;resize:vertical}
input:focus,textarea:focus,select:focus,button:focus-visible{outline:2px solid var(--vf-accent);outline-offset:1px}
.vf-req{color:var(--vf-muted);font-weight:400}
.vf-consent{display:flex;gap:10px;align-items:flex-start;font-size:14px;color:var(--vf-muted);margin:0 0 16px}
.vf-consent input{width:auto;margin-top:3px}
.vf-actions{display:flex;gap:10px;justify-content:space-between;margin-top:8px}
button{font:inherit;font-weight:600;padding:10px 18px;border-radius:var(--vf-radius);border:1px solid var(--vf-line);background:transparent;color:inherit;cursor:pointer}
button.vf-primary{background:var(--vf-accent);border-color:var(--vf-accent);color:var(--vf-on-accent);margin-left:auto}
button:disabled{opacity:.55;cursor:default}
.vf-error{color:#c9342b;font-size:14px;margin:6px 0 0}
.vf-banner{border:1px solid var(--vf-line);border-radius:var(--vf-radius);padding:12px 14px;margin:0 0 16px}
.vf-steps{color:var(--vf-muted);font-size:13px;margin:0 0 12px}
.vf-days{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin:0 0 12px}
.vf-days button[aria-pressed=true],.vf-times button[aria-pressed=true]{background:var(--vf-accent);border-color:var(--vf-accent);color:var(--vf-on-accent)}
.vf-times{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
[hidden]{display:none!important}
`;

// ---- the page script ---------------------------------------------------------------------------------------------
// One script for both pages; the page's data arrives as JSON in #vf-data. It mirrors modules/forms/handlers/submit.ts logicState (the module decides again at submit).
// No template literals here: the source is plain strings so nothing in it can be mistaken for the host's own interpolation.

const SCRIPT = String.raw`
(function () {
  var D = JSON.parse(document.getElementById("vf-data").textContent);
  var form = document.getElementById("vf-form");
  var banner = document.getElementById("vf-banner");
  var q = new URLSearchParams(location.search);
  var answers = {};
  var files = {};
  var step = 0;
  var slot = null;
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function say(msg, bad) { banner.textContent = msg; banner.hidden = !msg; banner.style.color = bad ? "#c9342b" : ""; }
  function empty(v) { return v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0); }
  function text(v) { return Array.isArray(v) ? v.join(",") : v === undefined || v === null ? "" : String(v); }
  function holds(c, a) {
    if (!c || typeof c !== "object") return false;
    if (Array.isArray(c.all)) return c.all.every(function (x) { return holds(x, a); });
    if (Array.isArray(c.any)) return c.any.some(function (x) { return holds(x, a); });
    if ("not" in c) return !holds(c.not, a);
    var have = a[c.field], want = c.value;
    switch (c.op) {
      case "empty": return empty(have);
      case "not_empty": return !empty(have);
      case "eq": return Array.isArray(have) ? have.indexOf(text(want)) >= 0 : text(have) === text(want);
      case "ne": return Array.isArray(have) ? have.indexOf(text(want)) < 0 : text(have) !== text(want);
      case "in": return Array.isArray(want) && want.map(text).indexOf(text(have)) >= 0;
      case "contains": return text(have).toLowerCase().indexOf(text(want).toLowerCase()) >= 0;
      case "gt": case "gte": case "lt": case "lte": {
        var x = Number(have), y = Number(want);
        if (empty(have) || !isFinite(x) || !isFinite(y)) return false;
        return c.op === "gt" ? x > y : c.op === "gte" ? x >= y : c.op === "lt" ? x < y : x <= y;
      }
    }
    return false;
  }
  function state() {
    var rules = (D.logic && D.logic.rules) || [];
    var starts = {}; rules.forEach(function (r) { (r.show || []).forEach(function (f) { starts[f] = 1; }); });
    var hidden = Object.assign({}, starts), required = {};
    for (var pass = 0; pass < 8; pass++) {
      var seen = {}; Object.keys(answers).forEach(function (k) { if (!hidden[k]) seen[k] = answers[k]; });
      var next = Object.assign({}, starts), need = {};
      rules.forEach(function (r) { if (holds(r.when, seen)) (r.show || []).forEach(function (f) { delete next[f]; }); });
      rules.forEach(function (r) { if (holds(r.when, seen)) { (r.hide || []).forEach(function (f) { next[f] = 1; }); (r.require || []).forEach(function (f) { need[f] = 1; }); } });
      var same = Object.keys(next).length === Object.keys(hidden).length && Object.keys(next).every(function (f) { return hidden[f]; });
      hidden = next; required = need;
      if (same) break;
    }
    Object.keys(hidden).forEach(function (f) { delete required[f]; });
    return { hidden: hidden, required: required };
  }
  function read() {
    $all("[data-field]").forEach(function (el) {
      var f = el.getAttribute("data-field");
      if (el.type === "file") { if (files[f]) answers[f] = files[f]; else delete answers[f]; return; }
      if (el.multiple) answers[f] = Array.prototype.slice.call(el.selectedOptions).map(function (option) { return option.value; });
      else answers[f] = el.value;
    });
  }
  function apply() {
    read();
    var s = state();
    $all(".vf-field").forEach(function (w) {
      var f = w.getAttribute("data-for");
      var hide = !!s.hidden[f];
      w.hidden = hide;
      var el = w.querySelector("[data-field]");
      if (el && el.type !== "file") el.required = !!s.required[f] || el.hasAttribute("data-always-required");
      var mark = w.querySelector(".vf-req");
      if (mark) mark.hidden = !(s.required[f] || (el && el.hasAttribute("data-always-required")));
    });
    return s;
  }
  function stepsOf() { return $all("fieldset[data-step]"); }
  function show(n) {
    var all = stepsOf(); step = Math.max(0, Math.min(n, all.length - 1));
    all.forEach(function (fs, i) { fs.hidden = i !== step; });
    var back = document.getElementById("vf-back"), next = document.getElementById("vf-next"), send = document.getElementById("vf-send"), count = document.getElementById("vf-count");
    if (all.length > 1) { count.textContent = "Step " + (step + 1) + " of " + all.length; }
    back.hidden = step === 0; next.hidden = step >= all.length - 1; send.hidden = step < all.length - 1;
  }
  function fieldError(f, msg) {
    $all(".vf-error").forEach(function (e) { e.remove(); });
    var w = f && document.querySelector('[data-for="' + f + '"]');
    if (w) { var p = document.createElement("p"); p.className = "vf-error"; p.textContent = msg; w.appendChild(p); var i = w.querySelector("[data-field]"); if (i) i.focus(); }
    else say(msg, true);
  }
  function stepValid() {
    var fs = stepsOf()[step]; if (!fs) return true;
    var bad = $all("[data-field]", fs).filter(function (el) { return !el.closest(".vf-field").hidden && !el.checkValidity(); })[0];
    if (bad) { bad.reportValidity(); return false; }
    return true;
  }
  function attribution(consent) {
    var a = { consent: consent };
    [["utm_source", "utmSource"], ["utm_medium", "utmMedium"], ["utm_campaign", "utmCampaign"]].forEach(function (p) { if (q.get(p[0])) a[p[1]] = q.get(p[0]); });
    if (document.referrer) a.referrer = document.referrer;
    var ids = {}; ["gclid", "fbclid", "msclkid", "ttclid"].forEach(function (k) { if (q.get(k)) ids[k] = q.get(k); });
    if (Object.keys(ids).length) a.clickIds = ids;
    a.landingPage = location.href.split(/[?#]/)[0];   // not location.origin: a sandboxed page's origin is "null"
    return a;
  }
  function captchaToken() {
    var el = document.querySelector('[name$="-response"]');
    return el && el.value ? el.value : undefined;
  }
  function done(data) {
    var t = D.thankYou || {};
    if (t.redirect && /^(https?:\/\/|\/)/.test(t.redirect) && t.redirect.indexOf("//") !== 0) { location.href = t.redirect; return; }
    form.hidden = true;
    var h = document.getElementById("vf-thanks"); h.textContent = D.kind !== "booking" ? t.text || "Thank you. Your answers were sent." : data && data.confirmationSent ? t.text || "You are booked. A confirmation is on its way." : "Your booking is saved."; h.hidden = false;
    say("");
  }
  // on the public path (name.vyre.run/p/forms/<slug>) every call goes to the page's own address with an op, the only address the relay carries
  function at(url, op) { if (!D.base) return url; var q = url.indexOf("?"); return D.base + "?op=" + op + (q < 0 ? "" : "&" + url.slice(q + 1)); }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.error) { var e = j.error || {}; var err = new Error(e.message || "That did not go through. Try again."); err.field = e.details && e.details.field; throw err; } return j.data; });
    });
  }
  function submit(ev) {
    ev.preventDefault();
    var s = apply();
    if (!stepValid()) return;
    var out = {};
    Object.keys(answers).forEach(function (k) { if (!s.hidden[k]) out[k] = answers[k]; });
    var consentBox = document.getElementById("vf-consent");
    var consent = consentBox ? consentBox.checked : false;
    if (consentBox) out.consent = consent;
    if (consentBox && !consentBox.checked) { say("Please accept the consent statement to continue.", true); return; }
    var cap = captchaToken(); if (D.captcha && !cap) { say("Complete the captcha to continue.", true); return; }
    var send = document.getElementById("vf-send"); send.disabled = true; say("");
    var body, url;
    if (D.kind === "booking") {
      if (!slot) { say("Pick a time first.", true); send.disabled = false; return; }
      url = at("/book/create", "create"); body = { slug: D.slug, startsAt: slot, answers: out, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
    } else {
      url = at("/f/submit", "submit"); body = { slug: D.slug, answers: out, attribution: attribution(consent) };
      if (D.token) body.token = D.token;
    }
    if (cap) body.captcha = cap;
    post(url, body).then(done, function (e) { send.disabled = false; fieldError(e.field ? String(e.field).replace(/^answers\./, "") : null, e.message); });
  }
  function upload(el) {
    var f = el.getAttribute("data-field"), file = el.files && el.files[0], hint = el.parentNode.querySelector(".vf-hint");
    delete files[f]; if (!file) return;
    var u = D.upload || {};
    if (u.maxBytes !== undefined && file.size > u.maxBytes) { el.value = ""; fieldError(f, "That file is over the " + Math.floor(u.maxBytes / 1024) + " KB limit."); return; }
    fetch(at("/f/upload/" + encodeURIComponent(D.slug) + (D.token ? "?t=" + encodeURIComponent(D.token) : ""), "upload"), { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) }, body: file })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || j.error) throw new Error((j.error && j.error.message) || "The file did not upload."); return j.data; }); })
      .then(function (d) { files[f] = { fileId: d.fileId }; if (hint) hint.textContent = file.name; }, function (e) { el.value = ""; fieldError(f, e.message); });
  }
  // prefill: a visible question takes its value from the saved partial answers; a hidden one from the address
  var partial = D.partial || {};
  $all("[data-field]").forEach(function (el) {
    var f = el.getAttribute("data-field"), k = el.getAttribute("data-prefill");
    if (el.type === "file") return;
    if (el.multiple && Array.isArray(partial[f])) $all("option", el).forEach(function (option) { option.selected = partial[f].indexOf(option.value) >= 0; });
    else if (partial[f] !== undefined && partial[f] !== null) el.value = String(partial[f]);
    else if (k && q.get(k) !== null) el.value = q.get(k);
  });
  form.addEventListener("input", apply);
  form.addEventListener("change", function (e) { if (e.target && e.target.type === "file") upload(e.target); apply(); });
  form.addEventListener("submit", submit);
  document.getElementById("vf-next").addEventListener("click", function () { apply(); if (stepValid()) show(step + 1); });
  document.getElementById("vf-back").addEventListener("click", function () { show(step - 1); });
  apply();
  show(D.partialStep || 0);
  if (D.kind === "booking") {
    var tz = Intl.DateTimeFormat().resolvedOptions().timeZone, days = document.getElementById("vf-days"), times = document.getElementById("vf-times");
    var from = Date.now(), to = from + 14 * 86400000, byDay = {};
    var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: tz });
    var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: tz });
    function showDay(key, btn) {
      $all("button", days).forEach(function (b) { b.setAttribute("aria-pressed", String(b === btn)); });
      times.textContent = ""; slot = null;
      byDay[key].forEach(function (s) {
        var b = document.createElement("button"); b.type = "button"; b.textContent = fmtTime.format(s.startsAt); b.setAttribute("aria-pressed", "false");
        b.addEventListener("click", function () { $all("button", times).forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); }); slot = s.startsAt; form.hidden = false; say(""); });
        times.appendChild(b);
      });
    }
    fetch(at("/book/availability?slug=" + encodeURIComponent(D.slug) + "&tz=" + encodeURIComponent(tz) + "&from=" + from + "&to=" + to, "availability")).then(function (r) { return r.json(); }).then(function (j) {
      if (j.error || !j.data || !j.data.available) { say("Booking is not available right now. Please try again later.", true); return; }
      var slots = j.data.slots; if (!slots.length) { say("There are no open times in the next two weeks."); return; }
      var order = [];
      slots.forEach(function (s) { var k = fmtDay.format(s.startsAt); if (!byDay[k]) { byDay[k] = []; order.push(k); } byDay[k].push(s); });
      order.forEach(function (k, i) { var b = document.createElement("button"); b.type = "button"; b.textContent = k; b.setAttribute("aria-pressed", "false"); b.addEventListener("click", function () { showDay(k, b); }); days.appendChild(b); if (i === 0) showDay(k, b); });
    }, function () { say("Booking is not available right now. Please try again later.", true); });
  }
})();
`;

// ---- rendering ---------------------------------------------------------------------------------------------------

export interface RenderOpts {
  view: PublicFormView;
  page: "form" | "booking";
  nonce: string;
  /** the page's own address on the public path: its calls go there */ base?: string | undefined;
  captcha?: CaptchaWidget | undefined;
  uploads: boolean;
  link?: LinkQuestions | null;
  token?: string | undefined;
}

function fieldHtml(view: PublicFormView, f: PublicFormView["fields"][number], uploads: boolean): string {
  const name = esc(f.field);
  const prefill = f.prefillKey ? ` data-prefill="${esc(f.prefillKey)}"` : "";
  if (f.hidden)
    return `<div class="vf-field" data-for="${name}" hidden><input type="hidden" data-field="${name}"${prefill}></div>`;
  const required = f.required ? " data-always-required required" : "";
  const label = `<label for="vf-${name}">${esc(f.title ?? humanize(f.field))} <span class="vf-req"${f.required ? "" : " hidden"}>(required)</span></label>`;
  const wrap = (control: string): string => `<div class="vf-field" data-for="${name}">${label}${control}</div>`;
  if ((f.type === "relation" || f.type === "person") && !f.choices?.length)
    return wrap(
      '<p role="note">This question requires publisher-approved record choices. Ask the form owner for help.</p>',
    );
  if (
    f.type === "choice" ||
    f.type === "status" ||
    f.type === "multichoice" ||
    f.type === "relation" ||
    f.type === "person"
  ) {
    const multiple = f.type === "multichoice" || f.type === "relation"; // a relation can relate several records: pick any of the published ones
    return wrap(
      `<select id="vf-${name}" data-field="${name}"${multiple ? " multiple" : ""}${required}${prefill}>${multiple ? "" : '<option value="">Choose an option</option>'}${(f.choices ?? []).map((choice) => `<option value="${esc(choice.key)}">${esc(choice.title)}</option>`).join("")}</select>`,
    );
  }
  if (f.type === "boolean" || f.type === "bool" || f.type === "checkbox")
    return wrap(
      `<select id="vf-${name}" data-field="${name}"${required}${prefill}><option value="">Choose an answer</option><option value="true">Yes</option><option value="false">No</option></select>`,
    );
  const typed = (
    {
      number: "number",
      integer: "number",
      currency: "number",
      percent: "number",
      rating: "number",
      date: "date",
      datetime: "datetime-local",
      email: "email",
      phone: "tel",
      url: "url",
    } as Record<string, string>
  )[f.type ?? ""];
  if (typed)
    return wrap(
      `<input id="vf-${name}" type="${typed}" data-field="${name}"${required}${typed === "number" ? (f.type === "integer" || f.type === "rating" ? ' step="1"' : ' step="any"') : ""}${f.type === "rating" ? ' min="1" max="5"' : ""}${prefill}>`,
    );
  if (uploads && view.upload?.folderId !== undefined && view.upload.fields.includes(f.field)) {
    const accept = view.upload.types.length > 0 ? ` accept="${esc(view.upload.types.join(","))}"` : "";
    return `<div class="vf-field" data-for="${name}">${label}<input id="vf-${name}" type="file" data-field="${name}"${required}${accept}${prefill}><span class="vf-hint"></span></div>`;
  }
  if (
    (f.type === "file" || f.type === "files") &&
    (!uploads || !view.upload?.folderId || !view.upload.fields.includes(f.field))
  )
    return wrap("<p>File uploads are not configured for this form. Ask the form owner for help.</p>");
  const t =
    f.type === "longtext" || f.type === "richtext" || f.type === "markdown"
      ? { tag: "textarea", type: "text", autocomplete: undefined }
      : inputType(f.field);
  const auto = t.autocomplete ? ` autocomplete="${t.autocomplete}"` : "";
  const control =
    t.tag === "textarea"
      ? `<textarea id="vf-${name}" data-field="${name}" maxlength="10000"${required}${prefill}></textarea>`
      : `<input id="vf-${name}" type="${t.type}" data-field="${name}" maxlength="10000"${required}${auto}${prefill}>`;
  return `<div class="vf-field" data-for="${name}">${label}${control}</div>`;
}

/** The whole page as a string. Pure: the same view renders the same bytes, which is what the snapshot test holds. */
export function renderFormPage(o: RenderOpts): string {
  const { view, nonce } = o;
  const link = o.link ?? null;
  let fields = view.fields;
  if (link) {
    const asked = new Map(link.fields.map((f) => [f.field, f.step]));
    fields = fields.filter((f) => asked.has(f.field)).map((f) => ({ ...f, step: asked.get(f.field) ?? f.step }));
  }
  const steps = [...new Set(fields.map((f) => f.step))].sort((a, b) => a - b);
  const groups = (steps.length > 0 ? steps : [0]).map((n) => fields.filter((f) => f.step === n));
  // The author's own HTML (when valid): their markup, with the form's inputs where they placed <vyre-field>, and any question they did not place after it. Every question is one page then.
  const template = view.html ? checkFormHtml(view.html) : null;
  const authored = template && template.ok ? template : null;
  const body = authored
    ? `<fieldset data-step="0" style="border:0;margin:0;padding:0">${authoredBody(view, fields, authored.pieces, o.uploads)}</fieldset>`
    : groups
        .map(
          (g, i) =>
            `<fieldset data-step="${i}" style="border:0;margin:0;padding:0"${i === 0 ? "" : " hidden"}>${g.map((f) => fieldHtml(view, f, o.uploads)).join("")}</fieldset>`,
        )
        .join("");
  const cap = o.captcha && view.captcha ? o.captcha : undefined;
  const data = {
    ...(o.base ? { base: o.base } : {}),
    slug: view.slug,
    kind: view.kind,
    captcha: view.captcha,
    ...(view.logic ? { logic: view.logic } : {}),
    ...(view.thankYou ? { thankYou: view.thankYou } : {}),
    ...(view.upload ? { upload: { maxBytes: view.upload.maxBytes, types: view.upload.types } } : {}),
    ...(o.token ? { token: o.token } : {}),
    ...(link?.partial ? { partial: link.partial.answers, partialStep: link.partial.step ?? 0 } : {}),
  };
  const vars = themeVars(view.theme);
  const cover = safeImage(view.theme?.cover);
  const custom = (view.css ?? "").replaceAll("<", "\\3c ");
  const booking = o.page === "booking";
  const consent = view.consentText
    ? `<div class="vf-consent"><input id="vf-consent" type="checkbox" data-always-required required><label for="vf-consent" style="font-weight:400;margin:0">${esc(view.consentText)}</label></div>`
    : "";
  return `<!doctype html>
<html lang="en"${vars ? " data-themed" : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(view.name)}</title>
<style>${BASE_CSS}</style>
${vars ? `<style>:root{${vars}}</style>` : ""}
${custom ? `<style>${custom}</style>` : ""}
</head><body><main>
${cover ? `<img class="vf-cover" src="${esc(cover)}" alt="">` : ""}
<h1>${esc(view.name)}</h1>
<p id="vf-banner" class="vf-banner" role="status" hidden></p>
${booking ? `<div id="vf-days" class="vf-days" role="group" aria-label="Pick a day"></div><div id="vf-times" class="vf-times" role="group" aria-label="Pick a time"></div>` : ""}
<form id="vf-form" novalidate${booking ? " hidden" : ""}>
<p id="vf-count" class="vf-steps" aria-live="polite"></p>
${body}
${consent}
${cap ? `<div class="${esc(cap.className)}" data-sitekey="${esc(cap.siteKey)}"></div>` : ""}
<div class="vf-actions"><button type="button" id="vf-back" hidden>Back</button><button type="button" id="vf-next" class="vf-primary" hidden>Next</button><button type="submit" id="vf-send" class="vf-primary">${booking ? "Book" : "Send"}</button></div>
</form>
<p id="vf-thanks" class="vf-banner" role="status" hidden></p>
</main>
<script type="application/json" id="vf-data">${jsonIn(data)}</script>
${cap ? `<script src="${esc(cap.scriptUrl)}" async defer></script>` : ""}
<script nonce="${nonce}">${SCRIPT}</script>
${authoredJs(view) ? `<script nonce="${nonce}">${authoredJs(view)}</script>` : ""}
</body></html>
`;
}

/** The author's pieces with the form's inputs in place. Links that open a new tab get rel="noopener noreferrer". */
function authoredBody(
  view: PublicFormView,
  fields: PublicFormView["fields"],
  pieces: readonly ({ type: "html"; html: string } | { type: "field"; name: string })[],
  uploads: boolean,
): string {
  const byName = new Map(fields.map((f) => [f.field, f]));
  const placed = new Set<string>();
  let out = "";
  for (const p of pieces) {
    if (p.type === "html") {
      out += p.html.replace(/(<a\b[^>]*?)target="_blank"/g, '$1target="_blank" rel="noopener noreferrer"');
      continue;
    }
    const f = byName.get(p.name);
    if (f) {
      placed.add(p.name);
      out += fieldHtml(view, f, uploads);
    } // a name that is no longer a question (Build removed it) is simply not drawn
  }
  for (const f of fields) if (!placed.has(f.field)) out += fieldHtml(view, f, uploads);
  return out;
}

/** The author's script, only when it passes the same bounds as a save. */
function authoredJs(view: PublicFormView): string {
  return view.js && checkFormJs(view.js).ok ? view.js : "";
}

// ---- the route ---------------------------------------------------------------------------------------------------

function policyHeader(nonce: string, cap?: CaptchaWidget, sandboxed = false, connect = "'self'"): string {
  const origin = cap ? new URL(cap.scriptUrl).origin : "";
  return [
    // A form with its author's own JavaScript runs in an opaque origin: it cannot read this Space's storage or tokens when a signed-in member opens the page, and it reaches only the public form addresses (which allow any origin)
    ...(sandboxed ? ["sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"] : []),
    "default-src 'none'",
    `script-src 'nonce-${nonce}'${origin ? ` ${origin}` : ""}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src data:",
    `connect-src ${connect}`,
    `frame-src ${origin || "'none'"}`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors *",
  ].join("; ");
}

export function createFormsPageRoute(deps: FormsPageDeps): {
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
} {
  const perMinute = deps.perMinute ?? DEFAULT_PER_MINUTE;
  const uploadsPerMinute = deps.uploadsPerMinute ?? DEFAULT_UPLOADS_PER_MINUTE;
  const submitsPerMinute = deps.submitsPerMinute ?? DEFAULT_SUBMITS_PER_MINUTE;
  const clock = deps.now ?? Date.now;
  const hits = new Map<string, number[]>();

  /** Per-source page budget (ruling 64): one address cannot spend another's. A refused view is not counted, so a flood does not extend its own wait. */
  function allowed(source: string, bucket: "page" | "upload" | "submit" = "page"): number {
    const t = clock();
    const limit = bucket === "page" ? perMinute : bucket === "upload" ? uploadsPerMinute : submitsPerMinute;
    const key = `${bucket}:${source}`;
    const mine = (hits.get(key) ?? []).filter((at) => at > t - 60_000);
    if (mine.length >= limit) {
      hits.set(key, mine);
      return Math.max(1, Math.ceil(((mine[0] as number) + 60_000 - t) / 1000));
    }
    mine.push(t);
    hits.set(key, mine);
    if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((at) => at > t - 60_000)) hits.delete(k);
    return 0;
  }

  function reply(
    res: http.ServerResponse,
    code: ErrorCode,
    status: number,
    message?: string,
    extra: Record<string, string> = {},
  ): void {
    const body = JSON.stringify({ error: makeError(code, TRACE, message ? { message } : {}) });
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
      ...extra,
    });
    res.end(body);
  }

  function callerOf(req: http.IncomingMessage): { caller: PageCaller; source: string } {
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(", ") : v;
    headers["x-vyre-remote"] = req.socket.remoteAddress ?? "";
    const source = sourceOf(headers);
    return { caller: { kind: "actor", id: `act_anon_${sha256Hex(source).slice(0, 16)}` }, source };
  }

  async function page(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    method: string,
    kind: "f" | "book",
    slug: string,
    query: URLSearchParams,
  ): Promise<void> {
    const { caller, source } = callerOf(req);
    const wait = allowed(source);
    if (wait > 0)
      return reply(res, "rate_limit.exceeded", 429, "Too many page views just now. Try again in a minute.", {
        "retry-after": String(wait),
      });
    const view = await deps.read(slug, kind === "f" ? "form" : "booking", caller);
    if (!view) return reply(res, "validation.not_found", 404, "That form is not open.");
    let link: LinkQuestions | null = null;
    const token = query.get("t") ?? undefined;
    if (view.kind === "one_use" || token !== undefined) {
      if (token === undefined || !deps.link)
        return reply(res, "auth.invalid_code", 403, "This form opens only from the link that was sent to you.");
      link = await deps.link(slug, token, caller);
      if (!link) return reply(res, "auth.invalid_code", 403, "This link is not valid any more. Ask for a new one.");
    }
    const nonce = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(16))).toString("base64");
    // the public path sets this itself (host/src/routes/public-path.ts): the page's own address, which is where its calls go, and the origin they may reach from an opaque page
    const base = typeof req.headers["x-vyre-public-base"] === "string" ? req.headers["x-vyre-public-base"] : undefined;
    const origin = typeof req.headers["x-vyre-public-origin"] === "string" ? req.headers["x-vyre-public-origin"] : "";
    const html = renderFormPage({
      view,
      page: kind === "f" ? "form" : "booking",
      nonce,
      captcha: deps.captcha,
      uploads: deps.upload !== undefined,
      link,
      token,
      ...(base ? { base } : {}),
    });
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-length": Buffer.byteLength(html),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": policyHeader(
        nonce,
        view.captcha ? deps.captcha : undefined,
        authoredJs(view) !== "",
        base && origin ? `'self' ${origin}` : "'self'",
      ),
      "referrer-policy": "strict-origin-when-cross-origin",
    });
    res.end(method === "HEAD" ? undefined : html);
  }

  /** A public capability for a visitor with no session (POST /f/submit, POST /book/create, GET /book/availability). */
  async function publicCall(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    def: (typeof CAPS)[string],
  ): Promise<void> {
    const { caller, source } = callerOf(req);
    const wait = allowed(source, "submit");
    if (wait > 0)
      return reply(res, "rate_limit.exceeded", 429, "Too many submissions just now. Try again in a minute.", {
        "retry-after": String(wait),
      });
    let input: Record<string, unknown> = {};
    if (def.method === "GET") {
      const q = url.searchParams;
      input = {
        slug: q.get("slug") ?? "",
        tz: q.get("tz") ?? "",
        from: Number(q.get("from")),
        to: Number(q.get("to")),
      };
    } else {
      if (Number(req.headers["content-length"] ?? "0") > BODY_CAP)
        return reply(res, "validation.too_large", 413, "That is too large to send.", { connection: "close" });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > BODY_CAP) {
          reply(res, "validation.too_large", 413, "That is too large to send.", { connection: "close" });
          req.destroy();
          return;
        }
        chunks.push(c as Buffer);
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
        input = parsed as Record<string, unknown>;
      } catch {
        return reply(res, "validation.bad_input", 400, "The request body is not JSON.");
      }
    }
    // who the visitor is comes from the socket, never from what the client sent
    delete input["visitor"];
    if (def.cap === "forms.submit") input["visitor"] = caller.id;
    if (def.method === "POST" && typeof input["idempotencyKey"] !== "string")
      input["idempotencyKey"] = globalThis.crypto.randomUUID();
    // the trace id comes from a signed-out visitor, so it is untrusted: only "<32 lowercase hex>-<16 lowercase hex>" with neither part all zeros is kept; anything else gets a fresh id from the
    // pipeline and the rejected value is never echoed back
    const sent = /^([0-9a-f]{32})-([0-9a-f]{16})$/.exec(String(req.headers["x-vyre-trace"] ?? ""));
    const trace =
      sent && !/^0+$/.test(sent[1] as string) && !/^0+$/.test(sent[2] as string)
        ? { traceId: sent[1] as string, spanId: sent[2] as string }
        : undefined;
    try {
      const data = await deps.call!(def.cap, input, caller, trace);
      const body = JSON.stringify({ data });
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
        ...(trace ? { "x-vyre-trace": `${trace.traceId}-${trace.spanId}` } : {}),
      });
      res.end(body);
    } catch (e) {
      const err = (e as { error?: { code?: string } }).error;
      if (err?.code === undefined || !isKnownCode(err.code)) throw e;
      const body = JSON.stringify({ error: err });
      res.writeHead(httpOf(err.code), {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
      });
      res.end(body);
    }
  }

  async function upload(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    slug: string,
    token: string | undefined,
  ): Promise<void> {
    const { caller, source } = callerOf(req);
    const wait = Math.max(allowed(source), allowed(source, "upload"));
    if (wait > 0)
      return reply(res, "rate_limit.exceeded", 429, "Too many uploads just now. Try again in a minute.", {
        "retry-after": String(wait),
      });
    const view = await deps.read(slug, "form", caller);
    if (!view || !deps.upload || !view.upload?.folderId)
      return reply(res, "validation.not_found", 404, "That form is not open.");
    const policy = view.upload;
    const cap = Math.min(policy?.maxBytes ?? UPLOAD_CAP, UPLOAD_CAP);
    const declared = Number(req.headers["content-length"] ?? "NaN");
    if (Number.isFinite(declared) && declared > cap)
      return reply(res, "validation.too_large", 413, `That file is over the ${Math.floor(cap / 1024)} KB limit.`);
    let name = "upload";
    try {
      name =
        decodeURIComponent(String(req.headers["x-file-name"] ?? "upload"))
          .replace(/[\\/\0]/g, "_")
          .slice(0, 200) || "upload";
    } catch {
      /* keep the default */
    }
    const type =
      String(req.headers["content-type"] ?? "application/octet-stream")
        .split(";")[0]
        ?.trim()
        .toLowerCase() ?? "application/octet-stream";
    if (policy && !typeAllowed(policy.types, type, name))
      return reply(res, "validation.bad_input", 415, "That kind of file is not accepted here.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > cap) {
        reply(res, "validation.too_large", 413, `That file is over the ${Math.floor(cap / 1024)} KB limit.`, {
          connection: "close",
        });
        req.destroy();
        return;
      }
      chunks.push(c as Buffer);
    }
    if (size === 0) return reply(res, "validation.bad_input", 400, "That file is empty.");
    let fileId: string;
    try {
      fileId = await deps.upload(
        slug,
        { name, type, bytes: new Uint8Array(Buffer.concat(chunks)), folderId: view.upload.folderId },
        caller,
        token,
      );
    } catch (e) {
      // the forms module's own refusals (this form takes no more files today) keep their code and status
      const err = (e as { error?: { code?: string; message?: string } }).error;
      if (err?.code !== undefined && isKnownCode(err.code)) return reply(res, err.code, httpOf(err.code), err.message);
      throw e;
    }
    const body = JSON.stringify({ data: { fileId } });
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
    });
    res.end(body);
  }

  /** The public form addresses answer any origin, without credentials: a page with its author's script runs in an opaque origin and still has to post its answers. */
  function cors(req: http.IncomingMessage, res: http.ServerResponse, methods: string): boolean {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-expose-headers", "x-vyre-trace, retry-after");
    if ((req.method ?? "").toUpperCase() !== "OPTIONS") return false;
    res.writeHead(204, {
      "access-control-allow-methods": `${methods}, OPTIONS`,
      "access-control-allow-headers": "content-type, x-file-name, x-vyre-trace",
      "access-control-max-age": "600",
      "content-length": "0",
    });
    res.end();
    return true;
  }

  return {
    handle(req, res) {
      const url = safeUrl(req.url, "http://vyred");
      const method = (req.method ?? "GET").toUpperCase();
      const cap = CAPS[url.pathname];
      if (cap && deps.call && cors(req, res, cap.method)) return true;
      if (!cap && UPLOAD.test(url.pathname) && cors(req, res, "POST")) return true;
      if (cap && deps.call) {
        if (method !== cap.method) {
          reply(res, "validation.bad_input", 405, `This address takes ${cap.method}.`, { allow: cap.method });
          return true;
        }
        void publicCall(req, res, url, cap).catch(() => {
          if (!res.headersSent) reply(res, "internal.unexpected", 500);
          else res.end();
        });
        return true;
      }
      const up = UPLOAD.exec(url.pathname);
      const m = PAGE.exec(url.pathname);
      if (!up && !m) return false;
      if (m && RESERVED.has(m[2] as string)) return false;
      const fail500 = (): void => {
        if (!res.headersSent) reply(res, "internal.unexpected", 500);
        else res.end();
      };
      if (up) {
        if (method !== "POST") {
          reply(res, "validation.bad_input", 405, "Files are sent with POST.", { allow: "POST" });
          return true;
        }
        void upload(req, res, up[1] as string, url.searchParams.get("t") ?? undefined).catch(fail500);
        return true;
      }
      if (method !== "GET" && method !== "HEAD") {
        // POST /f/submit and /book/create are the gateway's; only the page's own address is refused here
        reply(res, "validation.bad_input", 405, "This address is read with GET.", { allow: "GET, HEAD" });
        return true;
      }
      void page(
        req,
        res,
        method,
        (m as RegExpExecArray)[1] as "f" | "book",
        (m as RegExpExecArray)[2] as string,
        url.searchParams,
      ).catch(fail500);
      return true;
    },
  };
}
