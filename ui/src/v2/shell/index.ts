// The shell: the frame of the product. Top line, the wall (Home), windows (a project or a tool opens as a rounded window; two-up is chat left and the
// resource right), the notch with Vyre's mark, the one composer, the account menu, the need-you panel, search, back and forward, and Away.
// Ported from the prototype's host (next-b). All state is in one App made inside mount; a window's body is another surface, mounted by name through
// ctx.mountSurface, and the shell never imports those modules.
import { drawAsked } from "./box.ts";
import { bringBack } from "./box.ts";
import { readStarts } from "./drafts.ts";
import { installActions } from "./actions.ts";
import { createApp } from "./app.ts";
import { installAsk } from "./ask.ts";
import { closeCustomize } from "../customize/customize.ts";
import { createAttach } from "./attach.ts";
import { attach } from "./events.ts";
import { installHistory } from "./history.ts";
import { drawReminder, settleReminders } from "./reminders.ts";
import type { Reminder } from "./reminders.ts";
import { installRender } from "./render.ts";
import { installStage } from "./stage-dom.ts";
import type { Archived, Ask, Checklist, Counts, Project, ShellCtx, Surface } from "./types.ts";

/** How long the chat on screen gets to say that its new message was read. */
const SEEN_MS = 1500;

export function mount(el: HTMLElement, ctx: ShellCtx): Surface {
  const app = createApp(el, ctx);
  installRender(app);
  installStage(app);
  installHistory(app);
  installAsk(app);
  app.attach = createAttach(app);
  const actions = installActions(app);
  const detach = attach(app, actions);
  const { S } = app;
  const first = (ctx as { place?: unknown }).place;
  if (typeof first === "string") app.placeState.pending = first;
  void app.load();
  app.field.value = ctx.draft ?? "";
  bringBack(app);
  /* an app asking to join writes nothing to the Space, so no change announces it: look while the person is waiting for one */
  let stop: () => void = () => undefined;
  let closed = false;
  app.listen = async () => {
    stop();
    let w: { listening: boolean; asks: Ask[] } | null = null;
    try {
      w = (await app.get("shell.waiting")) as { listening: boolean; asks: Ask[] } | null;
    } catch { // standard-ok: the next request to listen reads again, and the sign-in page leads to Allow by itself
      w = null;
    }
    if (closed) return;
    const next = w?.asks ?? [];
    if (next.map((a) => a.id).join() !== S.waiting.map((a) => a.id).join()) {
      S.waiting = next;
      app.merge();
      app.join();
      app.renderTop();
      app.renderWall();
      app.renderLayers();
      app.notch.fit();
    }
    stop();
    if (w?.listening) stop = ctx.later(4000, () => void app.listen());
  };
  const heard = (): void => void app.listen();
  globalThis.addEventListener?.("vyre:listening", heard);
  void app.listen();
  /* the chat on screen says a moment later that its new message was read: a higher number is asked again before it shows */
  let unasked: () => void = () => undefined;
  let counted = false;
  const messages = (v: unknown): void => {
    unasked();
    const more = ((v as { count: number } | null)?.count ?? 0) > S.counts.messages;
    if (!counted || !more) {
      counted = true;
      return count("messages")(v);
    }
    unasked = ctx.later(SEEN_MS, () => void app.get("shell.count.messages").catch(() => v).then((now) => closed || count("messages")(now))); // standard-ok: not answered, so the number that came stands
  };
  /* the product's changes: each watched read lands in the store and redraws only what shows it */
  const count = (key: keyof Counts) => (v: unknown): void => {
    const n = (v as { count: number } | null)?.count ?? 0;
    if (key === "needs") {
      S.taskNeeds = n;
      app.merge();
    } else S.counts = { ...S.counts, [key]: n };
    app.renderTop();
    if (key === "needs") {
      S.read.needs = v != null;
      app.renderWall();
    }
    app.notch.fit();
  };
  /* what was set aside costs a call, so opening Home does not ask for it while something else waits */
  let unwatchAside: () => void = () => undefined;
  let asideRead = false;
  app.readAside = () => {
    if (closed || asideRead || !(S.tray || (S.read.needs && S.counts.needs === 0))) return;
    asideRead = true;
    unwatchAside = ctx.data.watch("shell.aside", undefined, (v) => {
      S.aside = (v as Ask[] | null) ?? [];
      app.renderWall();
      app.renderLayers();
    });
  };
  const off = [
    ctx.data.watch("shell.home.question", undefined, (v) => {
      app.asked.set(v);
      drawAsked(app);
    }),
    ctx.data.watch("shell.projects.archived", undefined, (v) => {
      S.archived = (v as Archived[] | null) ?? [];
      app.renderWall();
    }),
    ctx.data.watch("shell.projects", undefined, (v) => {
      S.read.projects = v != null;
      if (v != null) S.read.failed = false;
      S.raw = (v as Project[] | null) ?? [];
      S.projects = S.raw;
      app.join();
      app.renderWall();
      app.renderStage();
      void readStarts(app).then((starts) => {
        S.starts = starts;
        app.merge();
        app.join();
        app.renderTop();
        app.renderWall();
        app.renderLayers();
      });
      /* the money comes from the spend log, a read of its own: the card shows the goal's figure until it lands */
      void app.spend();
    }),
    ctx.data.watch("shell.checklist", undefined, (v) => {
      const c = v as Checklist | null;
      S.checklist = c && c.visible && c.items.some((i) => !i.done) ? c : null;
      app.renderWall();
    }),
    ctx.data.watch("shell.reminders", undefined, (v) => {
      if (v == null) return;
      S.reminders.list = (v as { items: Reminder[] }).items;
      settleReminders(app);
      drawReminder(app);
    }),
    ctx.data.watch("shell.asks", undefined, (v) => {
      S.taskAsks = (v as Ask[] | null) ?? [];
      if (v != null) settleReminders(app);
      app.merge();
      app.join();
      app.renderTop();
      app.renderWall();
      app.renderLayers();
    }),
    () => unwatchAside(),
    () => app.chrome.stop(),
    ctx.data.watch("shell.count.running", undefined, count("running")),
    ctx.data.watch("shell.count.needs", undefined, count("needs")),
    ctx.data.watch("shell.count.messages", undefined, messages),
    () => unasked(),
    ctx.data.watch("shell.faces", undefined, (v) => {
      app.S.made = (v as { made?: typeof app.S.made } | null)?.made ?? app.S.made;
      app.render();
    }),
  ];

  return {
    update(next) {
      const place = (next as { place?: unknown }).place;
      if (typeof place === "string") return app.goPlace(place);
      if (next.theme) {
        S.theme = next.theme;
        for (const l of app.live.values()) l.surface?.update({ theme: next.theme });
      }
      app.render();
    },
    say(text) {
      void app.ask(text);
      return true;
    },
    hint: () => app.field.placeholder,
    unmount() {
      for (const u of off) u();
      closed = true;
      closeCustomize(app);
      stop();
      globalThis.removeEventListener?.("vyre:listening", heard);
      for (const l of app.live.values()) l.surface?.unmount();
      app.live.clear();
      app.notch.destroy();
      app.dropFileLine();
      detach();
      app.root.remove();
    },
  };
}
