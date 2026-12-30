// Who is using Chrome right now, for the head of a chat: its button shows only while one of the chat's agents does.
import type { Project } from "./types.ts";

export interface ChromeRow {
  agentId: string;
  /** it is doing something, or waits for a person */
  busy: boolean;
  lastActiveAt?: number | undefined;
  /** its agent is working right now */
  working: boolean;
}
/** Between two steps a browser is idle for a moment: it still counts as in use for this long. */
export const CHROME_LINGER_MS = 120_000;

/**
 * The browsers of `computers.browser.profiles` that are awake, with who is working from `engine.now`. A person opening, watching or taking over a browser counts as use in the box
 * (`lastActiveAt`, `takeoverBy`), so neither is a sign of the agent: only its own step, a stuck page, or a recent use while it works.
 */
export function chromeRowsOf(answer: unknown, now?: unknown): ChromeRow[] {
  const at = (now as { working?: unknown } | null | undefined)?.working;
  const working = new Set((Array.isArray(at) ? (at as Record<string, unknown>[]) : []).map((w) => String(w["agentId"])));
  const rows = (answer as { profiles?: unknown } | null)?.profiles;
  return (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [])
    .filter((p) => p["state"] !== "asleep" && p["state"] !== "error")
    .map((p) => ({
      agentId: String(p["agentId"]),
      busy: p["busy"] === true || p["state"] === "waiting" || Number((p["held"] as { count?: number } | undefined)?.count ?? 0) > 0,
      ...(typeof p["lastActiveAt"] === "number" ? { lastActiveAt: p["lastActiveAt"] } : {}),
      working: working.has(String(p["agentId"])),
    }));
}

export interface ChromeUse {
  set(rows: readonly ChromeRow[]): void;
  /** One of this chat's agents uses Chrome: the project's own, or the one the chat is with. */
  shows(project: Project | undefined, projectId: string | undefined, withAgent: string | undefined): boolean;
  stop(): void;
}

export interface ChromeDeps {
  now(): number;
  /** The agents in a project that carries no team of its own. */
  members(projectId: string): Promise<string[]>;
  redraw(): void;
  /** Starts reading who is using Chrome; gives back how to stop. */
  watch(cb: (rows: readonly ChromeRow[]) => void): () => void;
  /** The surface clock: runs fn after ms, and gives back how to call it off. */
  later(ms: number, fn: () => void): () => void;
}

export function chromeUse(d: ChromeDeps): ChromeUse {
  let rows: readonly ChromeRow[] = [];
  let off = (): void => {};
  let unwatch: (() => void) | undefined;
  let started = false;
  let stopped = false;
  const known = new Map<string, string[]>();
  const asked = new Set<string>();
  const inUse = (r: ChromeRow): boolean => r.busy || (r.working && r.lastActiveAt !== undefined && d.now() - r.lastActiveAt < CHROME_LINGER_MS);
  /* nothing is said when the linger runs out, so the head is drawn again then */
  const wait = (): void => {
    off();
    const ends = rows.filter((r) => !r.busy && inUse(r)).map((r) => (r.lastActiveAt as number) + CHROME_LINGER_MS - d.now());
    if (ends.length)
      off = d.later(Math.min(...ends), () => {
        d.redraw();
        wait();
      });
  };
  const membersOf = (id: string): string[] => {
    if (!asked.has(id)) {
      asked.add(id);
      void d.members(id).then(
        (agents) => {
          known.set(id, agents);
          d.redraw();
        },
        () => asked.delete(id), // standard-ok: not answered, so the next change asks again
      );
    }
    return known.get(id) ?? [];
  };
  const set = (next: readonly ChromeRow[]): void => {
    rows = next;
    asked.clear(); // who is in a project may have changed; the last answer stands until the new one is here
    wait();
  };
  /* nothing is asked until a chat is on screen: Home does not show the button. Not from inside a drawing, which the first answer may redraw */
  const start = (): void => {
    if (started) return;
    started = true;
    queueMicrotask(() => {
      if (!stopped)
        unwatch = d.watch((next) => {
          set(next);
          d.redraw();
        });
    });
  };
  return {
    set,
    shows(project, projectId, withAgent) {
      start();
      const using = rows.filter(inUse);
      if (!using.length) return false;
      const team = project?.team.map((a) => a.id) ?? [];
      const agents = [...(withAgent ? [withAgent] : []), ...(team.length || !projectId?.startsWith("prj_") ? team : membersOf(projectId))];
      return using.some((r) => agents.includes(r.agentId));
    },
    stop: () => {
      stopped = true;
      off();
      unwatch?.();
    },
  };
}
