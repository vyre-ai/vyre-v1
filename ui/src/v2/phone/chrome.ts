// Chrome from a phone chat: where its button and its menu line lead, and whether one of the chat's agents uses Chrome right now.
import type { SurfaceCtx } from "../surface.ts";
import { chromeUse, type ChromeRow } from "../shell/chrome.ts";
import { colleagueOf } from "../room/model.ts";
import type { Thread } from "./types.ts";

/** The work screen a chat's Chrome is on: its project's, or the one of the agent it is with. Empty when the chat has neither. */
export function chromeIdOf(t: Thread, me: string): string {
  if (t.project.id.startsWith("prj_")) return t.project.id;
  return t.of?.agent ?? (colleagueOf(t.thread.who, t.thread.people, me) || "");
}

export interface PhoneChrome {
  /** The work screen to open while one of this chat's agents uses Chrome; empty at any other time. */
  inUse(t: Thread, me: string): string;
  stop(): void;
}

export function phoneChrome(ctx: () => SurfaceCtx, redraw: () => void): PhoneChrome {
  const use = chromeUse({
    now: () => ctx().now(),
    members: async (projectId) => ((await ctx().data.get("shell.members", { projectId })) as string[] | null) ?? [],
    redraw,
    watch: (cb) => ctx().data.watch("shell.chrome", undefined, (v) => cb((v as ChromeRow[] | null) ?? [])),
    later: (ms, fn) => ctx().later(ms, fn),
  });
  return {
    inUse(t, me) {
      const id = chromeIdOf(t, me);
      const agent = t.of?.agent ?? (colleagueOf(t.thread.who, t.thread.people, me) || undefined);
      return id && use.shows(undefined, t.project.id, agent) ? id : "";
    },
    stop: () => use.stop(),
  };
}
