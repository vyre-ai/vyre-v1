// Archive on a chat's own row, Bring back under "Archived", and the one Undo between them. The calls and the words are the chat menu's own.
import type { App } from "./app.ts";
import { notice } from "./ask.ts";
import type { ChatRow } from "./chat-list.ts";
import { doneFor, factsOf } from "../chatmenu/chatmenu.ts";
import { esc, ic } from "./util.ts";

/** The button on a chat's row: shown on hover and keyboard focus. */
export const archiveButton = (id: string, cls: string): string =>
  `<button class="ib ${cls}" data-act="chat-archive" data-id="${esc(id)}" aria-label="Archive" title="Archive">${ic("archive")}</button>`;

export interface ChatArchive {
  /** Opens and closes the "Archived" part of "Chats". */
  fold(): void;
  table: Record<string, (b: HTMLElement) => void>;
}

export function chatArchive(app: App, again: () => Promise<void>): ChatArchive {
  const { S, sg } = app;
  const list = (): HTMLElement | null => sg.querySelector<HTMLElement>(".pal-l");
  const field = (): void => sg.querySelector<HTMLInputElement>(".x7-palq")?.focus();
  /* a button pressed from the keyboard shows its ring; the keyboard then stays among the rows, a mouse goes back to the words */
  const byKeys = (b: HTMLElement): boolean => b.matches(":focus-visible");
  const find = (act: string, id: string): HTMLElement | undefined => Array.from(sg.querySelectorAll<HTMLElement>(`[data-act="${act}"]`)).find((n) => n.dataset["id"] === id);

  /** Marks the chat everywhere the shell holds it and draws again, the list staying where it is scrolled. */
  const mark = async (id: string, archived: boolean): Promise<void> => {
    const set = (rows: readonly ChatRow[]): ChatRow[] => rows.map((r) => {
      if (r.id !== id) return r;
      const { archived: _was, ...rest } = r;
      return archived ? { ...rest, archived: true } : rest;
    });
    S.recent = { ...S.recent, chats: set(S.recent.chats) };
    app.renderRecent();
    if (!S.pal) return;
    S.pal.chats = set(S.pal.chats);
    if (!S.pal.chats.some((r) => r.archived)) S.pal.archivedOpen = false;
    const top = list()?.scrollTop ?? 0;
    await again();
    const l = list();
    if (l) l.scrollTop = top;
  };
  /** The row is moved at once; a refusal puts it back and says why. */
  const move = async (id: string, archived: boolean): Promise<boolean> => {
    const done = mark(id, archived);
    const why = await app.tell(archived ? "chatmenu.archive" : "chatmenu.unarchive", { threadId: id });
    await done;
    if (why === null) return true;
    await mark(id, !archived);
    notice(app, why);
    return false;
  };

  /** The keyboard goes to the same button on the row that took this one's place. */
  const nextTo = (b: HTMLElement, act: string): string | undefined => {
    const all = Array.from(sg.querySelectorAll<HTMLElement>(`[data-act="${act}"]`));
    const at = all.indexOf(b);
    return (all[at + 1] ?? all[at - 1])?.dataset["id"];
  };
  const press = (b: HTMLElement, act: "chat-archive" | "chat-back"): void => {
    const id = b.dataset["id"];
    if (!id) return;
    const keys = byKeys(b), next = nextTo(b, act);
    /* the lit row stays lit; when it is the one leaving, its neighbour is lit */
    if (S.pal) {
      const lit = S.pal.hits[S.pal.sel];
      if (lit?.id === id) S.pal.sel = S.pal.sel + (S.pal.hits[S.pal.sel + 1] ? 1 : -1);
    }
    const inPal = !!S.pal;
    void move(id, act === "chat-archive").then((ok) => {
      if (ok && act === "chat-archive") {
        const said = doneFor("archive", factsOf({ threadId: id }, { me: "", names: {} }));
        notice(app, said.words, { act: "chat-unarchive", k: id, label: "Undo" });
      }
    });
    const to = keys && next ? find(act, next) : undefined;
    if (to) to.focus();
    else if (inPal) field();
    else app.field.focus();
  };

  return {
    fold() {
      if (!S.pal) return;
      const keys = document.activeElement?.matches(".pal-put:focus-visible") === true;
      S.pal.archivedOpen = !S.pal.archivedOpen;
      const top = list()?.scrollTop ?? 0;
      void again().then(() => {
        const l = list(), line = l?.querySelector<HTMLElement>(".pal-put");
        if (!l || !line) return;
        /* opened: the line goes up so what it holds is seen; closed: the list stays where it was */
        l.scrollTop = S.pal?.archivedOpen ? l.scrollTop + line.getBoundingClientRect().top - l.getBoundingClientRect().top - 6 : top;
        if (keys) line.focus({ preventScroll: true });
        else field();
      });
    },
    table: {
      "chat-archive": (b) => press(b, "chat-archive"),
      "chat-back": (b) => press(b, "chat-back"),
      "chat-unarchive": (b) => {
        const id = b.dataset["k"];
        sg.querySelector(".x7-askn")?.remove();
        if (!id) return;
        if (S.pal) field();
        void move(id, false);
      },
    },
  };
}
