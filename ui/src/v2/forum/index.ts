// The Forum: the list, and a page for each post. One surface, so that going back from a post lands on the exact spot it was opened from.
// ctx.id is empty (everything you may read), a project's id (that project's Forum) or a post's id (its page).
import type { Feed, Named, PostPage, Actions, Picked } from "./queries.ts";
import { add, chipOfPicked, createFiles, refusal } from "./files.ts";
import { fileChipsHtml } from "../file-chips.ts";
import { knownFor, preview, readChats, readNames } from "./known.ts";
import { createRail, RAIL } from "./rail.ts";
import { isFresh, SHEET } from "./topics.ts";
import { patch } from "../morph.ts";
import { beat, measure, rise, settle } from "./motion.ts";
import { authorOf, composer, idsOnPage, render, sameRows, type View } from "./render.ts";
import { createSender, keyOf, type Held, type To } from "./send.ts";
import { like, pick } from "./choices.ts";
import { inputs } from "./input.ts";
import { hint, missedOut, openers } from "./says.ts";
import { createNow } from "./now.ts";
import { callList } from "./call.ts";
import { keptWords } from "../kept-words.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { waySayer } from "../shell/path-say.ts";

export type { Surface, SurfaceCtx };
// the shell's box asks this surface who could open what it is about to send
type TakesFiles = Surface & { files(): string | null };
const PAGE = 30;
const isPost = (id: string | undefined): id is string => !!id && id.startsWith("pst_");
export function mount(el: HTMLElement, first: SurfaceCtx): TakesFiles {
  /** ownBox: the shell has no box where this stands (beside a chat), so this one is shown. */
  let ctx: SurfaceCtx & { ownBox?: boolean } = first;
  let alive = true;
  let limit = PAGE;
  let unwatch: () => void = () => {};
  /** where Back goes, and how far down the person was there */
  const trail: { at: string; top: number }[] = [];
  const v: View = {
    who: { me: "", names: new Map(), pages: new Set(), projects: new Map(), now: ctx.now(), scope: ctx.id && !isPost(ctx.id) ? ctx.id : "" },
    at: isPost(ctx.id) ? ctx.id : "",
    posts: null,
    more: false,
    page: null,
    failed: "",
    open: new Set(),
    stamp: "",
    allReplies: false,
    sending: [],
    liking: new Map(),
    side: { list: new Map(), fresh: null },
  };
  /** what the shell opened: "" for the whole Forum, where the topics stand beside the list; a project's id for its own */
  let home = v.who.scope;
  // what was here last time is drawn at once; what is read now takes its place quietly
  const known = knownFor(ctx.data);
  v.who.me = known.me;
  v.who.names = new Map(known.names);
  v.who.projects = new Map(known.projects);
  v.who.threads = known.threads;
  const recall = (): void => {
    if (v.at) v.page = known.pages.get(v.at) ?? null;
    else {
      const f = known.feeds.get(v.who.scope);
      v.posts = f?.posts ?? null;
      v.more = !!f?.next;
    }
  };
  if (known.me) recall();
  /** the post that opened or closed the page now being drawn */
  let turn = "";
  let centre = false; // a reply's page has just arrived, with what it answers above it

  el.classList.add("v2-forum");
  el.innerHTML = `<div class="f-wrap">${RAIL}<div class="f-fd"><div class="f-now" hidden></div><div class="f-jobs" hidden></div><div class="f-find">${SHEET}<input type="search" aria-label="Search the Forum" placeholder="Search" maxlength="200"></div><div class="f-body"></div><div class="f-comp" hidden>${composer}</div></div></div>`; // standard-ok: constant markup
  const body = el.querySelector(".f-body") as HTMLElement;
  const box = el.querySelector(".f-comp") as HTMLElement;
  const field = box.querySelector("textarea") as HTMLTextAreaElement;
  const send = box.querySelector(".f-send") as HTMLButtonElement;
  const clip = box.querySelector(".f-add") as HTMLButtonElement;
  const chips = box.querySelector(".f-chips") as HTMLElement;
  const readers = box.querySelector(".f-who") as HTMLElement;
  const files = createFiles(el, () => ctx);
  const now = createNow(el.querySelector(".f-now") as HTMLElement, el.querySelector(".f-jobs") as HTMLElement, () => ctx, (ids) => {
    v.who.pages = ids;
    draw();
  });
  let picked: Picked[] = [];
  const offAt = callList(el, field, { get: (q) => ctx.data.get(q) }, () => (v.at ? v.page?.post.place === "project" : rail.place(v.who.scope).place === "project"));
  // what is typed is published where it was typed, so each page keeps its own words and files; only the front one's are in the box
  const drafts = new Map<string, { text: string; files: Picked[] }>();
  const here = (): To => ({ at: v.at, scope: v.who.scope });
  // the words, not the files, also outlive a reload: kept until the send that carries them is saved
  const unsent = keptWords("forum");
  const keep = (): void => void unsent.set(keyOf(here()), field.value);
  field.addEventListener("input", keep);
  const inFront = (to: To): boolean => keyOf(to) === keyOf(here());
  const move = (at: string, scope: string): void => {
    // another project's list is not this one's
    if (scope !== v.who.scope) v.posts = known.feeds.get(scope)?.posts ?? null;
    const was = keyOf(here());
    v.at = at;
    v.who.scope = scope;
    if (keyOf(here()) === was) return;
    drafts.set(was, { text: field.value, files: picked });
    const kept = drafts.get(keyOf(here()));
    drafts.delete(keyOf(here()));
    field.value = kept?.text ?? unsent.get(keyOf(here())) ?? "";
    picked = kept?.files ?? [];
  };
  const find = el.querySelector(".f-find") as HTMLElement, search = find.querySelector("input") as HTMLInputElement;
  let cancelSearch: () => void = () => {};

  const sayWay = waySayer((a) => ctx.onAction(a));

  const draw = (to?: number) => {
    if (!alive) return;
    sayWay(v.at ? [{ id: v.at, name: v.page?.post.parentId ? "Reply" : "Post" }] : []);
    el.classList.toggle("dark", ctx.theme === "dark");
    v.who.now = ctx.now();
    const top = to ?? el.scrollTop;
    // the page is drawn afresh, so the button the keyboard is on is found again
    const on = el.ownerDocument.activeElement;
    const held = on && body.contains(on) ? ["data-a", "data-k", "data-open"].map((n) => (on.hasAttribute(n) ? `[${n}="${CSS.escape(on.getAttribute(n)!)}"]` : "")).join("") : "";
    // measured where the person saw it, before anything is scrolled or changed
    const before = measure(el, body);
    now.draw(!v.at, v.who.scope ? new Set((v.posts ?? []).flatMap((p) => [p.by.id, ...p.latest.map((x) => x.by.id)])) : null);
    rail.draw(!home, !!(v.who.scope ? known.feeds.get("")?.posts : v.posts)?.length);
    patch(body, render(v));
    files.fill();
    if (held) body.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
    el.scrollTop = top;
    if (centre) (body.querySelector(".f-rw.big") as HTMLElement | null)?.scrollIntoView({ block: "center" });
    centre = false;
    // the first drawing of a page only appears; after that every row is carried from where it was
    if (before.spots.size) settle(el, body, before, { same: sameRows(v), ...(turn ? { turn } : {}) });
    turn = "";
    // the one composer of the shell speaks to this surface; where the shell has none (beside a chat) this one shows.
    // What could not be sent from there waits in this box, so it stays while it holds anything.
    box.hidden = !(ctx.ownBox || picked.length || field.value.trim());
    find.hidden = !!v.at;
    v.searched = search.value.trim();
    const label = v.at ? "Reply" : "Post";
    field.setAttribute("aria-label", label);
    field.placeholder = hint(v);
    send.setAttribute("aria-label", label);
    clip.hidden = !ctx.pickFile;
    drawPicked();
  };

  /** What waits to be posted, and who will be able to open it: said before it is sent. */
  const drawPicked = () => {
    chips.innerHTML = picked.length ? fileChipsHtml(picked.map(chipOfPicked), "data-a", "drop") : ""; // standard-ok: fileChipsHtml puts every value through esc()
    readers.hidden = !picked.length;
    readers.textContent = openers(v);
  };

  const attach = async () => {
    const to = here();
    const chosen = await ctx.pickFile?.({ multiple: true }).catch(() => null);
    if (!chosen) return;
    const next = await add(picked, chosen);
    if (!alive || !inFront(to)) return;
    if ("why" in next) return void ctx.onAction({ type: "failed", what: "attach", sentence: next.why });
    picked = next.picked;
    drawPicked();
    field.focus({ preventScroll: true });
  };

  const fail = (what: string, e: unknown, retry?: () => void) => {
    const sentence = (e as { sentence?: string } | null)?.sentence ?? "Something went wrong.";
    ctx.onAction({ type: "failed", what, sentence, ...(retry ? { retry } : {}) });
    return sentence;
  };

  /** Read what this page shows and keep reading it as things change. */
  const show = async (): Promise<void> => {
    unwatch();
    unwatch = () => {};
    const at = v.at;
    const q = at ? "forum.get" : "forum.feed";
    const words = search.value.trim();
    // a new topic has nothing to read until its first post
    if (!at && isFresh(v.who.scope)) { v.posts = []; v.more = false; v.failed = ""; return draw(); }
    const { projectId, topicId } = rail.place(v.who.scope);
    const input = at ? { postId: at } : { limit, ...(projectId ? { projectId } : {}), ...(topicId ? { topicId } : {}), ...(words ? { q: words } : {}) };
    const take = (answer: unknown) => {
      if (!alive || v.at !== at || (!at && words !== search.value.trim())) return;
      v.failed = answer ? "" : "The Forum did not answer.";
      if (!answer) {
        if (at && v.answers !== undefined) v.page = v.answers = undefined as never;
        return;
      }
      if (at) {
        const page = answer as PostPage;
        centre = !v.page?.above.length && page.above.length > 0;
        v.page = page;
        v.answers = undefined;
        known.pages.set(at, v.page);
      } else {
        const f = answer as Feed;
        v.posts = f.posts ?? [];
        v.more = !!f.next;
        if (!words) known.feeds.set(v.who.scope, f);
      }
    };
    try {
      take(await ctx.data.get(q, input));
    } catch (e) {
      if (!alive || v.at !== at) return;
      v.failed = (e as { sentence?: string }).sentence ?? "Something went wrong.";
      // a post shown ahead of its page is taken back, so the failure can be read
      if (at && v.answers !== undefined) v.page = v.answers = undefined as never;
    }
    if (!alive || v.at !== at) return;
    draw();
    const chats = () => void readChats(ctx.data, known, at ? (v.page ? [v.page.post] : []) : (v.posts ?? [])).then((learned) => learned && alive && draw());
    chats();
    unwatch = ctx.data.watch(q, input, (a) => { take(a); draw(); chats(); });
  };

  /** Show another page at once from what is already known, with the pressed post travelling to its new place. */
  const open = (id: string, scope = v.who.scope): void => {
    const next = id ? (known.pages.get(id) ? { page: known.pages.get(id)!, answers: undefined } : preview(id, v.posts, v.page)) : null;
    turn = `p:${id || v.at}`;
    move(id, scope);
    v.page = next?.page ?? null;
    v.answers = next?.answers;
    v.stamp = "";
    v.failed = "";
    v.allReplies = false;
  };

  const go = async (id: string) => {
    if (id === v.at) return;
    trail.push({ at: v.at, top: el.scrollTop });
    open(id);
    draw(0);
    ctx.onAction({ type: "at", surface: "forum", id });
    await show();
  };

  const back = async (tell = true, scope = v.who.scope) => {
    const to = trail.pop() ?? { at: "", top: 0 };
    open(to.at, scope);
    // the list is as it was left, so it opens where it was left, and the box says where Enter will go before anything is read
    draw(to.top);
    if (tell) ctx.onAction({ type: "at", surface: "forum", id: to.at });
    await show();
    el.scrollTop = to.top;
  };

  /** What the box of a page holds, in front or kept for later. */
  const boxAt = (to: To): Held => (inFront(to) ? { text: field.value, files: picked } : (drafts.get(keyOf(to)) ?? { text: "", files: [] }));
  const setBox = (to: To, text: string, files: Picked[]): void => {
    // an emptied box is a send on its way, so what is kept stays until it ends
    if (text) unsent.set(keyOf(to), text);
    if (!inFront(to)) return void drafts.set(keyOf(to), { text, files });
    field.value = text;
    picked = files;
    if (text || files.length) box.hidden = false;
    drawPicked();
  };
  const { write } = createSender(
    {
      ctx: () => ctx,
      boxAt,
      setBox,
      fail: (what, e, retry) => void fail(what, e, retry),
      told: (ids) => (ids.length ? void fail("tag", { sentence: missedOut(v, ids) }) : ctx.onAction({ type: "sent", what: "tag" })),
      show: () => show(),
      place: (scope) => rail.place(scope),
      saved: (scope, post) => rail.saved(scope, post),
      started: (g) => {
        g.before = idsOnPage(v);
        v.sending!.push(g);
        if (g.at !== v.at || (!g.at && g.scope !== v.who.scope)) return;
        if (!g.at) el.scrollTop = 0;
        draw();
        const row = body.querySelector<HTMLElement>(`[data-key="p:~${g.key}"]`);
        if (g.at) row?.scrollIntoView({ block: "nearest" });
        rise(row, g.at && box.hidden ? el : box.hidden ? body : box);
      },
      ended: (g) => {
        // a send that failed puts its words back right after this
        const place = keyOf({ at: g.at, scope: g.scope });
        if (unsent.get(place) === g.text) unsent.delete(place);
        v.sending = v.sending!.filter((x) => x !== g);
        draw();
      },
    },
    here,
  );

  const sendBox = () => { // the box\x27s own words and files
    const text = field.value.trim();
    if (text || picked.length) void write(text, picked, here(), "box");
  };

  const rail = createRail(el.querySelector(".f-wrap") as HTMLElement, {
    ctx: () => ctx,
    view: v,
    go(key) {
      const left = v.at;
      trail.length = 0;
      limit = PAGE;
      move("", key);
      v.page = null;
      v.stamp = v.failed = search.value = "";
      if (left) ctx.onAction({ type: "at", surface: "forum", id: "" });
      draw(0);
      void show();
    },
    draw: () => draw(), fail: (what, e) => void fail(what, e),
  });

  const press = async (a: string, k: string, on: boolean): Promise<void> => {
    if (rail.press(a, k)) return;
    switch (a) {
      case "back": return back();
      case "retry": return show();
      case "older": limit += PAGE; return show();
      case "all": v.allReplies = true; break;
      case "long": v.open.add(k); break;
      case "stamp": v.stamp = v.stamp === k ? "" : k; break;
      case "link": return go(k);
      case "chat": return void ctx.onOpen({ kind: "chat", id: k, title: v.who.threads?.get(k) ?? "" });
      case "face": return void ctx.onOpen({ kind: "agent", id: authorOf(v, k), title: v.who.names.get(authorOf(v, k))?.name ?? "" });
      case "like": return like(v.liking!, { send: (i) => ctx.data.act("forum.react", i), draw: () => draw(), beat: (id, is) => beat(body.querySelector(`[data-a="like"][data-k="${CSS.escape(id)}"] svg`), is), show, failed: (e) => void fail("like", e) }, k, on);
      case "pick": return pick(v, { send: (i) => ctx.data.act("forum.choose", i), draw: () => draw(), show, failed: (e) => void fail("pick", e) }, k, on);
      case "reply":
        await go(k);
        if (!box.hidden) field.focus({ preventScroll: true });
        return;
      case "show": return ctx.data.act("forum.show", { postId: k }).then(show, (e) => void fail("show", e, () => void press(a, k, on)));
      case "send": case "attach": return a === "send" ? sendBox() : attach();
      case "drop": picked = picked.filter((_, i) => i !== Number(k)); return drawPicked();
    }
    draw();
  };

  const typed = () => {
    cancelSearch();
    cancelSearch = ctx.later(250, () => { limit = PAGE; void show(); });
  };
  const { click, key } = inputs(el, field, search, {
    v,
    press: (a, k, on) => void press(a, k, on),
    save: (post, file) => void files.save(post, file).catch((x) => fail("download", x)),
    go: (id) => void go(id),
    back: () => void back(),
    send: sendBox,
    typed: () => typed(),
    draw: () => draw(),
  });
  search.addEventListener("input", typed);
  el.addEventListener("click", click);
  el.addEventListener("keydown", key);

  const names = (): Promise<void> => readNames(ctx.data, known, v.who);
  field.value = unsent.get(keyOf(here())) ?? "";
  draw();
  const offNames = ctx.data.watch("session.principals", {}, () => { void names().then(() => draw()); });
  void names().then(() => { void rail.start(); return show(); });

  return {
    way(id) {
      if (id || !v.at) return;
      // back to the list in one press, on the spot it was left, however many posts were opened on the way
      const list = trail.find((t) => !t.at);
      trail.length = 0;
      if (list) trail.push(list);
      void back();
    },
    update(next) {
      ctx = { ...ctx, ...next };
      // compared with what is in front, not with the last id the shell named: a post opened in here never changed that
      if ("id" in next && (isPost(next.id) ? next.id !== v.at : v.at !== "" || (next.id ?? "") !== home)) {
        const at = isPost(next.id) ? next.id : "";
        // the shell naming the same place again keeps the topic that is open in it
        const scope = isPost(next.id) || (next.id ?? "") === home ? v.who.scope : (next.id ?? "");
        if (!isPost(next.id)) home = next.id ?? "";
        if (at !== v.at) {
          if (trail.at(-1)?.at === at) void back(false, scope);
          else { trail.push({ at: v.at, top: el.scrollTop }); open(at, scope); draw(0); void show(); }
          return;
        }
        move(at, scope);
      }
      draw();
    },
    files: () => (v.at && !v.page ? null : openers(v)),
    readsFiles: () => true,
    say(text, sent?: File[]) {
      const t = String(text ?? "").trim();
      if (!sent?.length) {
        if (t) void write(t, [], here(), "shell");
        return !!t;
      }
      const why = refusal([], sent);
      if (why) {
        fail("attach", { sentence: why });
        return false;
      }
      // true means these are kept here now: they are sent, or they wait in this surface's own box.
      // Only what came with these words goes with them: files already waiting here belong to other words.
      const to = here();
      void add([], sent).then((next) => {
        if (!alive || "why" in next) return;
        return write(t, next.picked, to, "shell");
      });
      return true;
    },
    hint: () => hint(v),
    unmount() {
      alive = false;
      unwatch();
      cancelSearch();
      offNames();
      offAt();
      now.stop();
      rail.stop();
      search.removeEventListener("input", typed);
      el.removeEventListener("click", click);
      el.removeEventListener("keydown", key);
      el.innerHTML = "";
    },
  };
}
