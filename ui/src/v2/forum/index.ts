// The Forum: the list, and a page for each post. One surface, so that going back from a post lands on the exact spot it was opened from.
// ctx.id is empty (everything you may read), a project's id (that project's Forum) or a post's id (its page).
import type { Feed, Named, PostPage, Actions, Picked } from "./queries.ts";
import { add, createFiles, refusal } from "./files.ts";
import { fileChipsHtml } from "../file-chips.ts";
import { createOutbox, newKey, refused, sameFiles, type Lost } from "./outbox.ts";
import { composer, render, type View } from "./render.ts";
import { hint, openers } from "./says.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";

export type { Surface, SurfaceCtx };

/** The shell's box asks this surface who could open what it is about to send. */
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
    who: { me: "", names: new Map(), projects: new Map(), now: ctx.now(), scope: ctx.id && !isPost(ctx.id) ? ctx.id : "" },
    at: isPost(ctx.id) ? ctx.id : "",
    posts: null,
    more: false,
    page: null,
    failed: "",
    open: new Set(),
    stamp: "",
    allReplies: false,
  };

  el.classList.add("v2-forum");
  el.innerHTML = `<div class="f-fd"><div class="f-find"><input type="search" aria-label="Search the Forum" placeholder="Search" maxlength="200"></div><div class="f-body"></div><div class="f-comp" hidden>${composer}</div></div>`; // standard-ok: constant markup
  const body = el.querySelector(".f-body") as HTMLElement;
  const box = el.querySelector(".f-comp") as HTMLElement;
  const field = box.querySelector("textarea") as HTMLTextAreaElement;
  const send = box.querySelector(".f-send") as HTMLButtonElement;
  const clip = box.querySelector(".f-add") as HTMLButtonElement;
  const chips = box.querySelector(".f-chips") as HTMLElement;
  const readers = box.querySelector(".f-who") as HTMLElement;
  const files = createFiles(el, () => ctx);
  let picked: Picked[] = [];
  // what is typed is published where it was typed, so each page keeps its own words and files; only the front one's are in the box
  type To = { at: string; scope: string };
  const drafts = new Map<string, { text: string; files: Picked[] }>();
  const keyOf = (to: To): string => to.at || `in:${to.scope}`;
  const here = (): To => ({ at: v.at, scope: v.who.scope });
  const inFront = (to: To): boolean => keyOf(to) === keyOf(here());
  const move = (at: string, scope: string): void => {
    const was = keyOf(here());
    v.at = at;
    v.who.scope = scope;
    if (keyOf(here()) === was) return;
    drafts.set(was, { text: field.value, files: picked });
    const kept = drafts.get(keyOf(here()));
    drafts.delete(keyOf(here()));
    field.value = kept?.text ?? "";
    picked = kept?.files ?? [];
  };
  const find = el.querySelector(".f-find") as HTMLElement;
  const search = find.querySelector("input") as HTMLInputElement;
  let cancelSearch: () => void = () => {};

  const draw = () => {
    if (!alive) return;
    el.classList.toggle("dark", ctx.theme === "dark");
    v.who.now = ctx.now();
    const top = el.scrollTop;
    // the page is drawn afresh, so the button the keyboard is on is found again
    const on = el.ownerDocument.activeElement;
    const held = on && body.contains(on) ? ["data-a", "data-k", "data-open"].map((n) => (on.hasAttribute(n) ? `[${n}="${CSS.escape(on.getAttribute(n)!)}"]` : "")).join("") : "";
    body.innerHTML = render(v); // standard-ok: render() puts every value through esc()
    files.fill();
    if (held) body.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
    el.scrollTop = top;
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
    chips.innerHTML = picked.length ? fileChipsHtml(picked.map((f) => f.name), "data-a", "drop") : ""; // standard-ok: fileChipsHtml puts every value through esc()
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
    const input = at ? { postId: at } : { limit, ...(v.who.scope ? { projectId: v.who.scope } : {}), ...(words ? { q: words } : {}) };
    const take = (answer: unknown) => {
      if (!alive || v.at !== at || (!at && words !== search.value.trim())) return;
      v.failed = answer ? "" : "The Forum did not answer.";
      if (!answer) return;
      if (at) v.page = answer as PostPage | null;
      else {
        const f = answer as Feed | null;
        v.posts = f?.posts ?? [];
        v.more = !!f?.next;
      }
    };
    try {
      take(await ctx.data.get(q, input));
    } catch (e) {
      if (!alive || v.at !== at) return;
      v.failed = (e as { sentence?: string }).sentence ?? "Something went wrong.";
    }
    if (!alive || v.at !== at) return;
    draw();
    unwatch = ctx.data.watch(q, input, (a) => { take(a); draw(); });
  };

  const go = async (id: string) => {
    if (id === v.at) return;
    trail.push({ at: v.at, top: el.scrollTop });
    move(id, v.who.scope);
    v.page = null;
    v.stamp = "";
    v.failed = "";
    v.allReplies = false;
    el.scrollTop = 0;
    draw();
    ctx.onAction({ type: "at", surface: "forum", id });
    await show();
    if ((v.page as PostPage | null)?.above.length) (body.querySelector(".f-rw.big") as HTMLElement | null)?.scrollIntoView({ block: "center" });
  };

  const back = async (tell = true, scope = v.who.scope) => {
    const to = trail.pop() ?? { at: "", top: 0 };
    move(to.at, scope);
    v.page = null;
    v.stamp = "";
    v.failed = "";
    draw(); // the box says where Enter will go before the page has been read
    if (tell) ctx.onAction({ type: "at", surface: "forum", id: to.at });
    await show();
    el.scrollTop = to.top;
  };

  const { flying, failed, shown, onItsWay, waitingAt } = createOutbox();
  /** What the box of a page holds, in front or kept for later. */
  const boxAt = (to: To): { text: string; files: Picked[] } => (inFront(to) ? { text: field.value, files: picked } : (drafts.get(keyOf(to)) ?? { text: "", files: [] }));
  const setBox = (to: To, text: string, files: Picked[]): void => {
    if (!inFront(to)) return void drafts.set(keyOf(to), { text, files });
    field.value = text;
    picked = files;
    if (text || files.length) box.hidden = false;
    drawPicked();
  };
  /** Put a failed send back in its box, one at a time, and never on top of other words or files. */
  const offer = (to: To): void => {
    const now = boxAt(to);
    if (now.files.length) return;
    const words = now.text.trim();
    const waiting = waitingAt(keyOf(to));
    const next = words ? waiting.find((r) => r.text === words) : waiting[0];
    if (!next) return;
    setBox(to, next.text, [...next.files]);
    shown.set(keyOf(to), next.key);
  };
  const without = (place: string, ...keys: (string | undefined)[]): Lost[] => (failed.get(place) ?? []).filter((r) => !keys.includes(r.key));
  /** The person emptied the box a failed send was waiting in: that send is given up. */
  const giveUp = (to: To, what: string): void => {
    const place = keyOf(to);
    const key = shown.get(place);
    const box = boxAt(to);
    if (!key || box.text.trim() || box.files.length) return;
    shown.delete(place);
    failed.set(place, without(place, key));
    if (!failed.get(place)!.length) ctx.onAction({ type: "sent", what });
  };
  /** Try again: everything that did not get through at this place, in the order written. What the box holds goes as the box shows it now. A refusal does not hold back the next; a lost connection does. */
  const sendFailed = async (to: To): Promise<void> => {
    const place = keyOf(to);
    giveUp(to, to.at ? "reply" : "post");
    for (const r of waitingAt(place)) {
      if (!failed.get(place)?.includes(r)) continue;
      const box = boxAt(to);
      const held = shown.get(place) === r.key;
      const end = await (held ? write(box.text.trim(), box.files, to, "box") : write(r.text, r.files, to));
      if (end === "down") return;
    }
  };

  /** Post, or reply on a post's page. The words are only cleared once they are saved. Files leave with their send, and wait with it if it fails. */
  const write = async (text: string, files: Picked[] = [], to: To = here(), from: "box" | "shell" | "again" = "again"): Promise<"sent" | "refused" | "down"> => {
    const place = keyOf(to);
    const under = to.at;
    const what = under ? "reply" : "post";
    if (onItsWay(place, text, files)) return "sent";
    if (from === "shell") giveUp(to, what);
    // the same words sent again after a failure are the same request: if the first one did arrive, Vyre saves it once.
    // The shell's box forgets the files of a send, so its words alone mean that send, files and all.
    const again = waitingAt(place).find((r) => r.text === text && ((from === "shell" && !files.length) || sameFiles(files, r.files)));
    const sent = again?.files ?? files;
    const key = again?.key ?? newKey();
    const replaces = from === "box" ? waitingAt(place).find((r) => r.key === shown.get(place) && r.key !== key) : undefined;
    if (replaces || shown.get(place) === key) shown.delete(place);
    const mine = { place, text, files: sent, key };
    flying.add(mine);
    const before = boxAt(to);
    setBox(to, before.text, before.files.filter((f) => !sent.includes(f)));
    const withFiles = sent.length ? { files: sent.map(({ name, data }) => ({ name, data })) } : {};
    try {
      if (under) await ctx.data.act("forum.reply", { postId: under, body: text, ...withFiles, idempotencyKey: key } satisfies Actions["forum.reply"]["in"]);
      else
        await ctx.data.act("forum.post", {
          body: text,
          ...withFiles,
          idempotencyKey: key,
          ...(to.scope ? { place: "project" as const, projectId: to.scope } : { place: "everyone" as const }),
        } satisfies Actions["forum.post"]["in"]);
      flying.delete(mine);
      // an old Try again dies once what it would send has gone, or its waiting words have been sent in another form
      const had = failed.get(place)?.length ?? 0;
      const left = without(place, key, replaces?.key);
      failed.set(place, left);
      if (had && left.length === 0) ctx.onAction({ type: "sent", what });
      if (boxAt(to).text.trim() === text) setBox(to, "", boxAt(to).files);
      offer(to);
      await show();
      if (!under && inFront(to)) el.scrollTop = 0;
      return "sent";
    } catch (e) {
      // the words and files wait where they were written for, and Try again sends them there and nowhere else
      flying.delete(mine);
      const lost: Lost = { text, files: sent, key };
      const list = without(place, replaces?.key);
      failed.set(place, list.some((r) => r.key === key) ? list.map((r) => (r.key === key ? lost : r)) : [...list, lost]);
      offer(to);
      fail(what, e, () => void sendFailed(to));
      return refused(e) ? "refused" : "down";
    }
  };

  const sendBox = () => {
    const text = field.value.trim();
    if (text || picked.length) void write(text, picked, here(), "box");
  };

  const press = async (a: string, k: string, on: boolean): Promise<void> => {
    switch (a) {
      case "back": return back();
      case "retry": return show();
      case "older": limit += PAGE; return show();
      case "all": v.allReplies = true; break;
      case "long": v.open.add(k); break;
      case "stamp": v.stamp = v.stamp === k ? "" : k; break;
      case "link": return go(k);
      case "like":
        try {
          await ctx.data.act("forum.react", { postId: k, reaction: "agree", on } satisfies Actions["forum.react"]["in"]);
          return show();
        } catch (e) {
          fail("like", e);
        }
        break;
      case "reply":
        await go(k);
        if (!box.hidden) field.focus({ preventScroll: true });
        return;
      case "send": return sendBox();
      case "attach": return attach();
      case "drop": picked = picked.filter((_, i) => i !== Number(k)); return drawPicked();
    }
    draw();
  };

  const click = (e: Event) => {
    const t = e.target as Element;
    const b = t.closest("[data-a]") as HTMLElement | null;
    if (b?.dataset["a"] === "save") { e.preventDefault(); return void files.save(b.dataset["k"]!, b.dataset["f"]!).catch((x) => fail("download", x)); }
    if (b) { e.preventDefault(); return void press(b.dataset["a"]!, b.dataset["k"] ?? "", b.dataset["on"] === "1"); }
    const op = t.closest("[data-open]") as HTMLElement | null;
    if (op && !t.closest(".f-card") && !String(el.ownerDocument.getSelection() ?? "")) return void go(op.dataset["open"]!);
    if (v.stamp && !t.closest(".f-card")) { v.stamp = ""; draw(); }
  };
  const key = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.isComposing) return; // Enter that picks a word in Japanese or Chinese typing is not ours
    if (t === field && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); return sendBox(); }
    if (e.key === "Enter" && t.dataset["open"] && t.tagName !== "BUTTON") { e.preventDefault(); return void go(t.dataset["open"]); }
    if (e.key !== "Escape") return;
    if (t === search && search.value) { search.value = ""; typed(); e.stopPropagation(); return e.preventDefault(); }
    if (v.stamp) { v.stamp = ""; draw(); }
    else if (v.at) void back();
    else return;
    e.stopPropagation();
  };
  const typed = () => {
    cancelSearch();
    cancelSearch = ctx.later(250, () => { limit = PAGE; void show(); });
  };
  search.addEventListener("input", typed);
  el.addEventListener("click", click);
  el.addEventListener("keydown", key);

  const names = async () => {
    const [me, principals, projects] = await Promise.all([
      ctx.data.get("session.me").catch(() => null),
      ctx.data.get("session.principals").catch(() => null),
      ctx.data.get("forum.projects").catch(() => null),
    ]);
    v.who.me = (me as Named | null)?.id ?? "";
    v.who.names = new Map(((principals as Named[] | null) ?? []).map((p) => [p.id, p]));
    v.who.projects = new Map(((projects as { id: string; title: string }[] | null) ?? []).map((p) => [p.id, p.title]));
  };
  draw();
  const offNames = ctx.data.watch("session.principals", {}, () => { void names().then(draw); });
  void names().then(show);

  return {
    update(next) {
      ctx = { ...ctx, ...next };
      // compared with what is in front, not with the last id the shell named: a post opened in here never changed that
      if ("id" in next && (isPost(next.id) ? next.id !== v.at : v.at !== "" || (next.id ?? "") !== v.who.scope)) {
        const at = isPost(next.id) ? next.id : "";
        const scope = isPost(next.id) ? v.who.scope : (next.id ?? "");
        if (at !== v.at) {
          if (trail.at(-1)?.at === at) void back(false, scope);
          else { trail.push({ at: v.at, top: el.scrollTop }); move(at, scope); v.page = null; el.scrollTop = 0; draw(); void show(); }
          return;
        }
        move(at, scope);
      }
      draw();
    },
    files: () => (v.at && !v.page ? null : openers(v)),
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
      search.removeEventListener("input", typed);
      el.removeEventListener("click", click);
      el.removeEventListener("keydown", key);
      el.innerHTML = "";
    },
  };
}
