// The ring around the message box: a light for each agent at work, in its own colour, going round slowly. It is turned
// by the style sheet alone, so it costs nothing between frames and rests when nobody works. At most three lights.
import { COLOURS, recipe } from "../faces/shapes.ts";
import { atWork, helperLook } from "./at-work.ts";
import { h, type VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

function lightsOf(s: RoomState): string[] {
  const helpers = (s.crew?.members ?? []).filter((m) => m.state === "working").map((m) => COLOURS[recipe(m.mate ? m.agent : helperLook(m.id, m.agent)).colour]?.body);
  const agents = atWork(s).filter((r) => r.state === "working").map((r) => r.colour);
  return [...new Set([...agents, ...helpers])].filter((c): c is string => !!c && c.startsWith("#")).slice(0, 3);
}

/** Always on the page, so that it can fade in and out. */
export function ringView(s: RoomState): VNode {
  const lights = lightsOf(s);
  const turning = (): VNode => h("span", { cls: "rm-turn" }, h("i", null));
  return h(
    "span",
    { cls: "rm-ring" + (lights.length ? " on" : ""), attrs: { "aria-hidden": "true" }, data: { key: "rm-ring" }, vars: Object.fromEntries(lights.map((c, i) => [`--l${i + 1}`, c])) },
    h("span", { cls: "rm-halo" }, turning()),
    h("span", { cls: "rm-edge" }, turning()),
  );
}
