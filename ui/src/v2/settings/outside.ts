// Other AI tools in Settings, for a real company: the ones you let in, what each did lately, connecting another, letting one set things up as you, and disconnecting.
// The calls are the ones the older Connected apps page makes (mcp.connected.*, mcp.setup.set, mcp.activity.list). Each person sees only their own.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

interface Tool { agentId: string; clientName: string; redirectHost?: string; connectedAt: number; lastSeenAt?: number; setup?: boolean; setupBy?: string; setupExpiresAt?: number; setupEnded?: boolean }
interface Link { url: string; claudeCode: string }

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeOutside(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, fmtAt } = c;
  let list: Tool[] | null = null, read = false, sel = "", removing = "", busy = false, note = "", link: Link | null = null;
  let did: { id: string; rows: { did: string; at: number }[] } | null = null;

  async function load(): Promise<void> {
    const out = await ask("settings.tools");
    list = Array.isArray(out?.agents) ? out.agents : null;
    read = true;
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await go(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await load();
  }

  async function open(id: string): Promise<void> {
    sel = sel === id ? "" : id;
    removing = ""; did = null; redraw();
    if (!sel) return;
    const out = await ask("settings.tool-activity", { agentId: id });
    if (sel === id) { did = { id, rows: out?.rows ?? [] }; redraw(); }
  }

  function detail(t: Tool, setupLine: (row: Dyn) => string): string {
    const id = E(t.agentId);
    let h = L(`${t.lastSeenAt ? `Last used ${E(fmtAt(t.lastSeenAt))}.` : `Connected ${E(fmtAt(t.connectedAt))}. Not used yet.`}${t.redirectHost ? ` It signed in from ${E(t.redirectHost)}.` : ""}`, "g");
    if (did?.id === t.agentId) h += did.rows.map((r) => L(`${E(r.did)}, ${E(fmtAt(r.at))}`, "g")).join("");
    h += setupLine({ id: t.agentId, setupBy: t.setupBy, setupExpiresAt: t.setupExpiresAt, setupEnded: t.setupEnded });
    h += L(t.setup ? `It may set things up as you without asking. ${pw("Make it ask first", "ot-ask", `data-id="${id}"`, "q")}` : `It asks you before setting anything up. ${pw("Let it set things up as you", "ot-allow", `data-id="${id}"`, "q")}`);
    h += removing === t.agentId
      ? L(`Its sign-in ends at once. ${pw("Disconnect it", "ot-removego", `data-id="${id}"`)} ${pw("Cancel", "ot-removex", "", "q")}`)
      : L(pw("Disconnect", "ot-remove", `data-id="${id}"`, "q"));
    return `<div class="vs-d">${h}</div>`;
  }

  function connect(): string {
    if (!link) return L(pw(busy ? "Getting the link" : "Connect another tool", "ot-link"), "g");
    const copy = (k: string, text: string) => pw(c.copied(k) ? "Copied" : "Copy", "copy", `data-k="${k}" data-txt="${E(text)}"`);
    return `<div class="vs-d">${L("Paste this link into Claude Code, Cursor or any MCP app, then sign in.")}${L(`<code class="vs-code">${E(link.url)}</code> ${copy("mcpurl", link.url)}`)}${L("Or paste this line in a terminal, for Claude Code:", "g")}${L(`<code class="vs-code">${E(link.claudeCode)}</code> ${copy("mcpcc", link.claudeCode)}`)}${L(btn("Done", "ot-linkx", "", "pri"))}</div>`;
  }

  /** The tools part of the page. `setupLine` draws who gave the setup access and when it ends. */
  function html(setupLine: (row: Dyn) => string): string {
    if (!read) return L("Reading your connected tools.", "g");
    if (!list) return L("Your connected tools could not be loaded.", "g");
    let h = L(list.length ? "Other AI tools you connected. Each can do what you can here, and no more." : "No other AI tool is connected.");
    h += list.map((t) => L(pw(E(t.clientName), "ot-open", `data-id="${E(t.agentId)}"`, sel === t.agentId ? "on" : "")) + (sel === t.agentId ? detail(t, setupLine) : "")).join("");
    h += connect();
    if (note) h += L(E(note));
    return h;
  }

  /** A press on a thing of this part (data-a starts "ot-", given without it). */
  function press(name: string, id: string): void {
    if (busy) return;
    if (name === "open") void open(id);
    else if (name === "link") void run("No link.", async () => { link = await act("settings.tool-link", {}); });
    else if (name === "linkx") link = null;
    else if (name === "remove") removing = id;
    else if (name === "removex") removing = "";
    else if (name === "removego") void run("Not disconnected.", async () => { await act("settings.tool-remove", { agentId: id }); removing = ""; sel = ""; });
    else if (name === "allow" || name === "ask" || name === "renew") void run("That did not change.", async () => { await act("settings.setup-set", { agentId: id, setup: name !== "ask" }); });
    redraw();
  }

  return { load, html, press };
}
