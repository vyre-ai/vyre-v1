// For developers, on the Services page: the programs that are signed in now (close one; connecting one is the tools block above), and the webhooks (developer-keys-hooks.ts).
// A person the server refuses both lists gets "". Anything that closes, destroys or replaces asks for a second press.
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { principalNames } from "./principal-names.ts";
import { makeHooks, mapsHooks, type Shared } from "./developer-keys-hooks.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Raw { sessionId: string; kind: string; principal: string; actingFor?: string; name?: string; startedAt: number; lastCallAt?: number; calls: number; closedAt?: number; expiresAt?: number }
interface Session { id: string; name: string; engine: boolean; forWhom: string; startedAt: number; lastCallAt: number; calls: number; endsAt: number }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

const sessions: LiveMap = {
  cap: "mcp.sessions.list",
  input: (i) => ({ limit: 100, ...(obj(i)["cursor"] ? { cursor: obj(i)["cursor"] } : {}) }),
  out: async (a, _i, _also, call) => {
    const all = obj(a)["sessions"] as Raw[] | undefined;
    if (!all) return null;
    const open = all.filter((r) => r.closedAt === undefined);
    const who = await principalNames(call, open.flatMap((r) => [r.principal, r.actingFor ?? ""]));
    const rows: Session[] = open.map((r) => ({
      id: r.sessionId,
      name: r.name || who.get(r.principal) || "An outside tool",
      engine: r.kind === "driver",
      forWhom: who.get(r.actingFor ?? "") ?? "",
      startedAt: r.startedAt,
      lastCallAt: r.lastCallAt ?? 0,
      calls: r.calls,
      endsAt: r.expiresAt ?? 0,
    }));
    return { rows, next: obj(a)["next"] ?? "" };
  },
};

export const mapsDeveloperKeys: Maps = {
  get: { ...mapsHooks.get, "devk.sessions": sessions },
  act: { ...mapsHooks.act, "devk.close": { cap: "mcp.session.close" } },
};

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, now, L, pw } = c;
  let rows: Session[] | null = null, next = "", note = "", busy = false;

  const shared: Shared = {
    sure: "",
    async run(failed, go) {
      if (busy) return false;
      busy = true; note = ""; redraw();
      let ok = true;
      try { note = await go(); } catch (e) { ok = false; note = `${failed} ${String(obj(e)["message"] ?? "")}`.trim(); }
      busy = false; redraw();
      return ok;
    },
  };
  const hooks = makeHooks(c, shared);

  async function load(more = false): Promise<void> {
    const page = await ask("devk.sessions", more ? { cursor: next } : {}).catch(() => null);
    if (page?.rows) {
      rows = more ? [...(rows ?? []), ...page.rows] : page.rows;
      next = String(page.next ?? "");
    } else if (more) note = "The other sessions could not be loaded.";
    else rows = null;
    redraw();
  }

  async function close(id: string): Promise<void> {
    await shared.run("It was not closed.", async () => {
      const out = await act("devk.close", { sessionId: id });
      const wait = held(out);
      if (wait) return wait;
      if (obj(out)["closed"] === false) throw new Error("");
      return "Closed.";
    });
    await load();
  }

  function row(r: Session): string {
    const sure = shared.sure === `close:${r.id}`;
    let h = L(`${E(r.name)}${r.forWhom ? `, for ${E(r.forWhom)}` : ""}. ${r.engine ? "Agent engine" : "Outside tool"}.`);
    h += L(`Started ${E(fmtAt(r.startedAt))}. ${r.lastCallAt ? `Last used ${E(fmtAt(r.lastCallAt))}. Calls: ${Number(r.calls)}.` : "Not used yet."} ${pw(sure ? "Press again to close" : "Close", "devk-close", `data-id="${E(r.id)}"`, "q")}`, "g");
    if (sure) h += L("It can sign in again with its next call. To end its access, remove the tool itself.", "g");
    return h;
  }

  function sessionsHtml(): string {
    if (!rows) return "";
    let h = `<p class="vs-sub">Signed-in programs</p>`;
    const live = rows.filter((r) => !r.endsAt || r.endsAt > now());
    h += live.length ? live.map(row).join("") : L("No program is signed in now.", "g");
    if (next) h += L(pw("Show more programs", "devk-more"));
    return h;
  }

  return {
    async load() { await Promise.all([load(), hooks.load()]); },
    html() {
      const h = sessionsHtml() + hooks.html();
      return h && note ? h + L(E(note)) : h;
    },
    press(name, id) {
      // these destroy or replace something: the first press only marks, the second does it
      if (name === "close" || name === "delete" || name === "rotate" || name === "again") {
        const mark = `${name}:${id}`;
        if (shared.sure !== mark) { shared.sure = mark; note = ""; redraw(); return; }
      }
      shared.sure = "";
      if (name === "close") void close(id);
      else if (name === "more") void load(true);
      else { note = ""; hooks.press(name, id); }
    },
    input(key, value) { hooks.input(key, value); },
  };
}

export const partDeveloperKeys: OwnDef = { page: "integrations", prefix: "devk", make };
