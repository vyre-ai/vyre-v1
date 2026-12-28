// Which model wrote each agent reply, read once per reply from the turn recorded for it (room.wrote -> engine.turn.of_message).
import { modelName } from "../../../../lib/model-names.ts";
import type { SurfaceData } from "../surface.ts";
import { effortWord } from "./effort.ts";
import type { Wrote } from "./queries.ts";
import type { RoomState } from "./view.ts";

/** What a reply's header says about the model that wrote it: its name, and how hard it thought. */
export const stampWords = (w: Wrote): string => [modelName(w.model), w.effort ? effortWord(w.effort) : ""].filter(Boolean).join(", ");

/** Reads the recorded turn for each agent reply that has no stamp yet. A failed read is tried again next time; a reply with no recorded turn keeps no stamp. */
export async function readWrote(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const v = state.view;
  if (!v) return;
  const thread = v.thread.id;
  const stamped = (state.stamps ??= {});
  const waiting = v.messages.filter((m) => m.k === "m" && m.by !== state.me && stamped[m.id] === undefined);
  if (!waiting.length) return;
  for (const m of waiting) stamped[m.id] = "loading";
  await Promise.all(
    waiting.map(async (m) => {
      try {
        const got = (await data.get("room.wrote", { thread, messageId: m.id })) as Wrote | null;
        stamped[m.id] = got ?? null;
      } catch {
        delete stamped[m.id];
      }
    }),
  );
  if (state.view?.thread.id === thread) redraw();
}
