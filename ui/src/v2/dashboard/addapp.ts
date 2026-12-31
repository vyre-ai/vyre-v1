// Add an app from its API docs: what it holds and what each action would do, shown before anything is connected.
// Reading the description stores nothing. Saying yes only asks the person's own agent.
import { esc } from "../esc.ts";
import { title } from "./model.ts";

export interface Action {
  method: string;
  path: string;
}
export interface Drafted {
  actions?: Action[];
  refused?: unknown[];
}
export interface AddApp {
  /** What the person typed: a link or an app's name. */
  typed: string;
  busy: boolean;
  problem: string;
  found: { name: string; link: string; actions: Action[]; left: number } | null;
}
export const noApp = (): AddApp => ({ typed: "", busy: false, problem: "", found: null });

export type Effect = "Reads" | "Changes" | "Deletes";
export const effectOf = (method: string): Effect => (/^(get|head)$/i.test(method) ? "Reads" : /^delete$/i.test(method) ? "Deletes" : "Changes");

/** The things an app holds: its actions by the first word of their address that is not a version. */
export function holds(actions: readonly Action[]): { thing: string; actions: Action[] }[] {
  const by = new Map<string, { thing: string; actions: Action[] }>();
  for (const a of actions) {
    const word = a.path.split("/").find((p) => p && !p.startsWith("{") && !/^(api|rest|v\d+(\.\d+)*)$/i.test(p)) ?? "other";
    const thing = title(word.replace(/\.\w+$/, "").replace(/[_-]+/g, " "));
    // "account" and "accounts" are one thing
    const key = thing.toLowerCase().replace(/s$/, "");
    const have = by.get(key);
    by.set(key, { thing: have && have.thing.length > thing.length ? have.thing : thing, actions: [...(have?.actions ?? []), a] });
  }
  return [...by.values()].sort((a, b) => b.actions.length - a.actions.length || a.thing.localeCompare(b.thing));
}

/** A link the person typed, or the app's name. Nothing else of what they typed is passed on. */
export function wanted(typed: string): { docsUrl: string } | { app: string } | null {
  const t = typed.trim();
  if (/^https:\/\/[^\s"'<>]+$/i.test(t)) return { docsUrl: t };
  return /^[\p{L}\p{N} ._-]{2,60}$/u.test(t) ? { app: t } : null;
}
export const appNameFrom = (typed: string): string => {
  const a = wanted(typed);
  if (a && "app" in a) return title(a.app);
  return a ? new URL(a.docsUrl).hostname.replace(/^(www|api|docs|developers?)\./, "") : "This app";
};

const count = (list: readonly Action[]): string =>
  (["Reads", "Changes", "Deletes"] as const)
    .map((e) => [e, list.filter((a) => effectOf(a.method) === e).length] as const)
    .filter(([, n]) => n)
    .map(([e, n]) => `<span class="db-fx" data-fx="${e}">${n} ${e.toLowerCase().slice(0, -1)}</span>`)
    .join(" ");

export function addAppView(a: AddApp | null, canAsk: boolean): string {
  if (!a) return `<div class="db-add-open"><button class="db-w2" data-a="add-app" data-v="">Add an app from its API docs</button></div>`;
  if (a.found) {
    const f = a.found;
    const things = holds(f.actions);
    // by name we read only the first actions that look things up, so say that this is not all of it
    const byName = "app" in (wanted(a.typed) ?? {});
    const rows = things
      .map((t) => `<details><summary><span class="db-t">${esc(t.thing)}</span><span class="db-fxs">${count(t.actions)}</span></summary>${t.actions.map((x) => `<div class="db-act1"><code>${esc(x.method.toUpperCase())} ${esc(x.path)}</code><span class="db-fx" data-fx="${effectOf(x.method)}">${effectOf(x.method)}</span></div>`).join("")}</details>`)
      .join("");
    return `<div class="db-about db-found" role="region" aria-label="What it holds"><h2>${byName ? "A first look at " : ""}${esc(f.name)}${byName ? "" : ` holds ${things.length} ${things.length === 1 ? "thing" : "things"}`}</h2>${byName ? `<p class="db-mu">This is only some of what it can look up. Paste the link to its OpenAPI file to see all of it.</p>` : ""}<p class="db-mu">${f.actions.length} ${f.actions.length === 1 ? "action" : "actions"}: ${count(f.actions)}. Nothing is connected yet.${f.left ? ` ${f.left} more could not be used safely and are left out.` : ""}</p>${rows}<div class="db-acts">${canAsk ? `<button class="db-b1" data-a="use-app" data-v="">Yes, use this app</button>` : ""}<button class="db-w2" data-a="add-no" data-v="">Cancel</button></div></div>`;
  }
  return `<form class="db-about db-add"><h2>Add an app from its API docs</h2><p class="db-mu">Paste the link to its OpenAPI file, or type the app's name. You see what it holds before anything is connected.</p><div class="db-add-row"><input name="docs" type="text" aria-label="Link or app name" placeholder="https://… or Stripe" value="${esc(a.typed)}" autocomplete="off"><button class="db-b1"${a.busy ? " disabled" : ""}>${a.busy ? "Looking…" : "Look"}</button></div><label class="db-file">Or choose the file (JSON)<input type="file" name="file" accept=".json,application/json"${a.busy ? " disabled" : ""}></label>${a.problem ? `<p role="alert">${esc(a.problem)}</p>` : ""}<div class="db-acts">${a.problem && canAsk ? `<button type="button" class="db-w2" data-a="read-docs" data-v="">Ask your agent to read the docs</button>` : ""}<button type="button" class="db-w2" data-a="add-no" data-v="">Cancel</button></div></form>`;
}
