// The lines a chat's window adds to Chat options, and what pressing one does.
import type { App } from "./app.ts";
import { openPath } from "./path-open.ts";
import { allPanes, fill, shelvePane, type Pane, type Stage } from "./stage.ts";
import { fillWords } from "./windows.ts";

export const windowLines = (st: Stage, p: Pane): { fill: string; forum: boolean } => ({ fill: fillWords(st), forum: !!p.project });

/** `what`: fill, shelve, forum, or chats:<agent id>. The window is found again by its key, as it may have moved since it was drawn. */
export function windowLine(app: App, key: string, what: string): void {
  const st = app.S.stage;
  const p = allPanes(st).find((x) => x.key === key);
  const i = st.panes.findIndex((x) => x.key === key);
  if (!p || i < 0) return;
  if (what === "forum") {
    if (p.project) void app.go({ kind: "forum", id: p.project });
    return;
  }
  if (what.startsWith("chats:")) {
    // the chats open where the options were, under the three dots
    const dots = app.live.get(key)?.article.querySelector<HTMLElement>('[data-act="cmopen"]');
    if (dots) void openPath(app, dots, "with:" + what.slice(6));
    return;
  }
  if (what === "fill") fill(st, i);
  else if (what === "shelve") shelvePane(st, i);
  else return;
  app.renderStage();
}
