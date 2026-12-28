// Who is at work in the chat on screen, for the lines above the box and the view beside the chat.
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { LeftRun, WorkRun } from "./dock.ts";
import { runOf } from "./runs.ts";
import { rowsOf } from "./turns.ts";
import { face, nameOf, type RoomState } from "./view.ts";

export const atWork = (s: RoomState): WorkRun[] =>
  [...rowsOf(s.view?.live ?? s.live), ...(s.under ?? [])].map((live) => ({
    ...runOf(live, { name: nameOf(s, live.by), face: face(s, live.by, 24, "thinking"), colour: COLOURS[recipe(live.by).colour]?.body ?? "currentColor", mayStop: !s.guest }, s.now ?? 0),
    // work in the replies has no line here for a command left running, so nothing here could stop it
    mayMove: !live.thread,
  }));

/** The commands that go on in the background of this chat. */
export const leftRunning = (s: RoomState): LeftRun[] =>
  (s.running ?? []).map((r) => ({ id: r.id, name: r.by ? nameOf(s, r.by) : "A command", face: r.by ? face(s, r.by, 24) : null, began: r.began, secs: Math.max(0, Math.round(((s.now ?? r.began) - r.began) / 1000)), mayStop: r.mayStop && !s.guest }));

/** The piece of work whose view stands open in this chat, if it is still going. */
export function opened(s: RoomState): WorkRun | null {
  const at = s.atWork;
  return at && at.thread === s.view?.thread.id ? (atWork(s).find((r) => r.id === at.id) ?? null) : null;
}
