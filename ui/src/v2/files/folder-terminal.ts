// The Claude Code and Codex chats had in this folder, on the person's own computer. Only the Mac app can find them; nothing leaves the computer until they press to bring one in.
import { sessionApp } from "../../../../client/src/session-import/apps.ts";
import { confirmedSessionParts } from "../../../../client/src/session-import/confirm.ts";
import { desktopSessionImporter } from "../../../../client/src/session-import/desktop.ts";
import { leftOutLine } from "../../../../client/src/session-import/left-out.ts";
import type { SessionSource } from "../../../../client/src/session-import/parse.ts";
import { modifiedAt } from "../../../../client/src/session-import/when.ts";
import { noteLeft } from "../coming.ts";
import { esc } from "../esc.ts";
import { goOn } from "../go-on.ts";
import type { SurfaceCtx } from "../surface.ts";
import { ago } from "../ago.ts";
import { TERM } from "./folder-head.ts";

const FEW = 5;
const MORE = 50;

const plain = (path: string): string => path.replace(/\\/g, "/").replace(/\/+$/, "");

/** Whether a chat was had in this folder or in one inside it. */
export const under = (cwd: string | null | undefined, root: string): boolean => !!cwd && !!root && (plain(cwd) === plain(root) || plain(cwd).startsWith(`${plain(root)}/`));

export interface TerminalChats {
  /** Look for the chats had in `root`; "" forgets them. `el` is where they are listed. */
  seat(el: Element | null, root: string): void;
  has(): boolean;
}

export function createTerminalChats(o: { ctx: () => SurfaceCtx; changed: () => void }): TerminalChats {
  let box: Element | null = null;
  let root = "";
  let found: SessionSource[] = [];
  let shown = FEW;
  let asked = "";
  let busy = false;
  let said = "";
  let gen = 0;

  const row = (s: SessionSource, now: number): string => {
    const at = modifiedAt(s.updatedAt);
    const line = [sessionApp(s.provider).name, at ? ago(at, now, { short: true }) : ""].filter(Boolean).join(" \u00b7 ");
    const open = asked === s.sessionKey;
    const confirm = open
      ? `<div class="fct" role="group" aria-label="Bring this chat in"><p>Bring it into Vyre? Its words are saved on your server, and your Assistant reads it and answers once. It cannot change files in this folder yet.</p><button class="pw" data-t="bring"${busy ? " disabled" : ""}>${busy ? "Bringing it in" : "Bring it in"}</button>${busy ? "" : `<button class="lk" data-t="no">Cancel</button>`}${said ? `<p class="ds7" role="status">${esc(said)}</p>` : ""}</div>`
      : "";
    return `<button class="fcr" data-t="ask" data-id="${esc(s.sessionKey)}" aria-expanded="${open}"><i class="fcf" aria-hidden="true">${TERM}</i><b>${esc(s.title || "A chat")}</b><em></em><span>${esc(line)}</span></button>${confirm}`;
  };

  function paint(): void {
    if (!box) return;
    const now = o.ctx().now();
    const more = found.length - shown;
    box.innerHTML = found.length ? `<h2>In your terminal</h2><div class="fcl">${found.slice(0, shown).map((s) => row(s, now)).join("")}${more > 0 ? `<button class="mr" data-t="more">${more} more</button>` : ""}</div>` : ""; // standard-ok: every value from the computer goes through esc() in row()
  }

  async function read(g: number): Promise<void> {
    const finder = desktopSessionImporter();
    if (!finder || !root) return;
    try {
      // chats of other tools are kept in the person's own Space only
      const kept = (await o.ctx().data.get("files.place.oldChats", {})) as { personalOnly?: boolean } | null;
      if (kept?.personalOnly) return;
      const all = await finder.discover();
      if (g !== gen) return;
      found = all.filter((s) => under(s.cwd, root)).sort((a, b) => modifiedAt(b.updatedAt) - modifiedAt(a.updatedAt));
    } catch {
      return; // the computer could not be read: the page stays as it is, with the chats of the Space
    }
    paint();
    if (found.length) o.changed();
  }

  async function bring(): Promise<void> {
    const finder = desktopSessionImporter();
    const source = found.find((s) => s.sessionKey === asked);
    if (!finder || !source || busy) return;
    const g = gen;
    const data = o.ctx().data;
    busy = true;
    said = "";
    paint();
    try {
      const session = await finder.preview(source);
      if (!session.messages.length) throw Object.assign(new Error("empty"), { sentence: "Nothing was said in this chat." });
      let conversationId = "";
      for (const part of confirmedSessionParts({ source, session, at: o.ctx().now() }, o.ctx().now())) {
        const got = (await data.act("files.place.bringChat", part)) as { sessions?: { conversationId?: string }[] } | null;
        conversationId ||= got?.sessions?.[0]?.conversationId ?? "";
      }
      if (!conversationId) throw new Error("no chat was kept");
      // said on the line that stays while the chat opens
      if (session.leftOut?.length) noteLeft(source.sessionKey, leftOutLine(source.title || "A chat", session.leftOut));
      const threadId = await goOn(conversationId, { space: data.get("session.space"), agent: data.get("files.place.assistant"), act: (i) => data.act("files.place.goOn", i) });
      if (g !== gen) return;
      busy = false;
      asked = "";
      paint();
      o.ctx().onOpen({ kind: "chat", id: threadId });
    } catch (e) {
      if (g !== gen) return;
      busy = false;
      said = (e as { sentence?: string }).sentence ?? "That did not go. Try again.";
      paint();
    }
  }

  function press(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-t]");
    if (!b) return;
    const what = b.dataset["t"];
    if (what === "bring") return void bring();
    if (busy) return;
    said = "";
    if (what === "more") shown += MORE;
    else asked = what === "no" || asked === b.dataset["id"] ? "" : (b.dataset["id"] ?? "");
    paint();
  }

  return {
    has: () => found.length > 0,
    seat(el, next) {
      if (next !== root) {
        root = next;
        found = [];
        shown = FEW;
        asked = said = "";
        busy = false;
        gen += 1;
        box = null;
      }
      if (!el) return;
      const fresh = el !== box;
      if (fresh) {
        box = el;
        el.addEventListener("click", press);
      }
      paint();
      if (fresh && !found.length) void read(++gen);
    },
  };
}
