// Websites: the list, one website (publish, versions, log, domain, settings, password), and a new one. All state is inside mount().
import { wirePick } from "../pick.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { why } from "../why.ts";
import { siteActs } from "./acts.ts";
import type { Page } from "./acts.ts";
import { refusal, running } from "./model.ts";
import type { Domains, Backups, EnvList, Logs, Site, SiteList, VaultKey, Versions } from "./queries.ts";
import { siteHtml } from "./site-views.ts";
import { listHtml, newHtml, rowsHtml } from "./views.ts";

/** How often a website that is publishing is read again. */
const AGAIN_MS = 2500;

const empty = (): Page => ({ site: null, failed: false, versions: undefined, domains: undefined, env: undefined, backups: undefined, said: [], keys: [], records: null, log: null, typed: {}, sure: "", busy: false, notes: [] });

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let gone = false;
  let screen: "list" | "site" | "new" = "list";
  /** counts the screens: an answer that arrives after the person has moved on is not drawn over the next one */
  let at = 0;
  let list: SiteList | null | undefined;
  let listFailed = false;
  let find = "";
  let openId = "";
  let stopWaiting: (() => void) | null = null;
  const page = empty();
  const ac = new AbortController();
  el.classList.add("v2", "v2-sites");

  const body = (): string => {
    if (screen === "new") return newHtml(page);
    if (screen === "site") return siteHtml({ ...page, now: ctx.now() });
    return listHtml({ list, failed: listFailed, find, notes: page.notes });
  };

  const find1 = (a: string, id?: string): HTMLElement | undefined =>
    Array.from(el.querySelectorAll<HTMLElement>("[data-a]")).find((x) => x.dataset["a"] === a && (id === undefined || x.dataset["id"] === id));

  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const active = el.ownerDocument?.activeElement as HTMLInputElement | null | undefined;
    const had = active && el.contains(active) ? { a: active.dataset["a"] ?? "", id: active.dataset["id"], from: active.selectionStart, to: active.selectionEnd } : null;
    const top = el.scrollTop;
    el.innerHTML = `<div class="ws">${body()}</div>`; // standard-ok: every value from data goes through esc() in views.ts and site-views.ts
    el.scrollTop = top;
    if (!had) return;
    const next = find1(had.a, had.id) as HTMLInputElement | undefined;
    next?.focus({ preventScroll: true });
    if (next && typeof had.from === "number") next.setSelectionRange(had.from, had.to);
  };

  const wait = (): void => {
    stopWaiting?.();
    stopWaiting = null;
  };

  const readList = async (): Promise<void> => {
    try {
      list = (await ctx.data.get("sites.list")) as SiteList | null;
      listFailed = false;
    } catch {
      listFailed = list === undefined;
    }
    draw();
  };

  /** One part of the open website; a part that cannot be read says why and the rest still draws. */
  const part = async <T>(name: string, take: (got: T) => void, fail: (said: string) => void): Promise<void> => {
    const mine = at;
    try {
      const got = (await ctx.data.get(name, openId ? { siteId: openId } : undefined)) as T | null;
      if (mine !== at) return;
      if (!got) throw new Error("gone");
      take(got);
    } catch (e) {
      if (mine !== at) return;
      fail(why(e, "This could not be read."));
    }
    draw();
  };

  const readSite = (): Promise<void> =>
    part<{ site: Site }>(
      "sites.get",
      (got) => {
        page.site = got.site;
        page.failed = false;
      },
      () => {
        page.failed = !page.site;
      },
    );
  const readVersions = (): Promise<void> =>
    part<Versions>(
      "sites.versions",
      (got) => (page.versions = got.deployments),
      (said) => (page.versions = Array.isArray(page.versions) ? page.versions : said),
    );
  const readDomains = (): Promise<void> =>
    part<Domains>(
      "sites.domains",
      (got) => (page.domains = got.domains),
      (said) => (page.domains = said),
    );
  const readEnv = (): Promise<void> =>
    part<EnvList>(
      "sites.env",
      (got) => (page.env = got),
      (said) => (page.env = said),
    );
  const readKeys = async (): Promise<void> => {
    const mine = at;
    try {
      const got = (await ctx.data.get("sites.keys")) as VaultKey[] | null;
      if (mine !== at) return;
      page.keys = got ?? [];
    } catch {
      // without the Vault's names there is nothing to choose; typing a value and a public project still work
      if (mine !== at) return;
      page.keys = [];
    }
    draw();
  };

  /** The database's backups; while one is being made, they are read again shortly. */
  let stopBackups: (() => void) | null = null;
  const noBackups = (): void => {
    stopBackups?.();
    stopBackups = null;
  };
  const readBackups = async (): Promise<void> => {
    const mine = at;
    noBackups();
    await part<Backups>(
      "sites.backups",
      (got) => (page.backups = got),
      (said) => (page.backups = typeof page.backups === "object" ? page.backups : said),
    );
    if (mine !== at || gone || typeof page.backups !== "object" || !page.backups.backups.some((b) => b.state === "queued" || b.state === "running")) return;
    noBackups();
    stopBackups = ctx.later(AGAIN_MS, () => void readBackups());
  };

  /** The website and its versions; while one is publishing, both are read again shortly. */
  const reread = async (): Promise<void> => {
    const mine = at;
    wait();
    await Promise.all([readSite(), readVersions()]);
    if (mine !== at || gone) return;
    const busy = page.site?.state === "building" || page.site?.state === "queued" || (Array.isArray(page.versions) && page.versions.some(running));
    wait();
    if (busy) stopWaiting = ctx.later(AGAIN_MS, () => void reread());
  };

  const readAll = (): void => {
    void reread();
    void readDomains();
    void readEnv();
    void readKeys();
    void readBackups();
  };

  const go = (to: "list" | "site" | "new", id = ""): void => {
    const from = openId;
    at++;
    wait();
    noBackups();
    screen = to;
    openId = id;
    Object.assign(page, empty(), { picked: null });
    draw();
    if (to === "list") {
      (from ? find1("open", from) : find1("new"))?.focus();
      void readList();
    } else {
      find1("back")?.focus();
      if (to === "site") readAll();
      else void readKeys();
    }
    el.scrollTop = 0;
  };

  const write = (work: (here: () => boolean) => Promise<void>): void => {
    if (page.busy) return;
    page.busy = true;
    page.notes = [];
    const mine = at;
    draw();
    void (async () => {
      try {
        await work(() => mine === at);
      } catch (e) {
        if (mine === at) page.notes = [...page.notes, refusal(e)];
      }
      if (mine === at) page.busy = false;
      draw();
    })();
  };

  const readLog = async (deploymentId: string): Promise<void> => {
    const mine = at;
    const title = deploymentId ? "The log of publishing that version" : "What the website says while it runs";
    try {
      const got = (await ctx.data.get("sites.logs", { siteId: openId, ...(deploymentId ? { deploymentId } : {}) })) as Logs | null;
      if (mine !== at) return;
      page.log = { title, lines: got?.lines ?? [] };
    } catch (e) {
      if (mine !== at) return;
      page.log = { title, lines: [why(e, "The log could not be read.")] };
    }
    draw();
  };

  const actions: Record<string, (id: string, sure: string) => void> = {
    ...siteActs({
      page,
      ctx: () => ctx,
      draw,
      write,
      say: (text, bad) => {
        page.notes = [{ text, ...(bad ? { bad } : {}) }];
        draw();
      },
      open: (id) => go("site", id),
      reread,
      readDomains,
      readEnv,
      readBackups,
      el,
    }),
    open: (id) => go("site", id),
    new: () => go("new"),
    back: () => go("list"),
    retry: () => {
      if (screen === "site") {
        page.failed = false;
        draw();
        return readAll();
      }
      listFailed = false;
      list = undefined;
      draw();
      void readList();
    },
    log: () => void readLog(""),
    buildlog: (id) => void readLog(id),
    task: (id) => ctx.onOpen(id ? { kind: "task", id } : { kind: "tasks" }),
  };

  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      const a = b?.dataset["a"];
      if (!b || !a || !Object.prototype.hasOwnProperty.call(actions, a)) return;
      const sure = page.sure;
      page.sure = "";
      actions[a]!(b.dataset["id"] ?? "", sure);
    },
    { signal: ac.signal },
  );

  const typed = (e: Event): void => {
    const box = e.target as HTMLInputElement;
    const which = box.dataset["in"];
    if (!which) return;
    if (which === "find") {
      find = box.value;
      const rows = el.querySelector<HTMLElement>("[data-list]");
      if (rows) rows.innerHTML = rowsHtml((list?.sites ?? []).filter((s) => s.kind !== "artifact"), find); // standard-ok: every value from data goes through esc() in views.ts
      else draw();
    } else if (page.typed[which] !== box.value) {
      page.typed[which] = box.value;
      // choosing a secret takes the value box away
      if (which === "envKey") draw();
    }
  };
  wirePick(el, ac.signal);
  el.addEventListener("input", typed, { signal: ac.signal });
  el.addEventListener("change", typed, { signal: ac.signal });

  el.addEventListener(
    "keydown",
    (e) => {
      if ((e as KeyboardEvent).key !== "Escape" || screen === "list") return;
      e.preventDefault();
      go("list");
    },
    { signal: ac.signal },
  );

  const off = ctx.data.watch("sites.list", undefined, (v) => {
    if (!v) return;
    list = v as SiteList;
    listFailed = false;
    if (screen === "list") draw();
  });
  draw();
  void readList();
  if (ctx.id) go("site", ctx.id);

  return {
    update(next: SurfaceCtx): void {
      const moved = next.id !== ctx.id;
      ctx = next;
      if (moved) go(next.id ? "site" : "list", next.id ?? "");
      else draw();
    },
    unmount(): void {
      gone = true;
      wait();
      noBackups();
      ac.abort();
      off();
      el.innerHTML = "";
    },
  };
}
