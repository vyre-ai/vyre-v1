// The one box at the bottom: which window it speaks to, what it says it will do with the words, and whether a window has to show a box of its own.
import type { App, Live } from "./app.ts";
import { roomPane } from "./stage.ts";
import type { Pane } from "./stage.ts";
import { keptWords } from "../kept-words.ts";
import { homeQuestionHtml } from "../home-question.ts";

/** The window the box speaks to: the one in front, unless it is a conversation (it has its own box) or Home is over it. */
export function speaksTo(app: App): Pane | undefined {
  const st = app.S.stage;
  const f = st.focus != null ? st.panes[st.focus] : undefined;
  return f && !f.conv && !st.wallOver ? f : undefined;
}

/** The place the box speaks to now: a window and what it shows inside, or "" for asking anyone. */
export function placeNow(app: App): string {
  const f = speaksTo(app);
  return f ? `${f.key} ${f.at ?? ""}` : "";
}

/** Says, later, whether the window in front is still the one that is in front now: what is found late does not open over something else. */
export function staying(app: App): () => boolean {
  const front = (): string => {
    const { panes, focus, wallOver } = app.S.stage;
    const p = wallOver || focus == null ? undefined : panes[focus];
    return p ? `${p.key} ${p.at ?? ""}` : "";
  };
  const was = front();
  return () => front() === was;
}

const drafts = new WeakMap<App, { at: string; words: Map<string, string> }>();

/** Words stay with the place they were typed for, where other people may read them, and are there again on return. */
export function keepWords(app: App): void {
  const at = placeNow(app);
  const d = drafts.get(app);
  if (!d) return void drafts.set(app, { at, words: keptWords("home") });
  if (d.at === at) return;
  d.words.set(d.at, app.field.value);
  app.field.value = d.words.get(at) ?? "";
  d.at = at;
}

/** Writes down what is in the box now, for the place it speaks to. */
export function keep(app: App): void {
  keepWords(app);
  drafts.get(app)?.words.set(placeNow(app), app.field.value);
}

/** Words typed before a reload are in the box again. */
export function bringBack(app: App): void {
  keepWords(app);
  if (!app.field.value) app.field.value = drafts.get(app)?.words.get(placeNow(app)) ?? "";
}

/** Words that were not sent go back to the place they were typed for, also when the person has moved on. */
export function giveBack(app: App, at: string, text: string): void {
  // what was typed since is kept after the words that did not go
  const both = (typed: string): string => (typed.trim() && typed.trim() !== text ? `${text} ${typed}` : text);
  if (placeNow(app) === at) app.field.value = both(app.field.value);
  else {
    const d = drafts.get(app);
    d?.words.set(at, both(d.words.get(at) ?? ""));
  }
}

/** Where typed words stay for others to read: the Forum, and a row's own page. There the box says what it will do with them. */
const writes = (p: Pane): boolean => p.surface === "forum" || (p.surface === "data" && (p.id ?? "").includes("~"));

/** Windows whose own words the box shows: the above, Files and Dashboard, which act on what is typed, Team, where an agent\x27s page takes what is typed, and the Vault, which takes a pasted key. */
const named = (p: Pane): boolean => writes(p) || p.surface === "team" || p.surface === "vault" || p.surface === "files" || p.surface === "dashboard";

/** The box shows such a window's own words for it. */
export function boxWords(app: App): void {
  const f = speaksTo(app);
  const own = f && named(f) ? app.live.get(f.key)?.surface?.hint?.() : "";
  const words = own || (f ? `Ask or change ${f.title}` : "Ask anyone, or start anything");
  if (app.field.placeholder === words) return;
  app.field.placeholder = words;
  app.field.setAttribute("aria-label", words);
}

/** The Assistant\x27s open question stands above the box only while the box speaks to the Assistant. */
export function drawAsked(app: App): void {
  const at = app.dock.querySelector?.(".hq-at");
  const html = homeQuestionHtml(speaksTo(app) ? null : app.asked.shown(), "data-act");
  if (at && at.innerHTML !== html) at.innerHTML = html; // standard-ok: homeQuestionHtml puts every value from data through esc()
}

/** One box per screen: the composer is put away beside a conversation, and while the window it would speak to shows a box of its own. What was typed in it stays. */
export function showBox(app: App): void {
  const f = speaksTo(app);
  const theirs = !!(f && app.live.get(f.key)?.surface?.hasBox?.());
  app.dock.hidden = theirs || (!!roomPane(app.S.stage) && !app.S.stage.wallOver);
  app.sg.classList.toggle("x7-theirbox", theirs);
  drawAsked(app);
  app.attach?.offer();
}

/** The words change when the window draws something else (a post opened, names arrived), so the box follows what the window draws. */
export function followWords(app: App, l: Live): void {
  if (!l.surface || !(named(l.pane) || l.surface.hasBox)) return;
  new MutationObserver(() => {
    showBox(app);
    boxWords(app);
  }).observe(l.mount, { childList: true, subtree: true });
}

/** Beside a conversation the one box is hidden, so a window that takes typed words there is told to show its own. */
export function tellOwnBox(app: App): void {
  const ownBox = !!roomPane(app.S.stage);
  for (const l of app.live.values()) {
    if (!named(l.pane) || (l.ownBox ?? false) === ownBox) continue;
    l.ownBox = ownBox;
    l.surface?.update({ ownBox });
  }
}
