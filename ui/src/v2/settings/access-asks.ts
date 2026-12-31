// Requests for access that wait for this person, on the Team page. The same request also stands in Needs you; this is the place to see all of them.
import { principalNames } from "./principal-names.ts";
import type { LiveMap } from "../provider/types.ts";
import { nameFor, type Found } from "../room/access-live.ts";
import { esc as E } from "./esc.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Ask { id: string; who: string; kind: string; name: string; level: string; note: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const kindOf = (r: Found): string => (r.resource.type === "thread" ? "chat" : r.resource.type.replace(/_/g, " "));

const waiting: LiveMap = {
  cap: "access.requests.list",
  input: () => ({ state: "waiting", mine: false, limit: 100 }),
  out: async (a, _i, _also, call): Promise<Ask[] | null> => {
    const found = obj(a)["requests"] as Found[] | undefined;
    if (!found || !call) return null;
    const who = await principalNames(call, found.map((r) => r.requester));
    return Promise.all(found.map(async (r) => ({
      id: r.id,
      who: who.get(r.requester) ?? "Someone",
      kind: kindOf(r),
      // with no name there is nothing to say yes to: the line then only offers to not allow
      name: await nameFor(call, r).catch(() => ""),
      level: r.level,
      note: r.note ?? "",
    })));
  },
};

export const mapsAccessAsks: Maps = {
  get: { "asks.waiting": waiting },
  act: {
    "asks.give": { cap: "access.requests.approve" },
    "asks.no": { cap: "access.requests.decline" },
  },
};

const WANTS: Record<string, string> = { view: "see", use: "use", edit: "edit", manage: "manage" };

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn } = c;
  let asks: Ask[] | null = null, busy = false, note = "";

  async function load(): Promise<void> {
    asks = (await ask("asks.waiting").catch(() => null)) ?? null;
    redraw();
  }

  async function answer(failed: string, name: string, input: Record<string, unknown>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await act(name, input); } catch (e) { note = `${failed} ${String(obj(e)["message"] ?? "")}`.trim(); }
    busy = false;
    await load();
  }

  function row(r: Ask): string {
    const thing = r.name ? `the ${r.kind} ${r.name}` : `a ${r.kind} you cannot open`;
    const id = `data-id="${E(r.id)}"`;
    let h = L(`${E(r.who)} asks to ${WANTS[r.level] ?? "use"} ${E(thing)}.`);
    if (r.note) h += L(E(r.note), "g");
    const yes = r.name ? `${btn(r.level === "view" ? "Allow" : `Allow to ${WANTS[r.level] ?? "use"}`, "asks-yes", id, "pri")} ${r.level === "view" ? "" : pw("Allow to see only", "asks-see", id, "q")} ` : "";
    return h + L(`${yes}${pw("Don't allow", "asks-no", id, "q")}`);
  }

  return {
    load,
    html() {
      if (!asks || (!asks.length && !note)) return "";
      return `<p class="vs-sub">Asking for access</p>${asks.map(row).join("")}${note ? L(E(note)) : ""}`;
    },
    press(name, id) {
      const r = asks?.find((x) => x.id === id);
      if (!r) return;
      if (name === "no") void answer("It was not declined.", "asks.no", { requestId: id });
      else if (r.name) void answer("Nothing was allowed.", "asks.give", { requestId: id, level: name === "see" ? "view" : r.level });
    },
    input() {},
  };
}

export const partAccessAsks: OwnDef = { page: "members", prefix: "asks", make };
