// Other people's signed-in devices, on the Security page (was Console > Sessions and devices). Your own are in signin-devices.ts.
// The server answers this list only to somebody who may manage access; everybody else gets "".
import type { LiveMap } from "../provider/types.ts";
import { why } from "../why.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { principalNames } from "./principal-names.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Device { id: string; person: string; who: string; name: string; lastSeenAt?: number; location?: string }
interface Session { id: string; kind: string; startedAt: number; lastSeenAt: number; location?: string }
type Raw = Omit<Device, "who"> & { revokedAt?: number };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

const list: LiveMap = {
  cap: "devices.list",
  input: () => ({ limit: 500 }),
  out: async (a, _i, _also, call): Promise<Device[] | null> => {
    let page = obj(a);
    if (!Array.isArray(page["devices"])) return null;
    const all = [...(page["devices"] as Raw[])];
    for (let n = 0; call && page["next"] && n < 20; n++) {
      page = obj(await call("devices.list", { limit: 500, cursor: page["next"] }));
      all.push(...((page["devices"] as Raw[] | undefined) ?? []));
    }
    const live = all.filter((d) => d.revokedAt === undefined);
    const who = await principalNames(call, live.map((d) => d.person));
    return live.map((d) => ({ ...d, who: who.get(d.person) ?? "Someone" }));
  },
};

export const mapsTeamDevices: Maps = {
  get: {
    "tdev.list": list,
    "tdev.device": { cap: "devices.get", input: (i) => ({ deviceId: String(obj(i)["id"] ?? "") }) },
  },
  act: {
    "tdev.remove": { cap: "devices.revoke" },
    "tdev.end": { cap: "devices.sessions.revoke" },
  },
};

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, L, pw, btn } = c;
  let devices: Device[] | null = null, sessions: Session[] | null = null;
  let open = "", busy = false, note = "";
  /** What is being confirmed: a whole device, or one sign-in on the open device. */
  let asking: { what: "" | "device" | "session"; id: string } = { what: "", id: "" };
  const still = (): void => { asking = { what: "", id: "" }; };

  async function load(): Promise<void> {
    const [who, all] = await Promise.all([ask("settings.whoami"), ask("tdev.list")]);
    const me = String(who?.principal?.id ?? "");
    // without knowing who is looking, their own devices could not be told apart
    devices = me && Array.isArray(all) ? (all as Device[]).filter((d) => d.person !== me).sort((a, b) => a.who.localeCompare(b.who)) : null;
    if (!devices?.some((d) => d.id === open)) { open = ""; sessions = null; }
    redraw();
    if (open) await look(open);
  }

  async function look(id: string): Promise<void> {
    const got = await ask("tdev.device", { id });
    if (open !== id) return;
    if (got?.sessions) sessions = got.sessions as Session[];
    else { open = ""; note = "That device could not be opened."; }
    redraw();
  }

  async function run(failed: string, name: string, input: Record<string, unknown>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { note = held(await act(name, input)) ?? "Signed out."; } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    still();
    await load();
  }

  const confirm = (words: string, yes: string, action: string): string =>
    L(words) + L(`${btn(busy ? "Working" : yes, `tdev-${action}`, "", "pri")} ${pw("Cancel", "tdev-cancel", "", "q")}`);

  function signins(): string {
    if (!sessions) return L("Reading the sign-ins.", "g");
    if (!sessions.length) return L("No active sign-ins.", "g");
    return sessions.map((s) => {
      const what = s.kind === "agent_run" ? "An agent working, started" : "Signed in";
      let h = L(`${what} ${E(fmtAt(s.startedAt))}. Last used ${E(fmtAt(s.lastSeenAt))}${s.location ? `, ${E(s.location)}` : ""}. ${pw("End this sign-in", "tdev-asksession", `data-id="${E(s.id)}"`, "q")}`, "g");
      if (asking.what === "session" && asking.id === s.id) h += confirm("End this sign-in? It ends at once.", "End it", "endsession");
      return h;
    }).join("");
  }

  function row(d: Device): string {
    const id = `data-id="${E(d.id)}"`;
    const seen = d.lastSeenAt ? `Last seen ${E(fmtAt(d.lastSeenAt))}` : "Not seen yet";
    let h = L(`${E(d.who)}, ${E(d.name)}. ${seen}${d.location ? `, ${E(d.location)}` : ""}. ${pw(open === d.id ? "Hide sign-ins" : "Show sign-ins", "tdev-open", `${id} aria-expanded="${open === d.id}"`, "q")} ${pw("Sign this device out", "tdev-askdevice", id, "q")}`);
    if (asking.what === "device" && asking.id === d.id) h += confirm(`Sign out ${E(d.name)}, used by ${E(d.who)}? It is signed out at once and removes its local copy the next time it connects.`, "Sign it out", "remove");
    if (open === d.id) h += `<div class="vs-d">${signins()}</div>`;
    return h;
  }

  return {
    load,
    html() {
      if (!devices || (!devices.length && !note)) return "";
      return `<p class="vs-sub">Other people's devices</p>${devices.map(row).join("")}${note ? L(E(note)) : ""}`;
    },
    press(name, id) {
      if (busy) return;
      const has = (x: string): boolean => devices?.some((d) => d.id === x) ?? false;
      if (name === "cancel") still();
      else if (name === "open" && has(id)) {
        still(); note = ""; sessions = null;
        open = open === id ? "" : id;
        if (open) void look(open);
      } else if (name === "askdevice" && has(id)) { asking = { what: "device", id }; note = ""; }
      else if (name === "asksession" && sessions?.some((s) => s.id === id)) { asking = { what: "session", id }; note = ""; }
      else if (name === "remove" && asking.what === "device" && has(asking.id)) void run("Not signed out.", "tdev.remove", { deviceId: asking.id });
      else if (name === "endsession" && asking.what === "session") void run("Not signed out.", "tdev.end", { sessionId: asking.id });
      redraw();
    },
    input() {},
  };
}

export const partTeamDevices: OwnDef = { page: "security", prefix: "tdev", make };
