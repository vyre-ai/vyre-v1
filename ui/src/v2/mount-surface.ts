// How a surface mounts another by name (the shell's windows): ctx.mountSurface(name, el, ctx). It answers at once with a handle, because the shell draws the window before the code arrives;
// the child's code, stylesheet, sample and live maps load behind it. The child gets ITS OWN data (a provider built from its own maps), the host's clock, and only the part to open from start on a live Space.
// A name that is not registered answers null, so the shell shows the name quietly.
import type { Clock } from "./clock.ts";
import { keepLoading, showLoadLine } from "./keep-loading.ts";
import type { PickFile } from "./pick-file.ts";
import type { DataProvider } from "./provider/types.ts";
import type { Registry, ResolvedSurface } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

export interface MountDeps {
  registry: Registry;
  clock: Clock;
  /** The data one surface gets (live over the runtime, or its sample). Called once per child mount. */
  providerFor(resolved: ResolvedSurface, clock: Clock): DataProvider;
  /** The host's one file picker, given to every child. */
  pickFile: PickFile;
  /** The host's picture fetcher, given to every child. */
  blobUrl?: SurfaceCtx["blobUrl"];
  /** The host's one way to send a file's bytes, given to every child. */
  putBlob?: SurfaceCtx["putBlob"];
  /** The host's one way to copy, given to every child. */
  copy?: SurfaceCtx["copy"];
  /** The host's way into the old screens, given to every child. */
  older?: SurfaceCtx["older"];
  /** See SurfaceCtx.may, given to every child. */
  may?: SurfaceCtx["may"];
  /** Start tokens reach a child only on sample data, all but the one that says which part to open (startFor). */
  allowStart: boolean;
}

/** What of a start reaches a surface: everything on sample data, else only page=<part>, which opens a part, and license, which opens the field for the code there. Neither invents anything. */
export const startFor = (all: boolean, start: SurfaceCtx["start"] | null): SurfaceCtx["start"] => {
  if (all || !start) return start ?? undefined;
  const pages = start.filter((t) => /^page=[a-z-]+$/.test(t));
  return pages.length ? [...pages, ...start.filter((t) => t === "license")] : undefined;
};

export function createMountSurface(deps: MountDeps): NonNullable<SurfaceCtx["mountSurface"]> {
  const mountSurface = (name: string, el: HTMLElement, childCtx: SurfaceCtx): Surface | null => {
    if (!deps.registry.has(name)) return null;
    let inner: Surface | null = null;
    let latest: SurfaceCtx = childCtx;
    const pending: Partial<SurfaceCtx>[] = [];
    // files handed over before the code arrived wait here: Home hands them over as the window opens
    const handed: [string, File[]][] = [];
    // and a sentence to begin, pressed on the page before
    const begun: string[] = [];
    const ctxFor = (r: ResolvedSurface, from: SurfaceCtx): SurfaceCtx => {
      const c: SurfaceCtx = {
        ...from,
        data: deps.providerFor(r, deps.clock),
        now: () => deps.clock.now(),
        later: (ms, fn) => deps.clock.later(ms, fn),
        pickFile: deps.pickFile,
        blobUrl: deps.blobUrl,
        putBlob: deps.putBlob,
        copy: deps.copy,
        older: deps.older,
        may: deps.may,
        mountSurface,
      };
      const opening = startFor(deps.allowStart, from.start);
      if (opening === undefined) delete c.start;
      else c.start = opening;
      return c;
    };
    let clear = (): void => undefined;
    const stop = keepLoading(
      deps.registry,
      name,
      (ms, fn) => deps.clock.later(ms, fn),
      (r) => {
        clear();
        inner = r.module.mount(el, ctxFor(r, latest));
        for (const p of pending.splice(0)) inner.update(p);
        for (const [text, files] of handed.splice(0)) inner.say?.(text, files);
        for (const way of begun.splice(0)) inner.begin?.(way);
      },
      () => (clear = showLoadLine(el)),
    );
    return {
      update(next) {
        const patch = { ...next };
        // a child's data, clock and door are the host's, whatever the parent hands over
        delete patch.data;
        delete patch.now;
        delete patch.later;
        delete patch.pickFile;
        delete patch.blobUrl;
        delete patch.putBlob;
        delete patch.copy;
        delete patch.older;
        delete patch.may;
        delete patch.mountSurface;
        const opening = startFor(deps.allowStart, patch.start);
        if (opening === undefined) delete patch.start;
        else patch.start = opening;
        latest = { ...latest, ...patch };
        if (inner) inner.update(patch);
        else pending.push(patch);
      },
      say(text, files) {
        if (inner) return inner.say?.(text, files) ?? false;
        if (!files?.length) return false;
        handed.push([text, files]);
        return true;
      },
      // a name pressed in the window path; a page with no way of its own gets it as the thing to open
      way(id) {
        if (inner?.way) inner.way(id);
        else if (inner) inner.update({ id });
        else pending.push({ id });
      },
      begin(way) {
        if (inner) inner.begin?.(way);
        else begun.push(way);
      },
      files: () => inner?.files?.() ?? null,
      readsFiles: () => inner?.readsFiles?.() ?? false,
      // only a page with a way of its own says it takes files: the app keeps its plus by this
      get addFiles() {
        const s = inner;
        return s?.addFiles && (() => s.addFiles!());
      },
      hint: () => inner?.hint?.() ?? "",
      hasBox: () => inner?.hasBox?.() ?? false,
      rename: (anchor) => inner?.rename?.(anchor),
      options: () => inner?.options?.(),
      unmount() {
        stop();
        clear();
        pending.length = 0;
        handed.length = 0;
        begun.length = 0;
        const s = inner;
        inner = null;
        s?.unmount();
      },
    };
  };
  return mountSurface;
}
