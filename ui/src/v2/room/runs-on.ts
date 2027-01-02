// "Runs on": the computer the next answer of this chat is written on. It is a line of the model menu, and opens to the computers to choose from.
// Automatic, the default, lets the engine's rules decide. A chat with other people always runs on the Space, and the menu says so.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap } from "../provider/types.ts";
import type { SurfaceData } from "../surface.ts";
import { icon } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export type Places = CapMap["engine.placement.options"]["out"];
type Option = Places["options"][number];
type Place = Places["effective"];
/** The part of the model menu that is open, when it is this one and not an AI account. */
export const RUNS = "runs-on";
export type PlacePick = CapMap["engine.placement.set"]["in"]["target"] | "";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const placesMap: LiveMap = {
  cap: "engine.placement.options",
  input: (i) => ({ threadId: str(obj(i)["thread"]), ...(str(obj(i)["agent"]) ? { agentId: str(obj(i)["agent"]) } : {}) }),
  out: (raw) => raw,
};
/** The Space's own name: its server is called by it before any answer was written here. */
export const spaceNameMap: LiveMap = {
  cap: "spaces.get",
  input: () => ({}),
  out: (raw) => ({ name: str(obj(obj(raw)["space"])["name"]) }),
};
export const placeSetMap: LiveMap = {
  cap: "engine.placement.set",
  input: (i) => ({
    threadId: str(obj(i)["thread"]),
    target: str(obj(i)["target"]),
    ...(str(obj(i)["server"]) ? { serverId: str(obj(i)["server"]) } : {}),
    ...(str(obj(i)["device"]) ? { deviceId: str(obj(i)["device"]) } : {}),
  }),
  out: () => ({ ok: true }),
};

/** Two places are the same machine. A place that names no computer (an older choice) is the computer the person is on. */
function same(a: Option, b: Place): boolean {
  if (a.target !== b.target) return false;
  if (a.target === "server") return a.serverId === b.serverId;
  if (a.target === "device") return b.deviceId === undefined ? a.current === true || a.deviceId === undefined : a.deviceId === b.deviceId;
  return true;
}

/** Who answers here, as the engine is asked about it: where Automatic lands depends on the agent. */
const agentOf = (s: RoomState): string => s.composer?.lead || s.composer?.agent || "";

const latest = new WeakMap<RoomState, number>();

/** Read when a chat opens, when a reply ends and when the menu opens: a computer can have gone off since. */
export async function readPlaces(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  if (!thread || state.guest) return;
  const mine = (latest.get(state) ?? 0) + 1;
  latest.set(state, mine);
  const [got, space] = (await Promise.all([
    data.get("room.places", { thread, agent: agentOf(state) }).catch(() => null),
    data.get("room.space", {}).catch(() => null),
  ])) as [Places | null, { name: string } | null];
  // another chat was opened, or a later read is on its way
  if (state.view?.thread.id !== thread || latest.get(state) !== mine) return;
  const next = { thread, read: got && Array.isArray(got.options) ? got : null, space: str(space?.name) };
  if (JSON.stringify(next) === JSON.stringify(state.places)) return;
  state.places = next;
  redraw();
}

/** One press moves the chat; what the server says afterwards is what stays on screen. */
export async function choosePlace(data: SurfaceData, state: RoomState, at: { target: PlacePick; server?: string | undefined; device?: string | undefined }, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  if (!thread || !at.target) return;
  try {
    await data.act("room.place.set", { thread, target: at.target, ...(at.server ? { server: at.server } : {}), ...(at.device ? { device: at.device } : {}) });
  } finally {
    await readPlaces(data, state, redraw);
  }
}

const placesOf = (s: RoomState): Places | null => (s.places && s.places.thread === s.view?.thread.id ? s.places.read : null);

/** The Space as a place, in the words its answers carry ("the Harbor Co server"); when its name could not be read, as the newest answer says it. */
const spaceWord = (name: string | undefined, wrote: string): string => {
  if (name) return `the ${name} server`;
  return /^the .+ server$/.test(wrote) ? wrote : "the Space";
};

/** An option as the line says it. */
const wordOf = (space: string | undefined, o: Option, wrote: string): string =>
  o.target === "space" ? spaceWord(space, wrote) : o.name === "This computer" ? "this computer" : o.name;

const capital = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);

/** Where the next answer is written; until that is read, where the newest one was. "" when neither is known. */
export function placeName(s: RoomState, wrote: string): string {
  const p = placesOf(s);
  const now = p?.private ? p.options.find((o) => same(o, p.effective)) : undefined;
  return now ? wordOf(s.places?.space, now, wrote) : wrote;
}

const WHY: Record<string, string> = { "No Vyre app": "Needs the Vyre app", "Not allowed": "Not allowed in this Space" };

function row(name: string, note: string, on: boolean, off: boolean, data: Record<string, string>): VNode {
  return h(
    "button",
    { cls: "opt" + (on ? " on" : ""), act: "choose", data: { kind: "runs", ...data }, attrs: { type: "button", role: "menuitemradio", "aria-checked": String(on), ...(off ? { disabled: "" } : {}) } },
    h("span", { cls: "rm-pwho" }, h("span", null, name), note ? h("small", null, note) : null),
    on ? icon("check") : null,
  );
}

/** The choices as a menu lists them, on a computer and on a phone. */
export function placeRows(p: Places, space: string | undefined, wrote: string): { name: string; note: string; on: boolean; off: boolean; pick: { target: PlacePick; server?: string; device?: string } }[] {
  const lands = p.automatic ?? (p.pinned ? undefined : p.effective);
  const auto = lands && p.options.find((o) => same(o, lands));
  return [
    { name: "Automatic", note: auto ? "Now: " + wordOf(space, auto, wrote) : "Vyre picks the computer", on: !p.pinned, off: false, pick: { target: "auto" as const } },
    ...p.options.map((o) => {
      const why = o.online ? "" : WHY[o.reason ?? ""] ?? o.reason ?? "Off";
      const what = o.target === "server" ? "Your server" : o.target === "device" && o.deviceId && !o.current ? "Your computer" : "";
      return {
        name: capital(wordOf(space, o, wrote)),
        note: [what, why].filter(Boolean).join(" \u00b7 "),
        on: p.pinned && same(o, p.effective),
        off: !o.online,
        pick: { target: o.target, ...(o.serverId ? { server: o.serverId } : {}), ...(o.deviceId ? { device: o.deviceId } : {}) },
      };
    }),
  ];
}

/** The line "Runs on Studio" of the model menu, with the computers inside it. Nothing for a guest, who can not choose. */
export function runsGroup(s: RoomState, wrote: string): VNode | null {
  if (s.guest || !s.view) return null;
  const open = s.ai?.open === RUNS;
  const now = capital(placeName(s, wrote));
  return h(
    "div",
    { cls: "ai-acc runs" + (open ? " open" : ""), data: { key: RUNS } },
    h("button", { cls: "ai-head", act: "ai-open", data: { id: RUNS }, attrs: { type: "button", role: "menuitem", "aria-expanded": String(open) } }, h("span", { cls: "ai-who" }, h("b", null, "Runs on"), now ? h("span", null, now) : null), icon("down")),
    open ? h("div", { cls: "ai-models" }, choices(s, wrote)) : null,
  );
}

function choices(s: RoomState, wrote: string): (VNode | null)[] {
  const say = (text: string): VNode => h("p", { cls: "ai-note", attrs: { role: "status" } }, text);
  const p = placesOf(s);
  if (!p) return [say(s.places?.thread === s.view?.thread.id ? "Your computers could not be read. Close this and press again." : "Looking for your computers\u2026")];
  if (!p.private) return [say("Chats with other people always run on the Space.")];
  return [...placeRows(p, s.places?.space, wrote).map((r) => row(r.name, r.note, r.on, r.off, r.pick)), p.options.length < 2 ? say("There is no other computer to choose yet.") : null];
}
