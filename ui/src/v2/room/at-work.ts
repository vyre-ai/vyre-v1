// Who is at work in the chat on screen, for the line under the chat, the rows and the view beside it.
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { LeftRun, WorkRun } from "./dock.ts";
import { runOf } from "./runs.ts";
import { rowsOf } from "./turns.ts";
import { face, nameOf, type RoomState } from "./view.ts";

/** A helper wears its own face and colour, never those of the agent it works for. */
export function helperLook(id: string, agent: string): string {
  let look = id;
  for (let i = 1; i < 6 && recipe(look).colour === recipe(agent).colour; i++) look = `${id}:${i}`;
  return look;
}

export const atWork = (s: RoomState): WorkRun[] =>
  [...rowsOf(s.view?.live ?? s.live), ...(s.under ?? [])].map((live) => ({
    ...runOf(live, { name: nameOf(s, live.by), face: face(s, live.by, 24, "thinking"), colour: COLOURS[recipe(live.by).colour]?.body ?? "currentColor", mayStop: !s.guest }, s.now ?? 0),
    // work in the replies has no line here for a command left running, so nothing here could stop it
    mayMove: !live.thread,
  }));

/** The commands that go on in the background of this chat. */
export const leftRunning = (s: RoomState): LeftRun[] =>
  (s.running ?? []).map((r) => ({ id: r.id, name: r.by ? nameOf(s, r.by) : "A command", face: r.by ? face(s, r.by, 24) : null, began: r.began, secs: Math.max(0, Math.round(((s.now ?? r.began) - r.began) / 1000)), mayStop: r.mayStop && !s.guest, ...(r.what ? { what: r.what } : {}) }));
