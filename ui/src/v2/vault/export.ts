// Export as a .env file. The server makes a link that works once; the person copies it. The link is held in this closure and never written into the page.
// A held export (the Gate's answer) says nothing was exported. After someone approves, Get my link asks the server for a fresh link, which only the person who asked can have.
import { esc } from "../esc.ts";
import { whoName } from "../../../../lib/who.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Done, OpenLink, Life } from "./queries.ts";
import type { Secret } from "./secret.ts";
import type { VItem } from "./queries.ts";

export interface Exporting {
  step: "choose" | "ready" | "held";
  /** one item, or left out for the items only the person owns */
  item?: { id: string; name: string; folderId: string } | undefined;
  life: Life;
  copied: boolean;
  /** the link was fetched after an approval, so how long it lasts is not known here */
  fetched?: boolean;
  msg: string;
  open: OpenLink[];
}

const LIVES: [Life, string][] = [["1h", "1 hour"], ["1d", "1 day"], ["7d", "7 days"]];
const lifeWords = (l: Life) => LIVES.find((x) => x[0] === l)![1];
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);
const button = (a: string, words: string, cls = "", extra = "") => `<button class="vt-btn${cls ? " " + cls : ""}" data-a="${a}"${extra}>${esc(words)}</button>`;
const card = (title: string, sub: string, body: string) => `<div class="vt-got vt-ask"><div class="vt-got-h"><div class="vt-got-t"><b>${esc(title)}</b><span>${esc(sub)}</span></div></div>${body}</div>`;

function openLinks(links: OpenLink[], nameOf: (id: string) => string): string {
  return links.map((l) => `<div class="vt-pick" style="cursor:default"><span class="nm">A link that stops working on ${day(l.expiresAt)}${l.by ? `, made by ${esc(nameOf(l.by))}` : ""}</span>${button("exportstop", "Stop it", "sm plain", ` data-id="${esc(l.id)}"`)}</div>`).join("");
}

export function exportCard(a: Exporting | null, nameOf: (id: string) => string = (id) => whoName(id, undefined)): string {
  if (!a) return "";
  if (a.step === "ready") return card("Your link is ready", `It works once${a.fetched ? "" : ` and stops working after ${lifeWords(a.life)}`}. Anyone who has it can read the values. Do not send it to anyone who should not see them.`,
    `<div class="vt-acts">${a.copied ? `<span class="vt-ok" role="status">Copied</span>` : ""}${button("askno", "Done", "plain")}${button("exportcopy", "Copy link", "pri")}</div>`);
  const said = a.msg ? `<p class="vt-note" role="status">${esc(a.msg)}</p>` : "";
  if (a.step === "held") return card("Waiting for approval. Nothing has been exported.", "When someone has approved it, get your link here.", `${said}<div class="vt-acts">${button("askno", "Close", "plain")}${button("exportget", "Get my link", "pri")}</div>`);
  const title = a.item ? `Export ${a.item.name} to a .env file?` : "Export the items only you own to a .env file?";
  const sub = a.item ? "The file holds this item's values." : "The file holds their values. Shared items are not in it.";
  const lives = LIVES.map(([k, words]) => button("explife", words, a.life === k ? "sm pri" : "sm", ` data-k="${k}" aria-pressed="${a.life === k}"`)).join("");
  return card(title, `${sub} You get a link that works once. An agent cannot export.`,
    `${said}<div class="vt-acts"><span class="vt-dim">Link lasts</span>${lives}</div>${a.open.length ? `<div class="vt-who">${openLinks(a.open, nameOf)}</div>` : ""}<div class="vt-acts">${button("askno", "Not now", "plain")}${button("exportget", "Get my link")}${button("exportgo", "Make the link", "pri")}</div>`);
}

/** The button on an open item, only for someone who may see its values and can copy a link */
export function exportOne(it: VItem, s: Secret | undefined, canCopy: boolean): string {
  return canCopy && s?.may.reveal && s.folderId ? `<div class="vt-acts"><button class="vt-btn plain sm" data-a="exportone" data-id="${esc(it.id)}">Export as a .env file</button></div>` : "";
}

export interface ExportHost {
  ctx(): SurfaceCtx;
  view: { ask: Exporting | null };
  secrets: Record<string, Secret>;
  item(id: string): VItem | undefined;
}

export function exporterOf(host: ExportHost) {
  let link = "";
  const openList = async (): Promise<OpenLink[]> => ((await host.ctx().data.get("vault.exports", {}).then((x) => x as OpenLink[] | null, () => null)) ?? []).filter((l) => !l.pulled);
  const close = () => { link = ""; host.view.ask = null; };
  const start = async (item?: Exporting["item"]) => {
    if (!host.ctx().copy) return;
    link = "";
    const a: Exporting = { step: "choose", item, life: "1h", copied: false, msg: "", open: [] };
    host.view.ask = a;
    a.open = await openList();
  };
  return {
    start,
    close,
    /** true when the press was about export */
    async press(a: string, id: string | undefined, k: string): Promise<boolean> {
      const x = host.view.ask;
      if (a === "export") { await start(); return true; }
      if (a === "exportone") {
        const it = id ? host.item(id) : undefined, s = id ? host.secrets[id] : undefined;
        if (it && s?.may.reveal && s.folderId) await start({ id: it.id, name: it.name, folderId: s.folderId });
        return true;
      }
      if (a === "askno") { close(); return true; }
      if (!["explife", "exportgo", "exportget", "exportcopy", "exportstop"].includes(a)) return false;
      if (!x) return true;
      if (a === "explife") { x.life = LIVES.find((l) => l[0] === k)?.[0] ?? x.life; return true; }
      if (a === "exportcopy") { const copy = host.ctx().copy; if (copy && link) { copy(link); x.copied = true; } return true; }
      try {
        if (a === "exportstop") { await host.ctx().data.act("vault.export.stop", { id }); x.open = await openList(); return true; }
        x.msg = "";
        if (a === "exportget") {
          const got = (await host.ctx().data.act("vault.export.link", {})) as Done;
          if (host.view.ask !== x) return true;
          if (got.ok && got.value) { link = got.value; x.step = "ready"; x.fetched = true; host.ctx().onAction({ type: "export" }); }
          else x.msg = got.msg || "That did not work. Try again.";
          return true;
        }
        const r = (await host.ctx().data.act(x.item ? "vault.export.item" : "vault.export.mine", { ...(x.item ? { id: x.item.id, folderId: x.item.folderId } : {}), expiresIn: x.life })) as Done;
        if (host.view.ask !== x) return true; // closed while the server was answering: the link is dropped
        if (r.held) x.step = "held";
        else if (r.ok && r.value) { link = r.value; x.step = "ready"; host.ctx().onAction({ type: "export" }); }
        else x.msg = r.msg || "That did not work. Try again.";
      } catch (e) {
        const err = e as { sentence?: string; code?: string } | null;
        // while waiting, "you have no open export" only means nobody has said yes yet
        x.msg = x.step === "held" && err?.code === "validation.not_found" ? "There is no link for you yet. It comes after someone approves." : (err?.sentence ?? "That did not work. Try again.");
      }
      return true;
    },
  };
}
