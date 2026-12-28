// From what the chat knows of the agents at work (LiveNow) to what the dock draws (WorkRun). The same for computer and phone.
import type { Flow, WorkRun } from "./dock.ts";
import type { LiveNow } from "./queries.ts";

/** What the screen knows of an agent that the data does not. */
export interface Look {
  name: string;
  face: WorkRun["face"];
  colour: string;
  mayStop: boolean;
}

// the data's newer fields: all optional, and without them the steps and the thought stand in
type Row = LiveNow & { began?: number; flow?: Flow[]; turn?: string };

/** The steps as they came, with the newest thought after them. */
function fromSteps(live: LiveNow): Flow[] {
  const steps = (live.steps ?? []).map((s, i): Flow => {
    const cut = s.you ? s.label.indexOf(": ") : -1;
    if (cut > 0) return { k: "you", id: "s" + i, at: 0, who: s.label.slice(0, cut), text: s.label.slice(cut + 2) };
    return { k: "step", id: "s" + i, label: s.label, state: s.state, ...(s.more ? { more: s.more } : {}) };
  });
  return live.thought ? [...steps, { k: "thought", id: "thought", at: 0, text: live.thought }] : steps;
}

function flowOf(row: Row): Flow[] {
  if (!row.flow) return fromSteps(row);
  if (!row.thought || row.flow.some((e) => e.k === "thought")) return row.flow;
  return [...row.flow, { k: "thought", id: "thought", at: 0, text: row.thought }];
}

// with nothing pushed, all the chat knows is the sentence "Mira is writing: Reading the files"
function doing(live: LiveNow, name: string): string {
  if (live.now) return live.now;
  if (live.words) return "Writing";
  const at = live.text.indexOf(" is writing: ");
  if (at >= 0) return live.text.slice(at + " is writing: ".length);
  const said = live.text.startsWith(name + " is ") ? live.text.slice(name.length + 4) : "";
  return said && said !== "writing" ? said.charAt(0).toUpperCase() + said.slice(1) : "Thinking";
}

export function runOf(live: LiveNow, look: Look, now: number): WorkRun {
  const row: Row = live;
  return {
    id: row.turn ?? (row.thread ? `${row.thread}:${row.by}` : row.by),
    by: row.by,
    ...(row.thread ? { thread: row.thread } : {}),
    name: look.name,
    face: look.face,
    colour: look.colour,
    mayStop: look.mayStop,
    state: row.steps?.at(-1)?.state === "waiting" ? "waiting" : "working",
    now: doing(row, look.name),
    ...(row.began ? { began: row.began } : {}),
    secs: row.began ? Math.max(0, Math.round((now - row.began) / 1000)) : 0,
    flow: flowOf(row),
    // in the data a person is already named in words
    said: (who) => who,
  };
}
