// Templates: the list, what one adds, and Install. templates.install goes through the Kit install, so a yes is asked where one is needed.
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
  const ac = new AbortController();

  el.classList.add("v2", "v2-templates");

  const lines = (title: string, names: readonly string[]): string => (names.length ? `<p class="tp-add"><b>${title}</b> ${names.map(E).join(", ")}</p>` : "");

  const detail = (): string => {
    if (previewFailed) return `<p class="tp-q">What it adds could not be read.</p>`;
    if (!preview) return `<p class="tp-q">Reading what it adds.</p>`;
    return `${lines("Adds", preview.template.adds)}${lines("Kinds of record", preview.record_types)}${lines("Web addresses it reaches", preview.domains)}${lines("Vault entries it needs", preview.vaultNames)}<button class="tp-btn" data-a="install"${busy ? ' aria-disabled="true"' : ""}>Install</button>`;
  };

  const body = (): string => {
    const top = `<h1>Templates</h1>${note ? `<p class="${bad ? "tp-err" : "tp-note"}">${E(note)}</p>` : ""}`;
    if (failed) return `${top}<p class="tp-q">Templates could not be read. <button class="tp-w" data-a="retry">Try again</button></p>`;
    if (list === undefined) return `${top}<p class="tp-q">Loading templates.</p>`;
    if (!list?.length) return `${top}<p class="tp-q">No templates yet.</p>`;
    return `${top}<ul class="tp-list">${list.map((t) => `<li><button class="tp-row" data-a="open" data-id="${E(t.templateId)}" aria-expanded="${t.templateId === openId}"><b>${E(t.title)}</b><span>${E(`${kindWord(t.kind)}. ${t.summary}`)}</span></button>${t.templateId === openId ? `<div class="tp-d">${detail()}</div>` : ""}</li>`).join("")}</ul>`;
  };

  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const top = el.scrollTop;
    el.innerHTML = `<div class="tp">${body()}</div>`; // standard-ok: every value from data goes through esc()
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

  el.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
    if (!b || !el.contains(b)) return;
    const a = b.dataset["a"];
    if (a === "open") void open(b.dataset["id"] ?? "");
    else if (a === "install") void install();
    else if (a === "retry") { list = undefined; draw(); void read(); }
  }, { signal: ac.signal });

  draw();
  void read();

  return {
    update(next: SurfaceCtx) { ctx = next; draw(); },
    unmount() { gone = true; ac.abort(); el.replaceChildren(); },
  };
}
