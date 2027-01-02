// The surfaces, by name, each loaded the first time it is asked for (a dynamic import: Metro in the app, esbuild in the harness). Adding a surface is one line at the bottom of this file:
//   add("chat", "Chat", { load: () => import("./chat/index.ts"), css: () => import("./chat/chat.css"), sample: () => import("./chat/sample.ts"), live: () => import("./chat/live.ts") });
// A surface's sample.ts exports `sample` (a SampleSet) and its live.ts exports `maps` (LiveMaps); `default` is accepted for either. A live.ts whose maps name capabilities it composes itself also exports `client`, which wraps the app's client.
import type { Surface, SurfaceCtx, SurfaceModule } from "./surface.ts";
import type { LiveClient, LiveMaps, SampleSet } from "./provider/types.ts";

type Loaded<T> = Promise<T>;

export interface SurfaceEntry {
  name: string;
  /** What a list shows. Plain words. */
  title: string;
  load(): Loaded<SurfaceModule>;
  /** The surface's stylesheet: imported before the first mount, so the first frame is styled. */
  css?(): Loaded<unknown>;
  sample?(): Loaded<Record<string, unknown>>;
  live?(): Loaded<Record<string, unknown>>;
  /** Screens of the module, for the harness list: `view` values worth a picture. */
  views?: string[];
}

export interface ResolvedSurface {
  entry: SurfaceEntry;
  module: SurfaceModule;
  sample: SampleSet;
  maps: LiveMaps;
  /** The client the maps are read through, made from the app's own. Absent: the app's own. */
  client?: (app: LiveClient) => LiveClient;
}

export interface Registry {
  add(name: string, title: string, parts: Omit<SurfaceEntry, "name" | "title">): void;
  has(name: string): boolean;
  names(): string[];
  entries(): SurfaceEntry[];
  get(name: string): SurfaceEntry | undefined;
  /** Load a surface's code, stylesheet, sample and live maps. Rejects with the surface's name when it is not registered. */
  resolve(name: string): Promise<ResolvedSurface>;
  /** Resolve and mount. */
  mount(name: string, el: HTMLElement, ctx: SurfaceCtx): Promise<Surface>;
}

function pick<T>(mod: Record<string, unknown> | undefined, names: string[], fallback: T): T {
  if (!mod) return fallback;
  for (const n of names) if (mod[n] !== undefined) return mod[n] as T;
  return fallback;
}

export interface RegistryOptions {
  /** Loaded before any surface's own stylesheet: the shared tokens. The app's registry passes `() => import("./tokens.css")`. */
  base?(): Loaded<unknown>;
}

export function createRegistry(opts: RegistryOptions = {}): Registry {
  const map = new Map<string, SurfaceEntry>();
  const cache = new Map<string, Promise<ResolvedSurface>>();
  const r: Registry = {
    add(name, title, parts) {
      if (map.has(name)) throw new Error(`surface ${name} is already registered`);
      map.set(name, { name, title, ...parts });
    },
    has: (n) => map.has(n),
    names: () => [...map.keys()],
    entries: () => [...map.values()],
    get: (n) => map.get(n),
    resolve(name) {
      const hit = cache.get(name);
      if (hit) return hit;
      const entry = map.get(name);
      if (!entry) return Promise.reject(new Error(`no surface named ${name}`));
      const p = (async (): Promise<ResolvedSurface> => {
        const styles = async (): Promise<void> => {
          await opts.base?.();
          await entry.css?.();
        };
        // asked for together: one after the other, each was one more wait on a slow line
        const [module, sample, live] = await Promise.all([entry.load(), entry.sample?.(), entry.live?.(), styles()]);
        return {
          entry,
          module,
          sample: pick<SampleSet>(sample, ["sample", "samples", "default"], {}),
          maps: pick<LiveMaps>(live, ["maps", "live", "default"], {}),
          ...(live?.["client"] ? { client: live["client"] as (app: LiveClient) => LiveClient } : {}),
        };
      })();
      // a failed load is not kept: asking again tries again
      p.catch(() => cache.delete(name));
      cache.set(name, p);
      return p;
    },
    async mount(name, el, ctx) {
      const { module } = await r.resolve(name);
      return module.mount(el, ctx);
    },
  };
  return r;
}

/** The app's registry. */
// the base: shared tokens, then the agent faces' stylesheet every surface draws with
export const registry: Registry = createRegistry({
  base: () => Promise.all([import("./tokens.css"), import("./faces/faces.css"), import("./file-chips.css"), import("./composer.css"), import("./key-who.css"), import("./copy-context.css"), import("./at-list.css"), import("./notice.css")]),
});
const add = registry.add;

// ---- registered surfaces: one line each, added as lanes merge ----
add("forum", "Forum", {
  load: () => import("./forum/index.ts"),
  css: () => import("./forum/forum.css"),
  sample: () => import("./forum/sample.ts"),
  live: () => import("./forum/live.ts"),
});
add("shell", "Shell", {
  load: () => import("./shell/index.ts"),
  css: () => Promise.all([import("./shell/shell.css"), import("./shell/tile.css"), import("./begin.css"), import("./ideas.css"), import("./home-question.css")]),
  sample: () => import("./shell/sample.ts"),
  live: () => import("./shell/live.ts"),
});
add("room", "Room", {
  load: () => import("./room/index.ts"),
  css: () => Promise.all([import("./room/room.css"), import("./fresh.css")]),
  sample: () => import("./room/sample.ts"),
  live: () => import("./room/live.ts"),
});
add("library", "Library", {
  load: () => import("./library/index.ts"),
  css: () => import("./library/library.css"),
  sample: () => import("./library/sample.ts"),
  live: () => import("./library/live.ts"),
});
add("files", "Files", {
  load: () => import("./files/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./files/files.css"), import("./files/preview.css"), import("./table/table.css")]),
  sample: () => import("./files/sample.ts"),
  live: () => import("./files/live.ts"),
});
add("data", "Data", {
  load: () => import("./data/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./data/data.css"), import("./sign/sign.css")]),
  sample: () => import("./data/sample.ts"),
  live: () => import("./data/live.ts"),
});
add("run", "Run", {
  load: () => import("./run/index.ts"),
  css: () => import("./run/run.css"),
  sample: () => import("./run/sample.ts"),
  live: () => import("./run/live.ts"),
});
add("make", "Make", {
  load: () => import("./make/index.ts"),
  css: () => import("./make/make.css"),
  sample: () => import("./make/sample.ts"),
  live: () => import("./make/live.ts"),
});
add("grow", "Grow", {
  load: () => import("./grow/index.ts"),
  css: () => import("./grow/grow.css"),
  sample: () => import("./grow/sample.ts"),
  live: () => import("./grow/live.ts"),
});
add("work", "Work", {
  load: () => import("./work/index.ts"),
  css: () => import("./work/work.css"),
  sample: () => import("./work/sample.ts"),
  live: () => import("./work/live.ts"),
});
add("view", "Project page", {
  load: () => import("./view/index.ts"),
  css: () => Promise.all([import("./view/view.css"), import("./view/canvas.css"), import("./sign/sign.css")]),
  sample: () => import("./view/sample.ts"),
  live: () => import("./view/live.ts"),
});
add("goal", "Goal", {
  load: () => import("./goal/index.ts"),
  css: () => import("./goal/goal.css"),
  sample: () => import("./goal/sample.ts"),
  live: () => import("./goal/live.ts"),
});
add("chrome", "Chrome", {
  load: () => import("./chrome/index.ts"),
  css: () => import("./chrome/chrome.css"),
  sample: () => import("./chrome/sample.ts"),
  live: () => import("./chrome/live.ts"),
});
add("learn", "Learn", {
  load: () => import("./learn/index.ts"),
  css: () => import("./learn/learn.css"),
  sample: () => import("./learn/sample.ts"),
  live: () => import("./learn/live.ts"),
});
add("vault", "Vault", {
  load: () => import("./vault/index.ts"),
  css: () => import("./vault/vault.css"),
  sample: () => import("./vault/sample.ts"),
  live: () => import("./vault/live.ts"),
});
add("ledger", "Ledger", {
  load: () => import("./ledger/index.ts"),
  css: () => import("./ledger/ledger.css"),
  sample: () => import("./ledger/sample.ts"),
  live: () => import("./ledger/live.ts"),
});
add("mail", "Mail", {
  load: () => import("./mail/index.ts"),
  css: () => import("./mail/mail.css"),
  sample: () => import("./mail/sample.ts"),
  live: () => import("./mail/live.ts"),
});
add("huddle", "Huddle", {
  load: () => import("./huddle/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./huddle/huddle.css")]),
  sample: () => import("./huddle/sample.ts"),
  live: () => import("./huddle/live.ts"),
});
add("phone", "Phone", {
  load: () => import("./phone/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./phone/phone.css"), import("./learn/learn.css"), import("./room/room.css"), import("./begin.css"), import("./fresh.css"), import("./ideas.css"), import("./home-question.css")]),
  sample: () => import("./phone/sample.ts"),
  live: () => import("./phone/live.ts"),
});
add("app", "App", {
  load: () => import("./app/index.ts"),
  css: () => import("./app/app.css"),
  sample: () => import("./app/sample.ts"),
  live: () => import("./app/live.ts"),
});
add("team", "Team", {
  load: () => import("./team/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./team/team.css")]),
  sample: () => import("./team/sample.ts"),
  live: () => import("./team/live.ts"),
});
add("autos", "Automations", {
  load: () => import("./autos/index.ts"),
  css: () => Promise.all([import("./faces/faces.css"), import("./autos/autos.css")]),
  sample: () => import("./autos/sample.ts"),
  live: () => import("./autos/live.ts"),
});
add("settings", "Settings", {
  load: () => import("./settings/index.ts"),
  css: () => Promise.all([import("./settings/settings.css"), import("./settings/sys.css"), import("./aisignin/signin.css")]),
  sample: () => import("./settings/sample.ts"),
  live: () => import("./settings/live.ts"),
  views: ["settings", "ai", "link", "storage", "runtime", "install", "usage"],
});
add("start", "Start", {
  load: () => import("./start/index.ts"),
  css: () => import("./start/start.css"),
  sample: () => import("./start/sample.ts"),
  live: () => import("./start/live.ts"),
  views: ["first", "join", "door"],
});
add("dashboard", "Dashboard", {
  load: () => import("./dashboard/index.ts"),
  css: () => import("./dashboard/dashboard.css"),
  sample: () => import("./dashboard/sample.ts"),
  live: () => import("./dashboard/live.ts"),
});

add("computers", "Compute Manager", {
  load: () => import("./computers/index.ts"),
  css: () => import("./computers/computers.css"),
  sample: () => import("./computers/sample.ts"),
  live: () => import("./computers/live.ts"),
});

add("tv", "TV", {
  load: () => import("./tv/index.ts"),
  css: () => import("./tv/tv.css"),
  sample: () => import("./tv/sample.ts"),
  live: () => import("./tv/live.ts"),
});

add("kits", "Ready-made", {
  load: () => import("./kits/index.ts"),
  css: () => import("./kits/kits.css"),
  sample: () => import("./kits/sample.ts"),
  live: () => import("./kits/live.ts"),
});
add("forms", "Forms", { load: () => import("./forms/index.ts"), css: () => import("./forms/forms.css"), sample: () => import("./forms/sample.ts"), live: () => import("./forms/live.ts") });
add("sites", "Websites", { load: () => import("./sites/index.ts"), css: () => import("./sites/sites.css"), sample: () => import("./sites/sample.ts"), live: () => import("./sites/live.ts") });

add("templates", "Templates", { load: () => import("./templates/index.ts"), css: () => import("./templates/templates.css"), sample: () => import("./templates/sample.ts"), live: () => import("./templates/live.ts") });

add("tasks", "Tasks", {
  load: () => import("./tasks/index.ts"),
  css: () => import("./tasks/tasks.css"),
  sample: () => import("./tasks/sample.ts"),
  live: () => import("./tasks/live.ts"),
});

add("calendar", "Calendar", {
  load: () => import("./calendar/index.ts"),
  css: () => import("./calendar/calendar.css"),
  sample: () => import("./calendar/sample.ts"),
  live: () => import("./calendar/live.ts"),
});

add("welcome", "The way in", {
  load: () => import("./welcome/index.ts"),
  css: () => import("./welcome/welcome.css"),
  sample: () => import("./welcome/sample.ts"),
  live: () => import("./welcome/live.ts"),
});
add("board", "Board", {
  load: () => import("./board/index.ts"),
  css: () => import("./board/board.css"),
  sample: () => import("./board/sample.ts"),
  live: () => import("./board/live.ts"),
});
