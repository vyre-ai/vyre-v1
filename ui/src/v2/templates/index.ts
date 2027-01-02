// Templates: the list, what one adds, Install, and saving your own record type or automation as one. templates.install goes through the Kit install, so a yes is asked where one is needed.
import { dateIn, deviceZone, partsIn } from "../../../../lib/zones.ts";
import { esc as E } from "../settings/esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { CapMap } from "../../../../generated/types.ts";

type Row = CapMap["templates.list"]["out"]["templates"][number];
type Preview = CapMap["templates.preview"]["out"];

const kindWord = (k: string): string => (k.charAt(0).toUpperCase() + k.slice(1)).replace("_", " ");
const said = (e: unknown): string => {
  const s = (e as { sentence?: unknown } | null)?.sentence;
  return typeof s === "string" && s ? s : "That did not work. Try again.";
};

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let gone = false;
  let list: Row[] | null | undefined;
  let failed = false;
  let openId = "";
  let preview: Preview | null = null;
  let previewFailed = false;
  let note = "";
  let bad = false;
  let busy = false;
  let saving = false;
  let title = "";
  let kind: "record_type" | "automation" = "record_type";
  let ref = "";
  let sources: { key: string; title: string }[] | null | undefined;
  let designs: CapMap["email_builder.list"]["out"]["emails"] | null | undefined;
  const ac = new AbortController();

  el.classList.add("v2", "v2-templates");

  const lines = (title: string, names: readonly string[]): string => (names.length ? `<p class="tp-add"><b>${title}</b> ${names.map(E).join(", ")}</p>` : "");

  const detail = (): string => {
    if (previewFailed) return `<p class="tp-q">What it adds could not be read.</p>`;
    if (!preview) return `<p class="tp-q">Reading what it adds.</p>`;
    return `${lines("Adds", preview.template.adds)}${lines("Kinds of record", preview.record_types)}${lines("Web addresses it reaches", preview.domains)}${lines("Vault entries it needs", preview.vaultNames)}<button class="tp-btn" data-a="install"${busy ? ' aria-disabled="true"' : ""}>Install</button>`;
  };

  const option = (value: string, label: string, now: string): string => `<option value="${E(value)}"${value === now ? " selected" : ""}>${E(label)}</option>`;

  const form = (): string => {
    if (!saving) return `<button class="tp-btn quiet" data-a="new">Save your own as a template</button>`;
    const what = kind === "record_type" ? "record type" : "automation";
    const pick = sources === undefined ? `<p class="tp-q">Loading.</p>`
      : sources === null ? `<p class="tp-q">Could not be read. <button class="tp-w" data-a="sources">Try again</button></p>`
      : !sources.length ? `<p class="tp-q">Create ${kind === "record_type" ? "a record type" : "an automation"} first, then save it here.</p>`
      : `<label>Which ${what}<select class="tp-in" data-f="ref">${option("", "Choose one", ref)}${sources.map((s) => option(s.key, s.title, ref)).join("")}</select></label>`;
    return `<div class="tp-form"><label>Name<input class="tp-in" data-f="title" value="${E(title)}" maxlength="120"></label><label>Keep a<select class="tp-in" data-f="kind">${option("record_type", "Record type", kind)}${option("automation", "Automation", kind)}</select></label>${pick}<div class="tp-acts"><button class="tp-btn" data-a="save"${busy ? ' aria-disabled="true"' : ""}>Save</button><button class="tp-btn quiet" data-a="cancel">Cancel</button></div></div>`;
  };

  const body = (): string => {
    const top = `<h1>Templates</h1>${note ? `<p class="${bad ? "tp-err" : "tp-note"}">${E(note)}</p>` : ""}${failed || list === undefined ? "" : form()}`;
    if (failed) return `${top}<p class="tp-q">Templates could not be read. <button class="tp-w" data-a="retry">Try again</button></p>`;
    if (list === undefined) return `${top}<p class="tp-q">Loading templates.</p>`;
    if (!list?.length) return `${top}<p class="tp-q">No templates yet.</p>`;
    return `${top}<ul class="tp-list">${list.map((t) => `<li><button class="tp-row" data-a="open" data-id="${E(t.templateId)}" aria-expanded="${t.templateId === openId}"><b>${E(t.title)}</b><span>${E(`${kindWord(t.kind)}. ${t.summary}`)}</span></button>${t.templateId === openId ? `<div class="tp-d">${detail()}</div>` : ""}</li>`).join("")}</ul>`;
  };

  const emails = (): string => {
    if (!ctx.emailDesigns || saving) return "";
    const rows = designs === undefined ? `<p class="tp-q">Reading your email designs.</p>`
      : designs === null ? `<p class="tp-q">Your email designs could not be read. <button class="tp-w" data-a="emails">Try again</button></p>`
      : designs.length === 0 ? `<p class="tp-q">No email designs yet.</p>`
      : `<ul class="tp-list">${designs.map((d) => `<li><button class="tp-row" data-a="email" data-id="${E(d.emailId)}"><b>${E(d.name || "Untitled email")}</b><span>${E(`Changed ${`${dateIn(d.updatedAt, deviceZone())} ${partsIn(d.updatedAt, deviceZone()).year}`}`)}</span></button></li>`).join("")}</ul>`;
    return `<section class="tp-mail"><h2>Email designs</h2><button class="tp-btn quiet" data-a="email">New email</button>${rows}</section>`;
  };

  const readDesigns = async (): Promise<void> => {
    if (!ctx.emailDesigns) return;
    try {
      const got = (await ctx.data.get("templates.designs")) as CapMap["email_builder.list"]["out"] | null;
      designs = got?.emails ?? null;
    } catch { designs = null; }
    draw();
  };

  const design = async (id: string | undefined): Promise<void> => {
    await ctx.emailDesigns?.open(id);
    if (!gone) await readDesigns();
  };

  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const top = el.scrollTop;
    el.innerHTML = `<div class="tp">${body()}${emails()}</div>`; // standard-ok: every value from data goes through esc()
    el.scrollTop = top;
  };

  const read = async (): Promise<void> => {
    failed = false;
    try {
      const got = (await ctx.data.get("templates.list")) as CapMap["templates.list"]["out"] | null;
      list = got?.templates ?? null;
    } catch { failed = true; }
    draw();
  };

  const open = async (id: string): Promise<void> => {
    openId = openId === id ? "" : id;
    preview = null; previewFailed = false; note = "";
    draw();
    if (!openId) return;
    try {
      const got = (await ctx.data.get("templates.preview", { templateId: id })) as Preview | null;
      if (openId !== id) return;
      preview = got;
      previewFailed = !got;
    } catch { if (openId === id) previewFailed = true; }
    draw();
  };

  const install = async (): Promise<void> => {
    const row = list?.find((t) => t.templateId === openId);
    if (!row || busy) return;
    busy = true; note = ""; bad = false; draw();
    try {
      const out = (await ctx.data.act("templates.install", { templateId: row.templateId })) as { status?: string; installed?: unknown[] } | null;
      note = out?.status === "held" ? `Installing ${row.title} is waiting for a yes before it happens.` : `Installed ${row.title}.`;
    } catch (e) { note = said(e); bad = true; }
    busy = false;
    draw();
  };

  const readSources = async (): Promise<void> => {
    const asked = kind;
    sources = undefined;
    draw();
    let got: { key: string; title: string }[] | null = null;
    try {
      if (asked === "record_type") {
        const out = (await ctx.data.get("templates.types")) as CapMap["schema.types.list"]["out"] | null;
        got = out ? out.types.filter((t) => !t.system && !t.syncedFrom && (!t.scope || t.scope === "space")).map((t) => ({ key: t.key, title: t.title })) : null;
      } else {
        const out = (await ctx.data.get("templates.automations")) as CapMap["automations.list"]["out"] | null;
        got = out ? out.automations.map((a) => ({ key: a.id, title: a.name })) : null;
      }
    } catch { got = null; }
    if (asked !== kind) return;
    sources = got;
    draw();
  };

  const save = async (): Promise<void> => {
    if (busy) return;
    const name = title.trim();
    if (!name || !ref) { note = "Give it a name and choose what to keep."; bad = true; draw(); return; }
    busy = true; note = ""; bad = false; draw();
    try {
      const out = (await ctx.data.act("templates.save", { title: name, kind, ref })) as { status?: string } | null;
      note = out?.status === "held" ? `Saving ${name} is waiting for a yes before it happens.` : `Saved ${name} as a template.`;
      saving = false; title = ""; ref = "";
      await read();
    } catch (e) { note = said(e); bad = true; }
    busy = false;
    draw();
  };

  const field = (e: Event): void => {
    const f = e.target as HTMLInputElement;
    if (f.dataset["f"] === "title") title = f.value;
    else if (f.dataset["f"] === "ref") ref = f.value;
    else if (f.dataset["f"] === "kind" && f.value !== kind) {
      kind = f.value === "automation" ? "automation" : "record_type";
      ref = "";
      void readSources();
    }
  };
  el.addEventListener("input", field, { signal: ac.signal });
  el.addEventListener("change", field, { signal: ac.signal });

  el.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
    if (!b || !el.contains(b)) return;
    const a = b.dataset["a"];
    if (a === "open") void open(b.dataset["id"] ?? "");
    else if (a === "install") void install();
    else if (a === "new") { saving = true; note = ""; void readSources(); }
    else if (a === "cancel") { saving = false; note = ""; draw(); }
    else if (a === "sources") void readSources();
    else if (a === "save") void save();
    else if (a === "email") void design(b.dataset["id"]);
    else if (a === "emails") { designs = undefined; draw(); void readDesigns(); }
    else if (a === "retry") { list = undefined; draw(); void read(); }
  }, { signal: ac.signal });

  draw();
  void read();
  void readDesigns();

  return {
    update(next: SurfaceCtx) { ctx = next; draw(); },
    unmount() { gone = true; ac.abort(); el.replaceChildren(); },
  };
}
