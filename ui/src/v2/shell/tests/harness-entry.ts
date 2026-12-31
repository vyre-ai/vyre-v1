// The page the shell's own tests serve: mounts the shell on the shared sample provider and test clock, with a few stand-in surfaces for the windows.
// (The shared harness mounts a surface alone; the shell also needs a registry to fill its windows, which is why it has this page.)
import { TEST_START, createTestClock } from "../../clock.ts";
import type { TestClock } from "../../clock.ts";
import { createSampleProvider } from "../../provider/sample.ts";
import type { Surface, SurfaceCtx } from "../../surface.ts";
import { mount } from "../index.ts";
import { keepFoldersIn } from "../../files/folder-memory.ts";
import { mount as mountFiles } from "../../files/index.ts";
import { sample as filesSample } from "../../files/sample.ts";
import { remember } from "../../view/file-work.ts";
import { sample } from "../sample.ts";
import type { Counts, Project, ShellCtx } from "../types.ts";

export interface Started {
  surface: Surface;
  /** Messages the shell sent up through onAction. */
  actions: Array<Record<string, unknown>>;
  /** Targets the shell asked to open. */
  opened: Array<Record<string, unknown>>;
  /** Actions the shell took through ctx.data.act, in order. */
  acts: Array<{ a: string; input: unknown }>;
  /** Surfaces mounted and unmounted by name, in order ("mount room", "unmount room"), and what each was told ("say mail: text"). */
  log: string[];
  /** Actions and reads that fail, by name; a test empties it to let them work again. */
  fail: string[];
  /** The context a surface was mounted with, by name (the last one). */
  ctxOf: Record<string, SurfaceCtx>;
  clock: TestClock;
  /** What the file page remembers after somebody asks about a file. */
  remember: typeof remember;
  /** What the shell reads and acts through: a test may hold an answer back. */
  data: ShellCtx["data"];
}

declare global {
  interface Window {
    vyreShell: { start(el: HTMLElement, theme: "light" | "dark", patch?: Record<string, Partial<Project>>, counts?: Partial<Counts>, place?: string, spend?: Record<string, number>, reads?: Record<string, unknown>, fail?: string[]): Started };
    __shell: Started;
    __second?: Started;
  }
}

/** The surfaces the stand-in registry knows. Others are "not registered yet" and show their name. */
const KNOWN = new Set(["room", "work", "mail", "goal", "forum", "team", "data", "tasks"]);

window.vyreShell = {
  start(el, theme, patch, counts, place, spend, reads, fail) {
    const actions: Started["actions"] = [];
    const opened: Started["opened"] = [];
    const acts: Started["acts"] = [];
    const log: string[] = [];
    const ctxOf: Record<string, SurfaceCtx> = {};
    const clock = createTestClock(TEST_START);
    const failing = fail ?? [];
    const watching: { q: string; on: (v: never) => void }[] = [];
    const base = createSampleProvider(sample, clock);
    // "test.folders": the folders this person used before
    const kept = reads?.["test.folders"];
    if (kept) keepFoldersIn({ getItem: (k) => (k === "vyre.folders" ? JSON.stringify(kept) : null), setItem: () => {} });
    const data: ShellCtx["data"] = {
      ...base,
      watch: (q, i, on) => {
        if (failing.includes(q)) return () => {};
        if (!reads || !(q in reads)) return base.watch(q, i, on);
        queueMicrotask(() => on(reads[q] as never));
        const w = { q, on: on as (v: never) => void };
        watching.push(w);
        return () => void watching.splice(watching.indexOf(w), 1);
      },
      stream: (n, i, h) => base.stream(n, i, h),
      act: (a, input) => {
        acts.push({ a, input });
        if (failing.includes(a)) return Promise.reject(Object.assign(new Error(a), { sentence: "The server said no." }));
        /* what the server answers once this was done: { "test.after shell.project.start": { "shell.projects": [...] } } */
        if (reads) Object.assign(reads, reads["test.after " + a] ?? {});
        /* the same, and the server also tells whoever watches: { "test.push shell.reject": { "shell.asks": [...] } } */
        const pushed = (reads?.["test.push " + a] ?? {}) as Record<string, unknown>;
        if (reads) Object.assign(reads, pushed);
        for (const w of [...watching]) if (w.q in pushed) queueMicrotask(() => w.on(pushed[w.q] as never));
        if (reads && "test.answer " + a in reads) return Promise.resolve(reads["test.answer " + a] as never);
        if (a.startsWith("files.place.upload")) {
          log.push(`${a} ${JSON.stringify(input)}`);
          return Promise.resolve({ url: "/u", blobId: "blob1" } as never);
        }
        return base.act(a, input);
      },
      get: async (q, i) => {
        if (failing.includes(q)) throw new Error(q);
        // a read the sample has no answer for is answered by the test, where it gives one
        const v = await base.get(q, i).catch((e: unknown) => { if (reads && q in reads) return undefined as never; throw e; });
        if (reads && reads[q] === "test.never") return new Promise<never>(() => {}); // a server that has not answered this one yet
        if (reads && q in reads) return reads[q];
        if (q === "shell.spend" && spend) return { byProject: { ...(v as { byProject: Record<string, number> }).byProject, ...spend } };
        if (q === "shell.projects" && patch) return (v as Project[]).map((p) => ({ ...p, ...(patch[p.id] ?? {}) }));
        const key = /^shell\.count\.(running|needs|messages)$/.exec(q)?.[1] as keyof Counts | undefined;
        if (key && counts && counts[key] !== undefined) return { count: counts[key] };
        return v;
      },
    };
    const ctx: ShellCtx & { place?: string } = {
      ...(place !== undefined ? { place } : {}),
      /* a test names the old pages this person has, and which of them need a computer */
      ...(reads && "test.older" in reads ? { older: (id: string) => ((reads["test.older"] as string[]).includes(id) ? "computer" : () => void log.push("older " + id)) } : {}),
      view: "home",
      theme,
      data,
      now: () => clock.now(),
      later: (ms, fn) => clock.later(ms, fn),
      onAction: (a) => void actions.push(a),
      onOpen: (t) => void opened.push({ ...t }),
      // "test.big": a file too large to travel inside a request, so it has to be uploaded
      pickFile: async () => [reads && "test.big" in reads ? new File([new Uint8Array(300_000)], "scan.pdf") : new File(["hello"], "plan.txt", { type: "text/plain" })],
      ...(reads && "test.big" in reads ? { putBlob: async () => void log.push("put blob") } : {}),
      mountSurface: (name, box, c) => {
        // "test.files": the real Files surface on its own sample, for what the frame and a folder's page do together
        if (name === "files" && reads && "test.files" in reads) return mountFiles(box, { ...c, data: createSampleProvider(filesSample, clock) });
        // Settings stands in only for a test that asks: others rely on it being a surface the shell does not know
        if (!KNOWN.has(name) && !(name === "settings" && reads && "test.settings" in reads) && !(name === "vault" && reads && "test.vault" in reads)) return null;
        log.push("mount " + name);
        ctxOf[name] = c;
        box.innerHTML = `<div class="stub" data-stub="${name}">${name} ${c.id ?? ""}</div>`;
        return {
          update: (n) => {
            if (n.side !== undefined) c.side = n.side;
            if (n.view !== undefined) log.push(`update ${name} view=${n.view}`);
            if (n.id !== undefined) log.push(`update ${name} id=${n.id}`);
            if (n.start !== undefined) log.push(`update ${name} start=${n.start.join(",")}`);
            if (n.ownBox !== undefined) log.push(`update ${name} ownBox=${n.ownBox}`);
          },
          say: (text, files) => {
            log.push(`say ${name}: ${text}${files?.length ? ` [${files.map((f) => f.name).join(", ")}]` : ""}`);
            return name === "mail" || name === "forum" || (name === "room" && !!files?.length);
          },
          ...(name === "room" ? { begin: (way: string) => void log.push(`begin room: ${way}`) } : {}),
          ...(name === "data" && (c.id ?? "").includes("~") ? { hint: () => "Write to Mira" } : {}),
          ...(name === "forum" ? { readsFiles: () => true, files: () => "Everyone who works here can open this. Guests cannot.", hint: () => box.querySelector("[data-words]")?.textContent ?? "Post to everyone" } : {}),
          unmount: () => void log.push("unmount " + name),
        };
      },
    };
    return { surface: mount(el, ctx), actions, opened, acts, log, ctxOf, clock, data, fail: failing, remember };
  },
};
