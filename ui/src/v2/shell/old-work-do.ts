// What the presses on old work do: open its page, make it a project, go on with one of its chats.
import type { App } from "./app.ts";
import { known, remember, unlisted } from "./find-project.ts";
import { startProject } from "./first-project.ts";
import type { MadeProject } from "./first-project.ts";
import { idOfWork, openWork } from "./old-work.ts";
import type { OldWork } from "./old-work.ts";
import { goOn } from "../go-on.ts";

const said = (e: unknown, otherwise: string): string => (e as { sentence?: string }).sentence ?? otherwise;

/** A moved chat goes on as a chat of this product, with the person's Assistant. */
export function continueOld(app: App, conversationId: string): Promise<string> {
  return goOn(conversationId, { space: app.get("session.space"), agent: app.get("shell.assistant"), act: (i) => app.ctx.data.act("shell.old_work.continue", i) });
}

/** Close the page of a piece and put the focus back on its card. False: no page was open. */
export function closeOldWork(app: App): boolean {
  const old = app.S.old;
  const was = old.open;
  if (was === null) return false;
  old.open = null;
  old.error = "";
  app.renderWall();
  const cards = app.flIn.querySelectorAll<HTMLElement>('[data-act="old-open"]');
  Array.from(cards).find((c) => c.dataset["id"] === was)?.focus();
  return true;
}

export function oldWorkPresses(app: App): Record<string, (b: HTMLElement) => void> {
  const { S } = app;
  /* first the project, then the card goes. A failure in between leaves the card; the next press goes on with the project that was made.
     The words are saved apart from the making: the same key must always carry the same input, and the person may change the words before trying again */
  const make = async (w: OldWork): Promise<MadeProject> => {
    const id = idOfWork(w);
    const project = (S.old.made[id] ??= await startProject(app.ctx.data, w.name, `old-work:${id}`));
    const goal = (S.old.done[id] ?? w.done ?? "").trim();
    if (goal && project.recordId) await app.ctx.data.act("shell.project.goal", { recordId: project.recordId, goal });
    await app.ctx.data.act("shell.old_work.settle", { conversationIds: w.chats.map((c) => c.conversationId) });
    return project;
  };
  /** One thing at a time: a second press while the first is on its way does nothing. */
  const once = async (job: () => Promise<void>, otherwise: string): Promise<void> => {
    if (S.old.busy) return;
    S.old.busy = true;
    S.old.error = "";
    app.renderWall();
    try {
      await job();
    } catch (e) {
      S.old.error = said(e, otherwise);
    } finally {
      S.old.busy = false;
      app.renderWall();
    }
  };
  return {
    "old-open": (b) => {
      S.old.open = b.dataset["id"] ?? null;
      S.old.error = "";
      app.renderWall();
      app.floor.scrollTop = 0;
      app.flIn.querySelector<HTMLElement>(".x7-oldback")?.focus();
    },
    "old-back": () => void closeOldWork(app),
    "old-make": () => {
      const w = openWork(S.old);
      if (!w) return;
      void once(async () => {
        const { projectId: id } = await make(w);
        S.old.open = null;
        await app.load();
        if (!id) return;
        if (unlisted({ kind: "project", id }, known(app))) remember(app, id, w.name);
        app.go({ kind: "project", id });
      }, "Couldn't make the project. Try again.");
    },
    "old-all": () =>
      void once(async () => {
        /* one that fails does not hold up the others; those that were made show as projects, and the first reason is said */
        const wrong: unknown[] = [];
        for (const w of S.old.work) await make(w).catch((e: unknown) => wrong.push(e));
        await app.load();
        if (wrong.length) throw wrong[0];
      }, "Couldn't make every project. Try again."),
    "old-continue": (b) => {
      const conversationId = b.dataset["id"] ?? "";
      const title = openWork(S.old)?.name ?? "";
      void once(async () => {
        app.go({ kind: "chat", id: await continueOld(app, conversationId), title });
      }, "Couldn't open the chat. Try again.");
    },
  };
}
