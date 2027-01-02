import { checkFormHtml, checkFormJs } from "../../../../../../lib/form-source.ts";
import { choicesOf, previewLogic } from "./form-design.ts";
import type { Choice, PreviewField } from "./form-design.ts";
const escape = (v: string): string =>
  v
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
/** html and js are the form\'s own source (lib/form-source.ts): the preview draws them as the public page will, with readonly inputs. */
export interface PreviewOptions {
  html?: string;
  js?: string;
  theme?: Record<string, unknown>;
  logic?: unknown;
  answers?: Record<string, unknown>;
  relations?: Record<string, Choice[]>;
  step?: number;
}
const safeCss = (v: unknown): string =>
  typeof v === "string" && /^[#\w\s.,%()'"/-]{1,80}$/.test(v) && !/url\s*\(|expression|@import/i.test(v)
    ? v.trim()
    : "";
function control(field: PreviewField, answer: unknown, relation: readonly Choice[] = []): string {
  const attr = `data-field="${escape(field.key)}"`,
    value = escape(answer === undefined ? "" : String(answer));
  const opts = field.type === "relation" || field.type === "person" ? relation : choicesOf(field);
  if (["choice", "status", "person"].includes(field.type))
    return `<select ${attr} disabled><option value="">Choose ${field.type === "relation" ? "a record" : field.type === "person" ? "a person" : "an option"}</option>${opts.map((o) => `<option value="${escape(o.key)}"${String(answer) === o.key ? " selected" : ""}>${escape(o.title)}</option>`).join("")}</select>${(field.type === "relation" || field.type === "person") && !relation.length ? "<small>No public choices published yet</small>" : ""}`;
  if (field.type === "multichoice" || field.type === "relation")
    return `<div ${attr} class="choices">${opts.map((o) => `<label class="check"><input type="checkbox" disabled${Array.isArray(answer) && answer.includes(o.key) ? " checked" : ""}>${escape(o.title)}</label>`).join("")}</div>${field.type === "relation" && !relation.length ? "<small>No public choices published yet</small>" : ""}`;
  if (["bool", "boolean", "checkbox"].includes(field.type))
    return `<label class="check"><input ${attr} type="checkbox" disabled${answer === true || answer === "true" ? " checked" : ""}>Yes</label>`;
  if (["longtext", "richtext", "markdown"].includes(field.type))
    return `<textarea ${attr} readonly>${value}</textarea>`;
  const type =
    (
      {
        email: "email",
        phone: "tel",
        url: "url",
        number: "number",
        integer: "number",
        currency: "number",
        percent: "number",
        rating: "number",
        date: "date",
        datetime: "datetime-local",
        time: "time",
        file: "file",
        files: "file",
        sealed: "password",
      } as Record<string, string>
    )[field.type] ?? "text";
  return `<input ${attr} type="${type}"${type === "file" ? " disabled" : ` readonly value="${value}"`} placeholder="${field.type === "email" ? "you@example.com" : "Your answer"}">`;
}
export function formPreviewHtml(
  title: string,
  fields: readonly PreviewField[],
  modes: readonly { field: string; mode: string; step?: number }[],
  consent: string,
  css: string,
  options: PreviewOptions = {},
): string {
  const theme = options.theme ?? {},
    state = previewLogic(options.logic, options.answers ?? {});
  const chosen = safeCss(theme.accent),
    background = safeCss(theme.background) || "#ffffff",
    ink = safeCss(theme.text) || "#0d0d0d",
    accent = chosen || ink,
    font = safeCss(theme.font) || "-apple-system,BlinkMacSystemFont,Arial,sans-serif",
    radius = safeCss(theme.radius) || "10px",
    width = safeCss(theme.maxWidth) || "760px";
  const cover =
    typeof theme.cover === "string" && /^https:\/\/[^\s"'<>()\\]{1,500}$/.test(theme.cover) ? theme.cover : null;
  const visible = modes
    .filter(
      (m) =>
        m.mode !== "hide" &&
        (options.step === undefined || (m.step ?? 0) === options.step) &&
        !state.hidden.has(m.field),
    )
    .flatMap((m) => {
      const field = fields.find((f) => f.key === m.field);
      return field ? [field] : [];
    });
  const one = (f: PreviewField): string =>
    `<div class="question"><label>${escape(f.title)}${f.required || state.required.has(f.key) ? ' <span class="required">*</span>' : ""}</label>${modes.find((m) => m.field === f.key)?.mode === "show" ? `<span class="prefill">${escape(String(options.answers?.[f.key] ?? "Prefilled value"))}</span>` : control(f, options.answers?.[f.key], options.relations?.[f.key])}</div>`;
  // the author's HTML, when it passes the same check as a save: their markup with the form's inputs where they placed them, and any question they did not place after it
  const template = options.html ? checkFormHtml(options.html) : null,
    authored = template && template.ok ? template : null;
  const placed = new Set<string>();
  const questions = authored
    ? authored.pieces
        .map((p) => {
          if (p.type === "html")
            return p.html.replace(/(<a\b[^>]*?)target="_blank"/g, '$1target="_blank" rel="noopener noreferrer"');
          const f = visible.find((v) => v.key === p.name);
          if (!f) return "";
          placed.add(f.key);
          return one(f);
        })
        .join("") +
      visible
        .filter((f) => !placed.has(f.key))
        .map(one)
        .join("")
    : visible.map(one).join("");
  const script = options.js && checkFormJs(options.js).ok ? options.js : "";
  // No form submissions and no network. Script runs only when the author wrote some, in a sandboxed frame without the Space origin. Custom CSS cannot terminate its style element. Cover images load only over HTTPS.
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; ${script ? "script-src 'unsafe-inline'; " : ""}img-src https:; form-action 'none'; base-uri 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--fa:${accent};--fbg:${background};--fink:${ink};--fr:${radius}}body{margin:0;background:#f2f2f0;color:var(--fink);font:13px/1.5 ${font};padding:24px}.paper{max-width:${width};margin:auto;background:var(--fbg);border-radius:14px;overflow:hidden;border:1px solid #e5e5e5}.cover{height:96px;background:linear-gradient(120deg,var(--fa),color-mix(in srgb,var(--fa) 50%,#fff))}.cover img{width:100%;height:100%;object-fit:cover}main{padding:28px}h1{font-size:25px;letter-spacing:-.5px;margin:16px 0 24px}.dim,small{font-size:11.5px;color:#8a8a8f}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 18px}.question{display:flex;flex-direction:column;gap:7px}.authored{display:block}.authored .question{margin:0 0 16px}label{display:block}input,select,textarea{min-height:40px;box-sizing:border-box;width:100%;min-width:0;border:1px solid #ddd;border-radius:var(--fr);padding:8px 12px;font:inherit;color:var(--fink);background:var(--fbg)}select:disabled{opacity:1;color:var(--fink)}textarea{min-height:100px}.check{display:flex;align-items:center;gap:7px}.check input{width:16px;min-height:16px}.choices{display:flex;flex-direction:column;gap:8px}.empty{padding:24px;border:1px dashed #ccc;border-radius:var(--fr)}button{border:0;border-radius:var(--fr);background:var(--fa);color:${chosen ? "white" : "var(--fbg)"};padding:10px 18px;margin-top:20px}p{margin-top:24px}.required{color:var(--fa)}@media(max-width:450px){body{padding:16px}main{padding:20px}.fields{grid-template-columns:1fr}}</style><style>${css.replace(/</g, "\\3c ")}</style></head><body><div class="paper">${cover || chosen ? `<div class="cover">${cover ? `<img alt="Form cover" referrerpolicy="no-referrer" src="${escape(cover)}">` : ""}</div>` : ""}<main><span class="dim">Form preview</span><h1>${escape(title)}</h1><form id="vf-form" onsubmit="return false"><div class="fields${authored ? " authored" : ""}">${questions}</div></form>${questions ? "" : '<div class="empty">No visible questions on this page. Choose Ask beside a field or adjust its condition.</div>'}${consent ? `<p>${escape(consent)}</p>` : ""}<button disabled>Submit</button><p class="dim">Preview only. Answers are not submitted.</p></main></div>${script ? `<script>${script}</script>` : ""}</body></html>`;
}
