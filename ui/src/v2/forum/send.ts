// Sending: your words are on the page the moment you press send, and they are only let go once they are saved.
import type { Place } from "./rail.ts";
import { createOutbox, newKey, refused, sameFiles, type Lost } from "./outbox.ts";
import type { Actions, Picked, Post } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

/** Where words are sent: under a post, or as a new post in a project or for everyone. */
export type To = { at: string; scope: string };
export const keyOf = (to: To): string => to.at || `in:${to.scope}`;

/** Words shown before Vyre has said they are saved. */
export interface Ghost {
  key: string;
  at: string;
  scope: string;
  text: string;
  files: string[];
  sentAt: number;
  /** the posts that were here when it was sent, so an older post with the same words is not taken for it */
  before: Set<string>;
  /** the saved post, once known */
  as?: string;
}

export interface Held {
  text: string;
  files: Picked[];
}

export interface SendHost {
  ctx(): SurfaceCtx;
  boxAt(to: To): Held;
  setBox(to: To, text: string, files: Picked[]): void;
  fail(what: string, e: unknown, retry: () => void): void;
  /** read the page again */
  show(): Promise<void>;
  /** where a new post goes while this list is in front */
  place(scope: string): Place;
  /** the post is saved */
  saved(scope: string, post: Post): Promise<void>;
  started(ghost: Ghost): void;
  ended(ghost: Ghost): void;
  /** who was named after @ but not told, by id; none when everyone named was */
  told(missed: string[]): void;
}

export function createSender(host: SendHost, here: () => To) {
  const { flying, failed, shown, onItsWay, waitingAt } = createOutbox();
  const act = (a: string, input: unknown) => host.ctx().data.act(a, input);
  /** Put a failed send back in its box, one at a time, and never on top of other words or files. */
  const offer = (to: To): void => {
    const now = host.boxAt(to);
    if (now.files.length) return;
    const words = now.text.trim();
    const waiting = waitingAt(keyOf(to));
    const next = words ? waiting.find((r) => r.text === words) : waiting[0];
    if (!next) return;
    host.setBox(to, next.text, [...next.files]);
    shown.set(keyOf(to), next.key);
  };
  const without = (place: string, ...keys: (string | undefined)[]): Lost[] => (failed.get(place) ?? []).filter((r) => !keys.includes(r.key));
  /** The person emptied the box a failed send was waiting in: that send is given up. */
  const giveUp = (to: To, what: string): void => {
    const place = keyOf(to);
    const key = shown.get(place);
    const box = host.boxAt(to);
    if (!key || box.text.trim() || box.files.length) return;
    shown.delete(place);
    failed.set(place, without(place, key));
    if (!failed.get(place)!.length) host.ctx().onAction({ type: "sent", what });
  };
  /** Try again: everything that did not get through at this place, in the order written. What the box holds goes as the box shows it now. A refusal does not hold back the next; a lost connection does. */
  const sendFailed = async (to: To): Promise<void> => {
    const place = keyOf(to);
    giveUp(to, to.at ? "reply" : "post");
    for (const r of waitingAt(place)) {
      if (!failed.get(place)?.includes(r)) continue;
      const box = host.boxAt(to);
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
    // where it goes is decided the first time, so Try again never sends it anywhere else
    const where = under ? undefined : (again?.where ?? host.place(to.scope));
    const mine = { place, text, files: sent, key };
    flying.add(mine);
    const before = host.boxAt(to);
    host.setBox(to, before.text, before.files.filter((f) => !sent.includes(f)));
    const withFiles = sent.length ? { files: sent.map(({ name, data }) => ({ name, data })) } : {};
    const ghost: Ghost = { key, at: under, scope: to.scope, text, files: sent.map((f) => f.name), sentAt: host.ctx().now(), before: new Set() };
    // the words leave the box as they appear on the page; a box that says something else by now is left alone
    if (host.boxAt(to).text.trim() === text) host.setBox(to, "", host.boxAt(to).files);
    host.started(ghost);
    try {
      const answer = under
        ? await act("forum.reply", { postId: under, body: text, ...withFiles, idempotencyKey: key } satisfies Actions["forum.reply"]["in"])
        : await act("forum.post", {
            body: text,
            ...withFiles,
            idempotencyKey: key,
            ...(where as Place),
          } satisfies Actions["forum.post"]["in"]);
      const saved = (answer as { post?: Post } | null)?.post?.postId;
      if (saved) ghost.as = saved;
      if (!under && saved) await host.saved(to.scope, (answer as { post: Post }).post);
      flying.delete(mine);
      // an old Try again dies once what it would send has gone, or its waiting words have been sent in another form
      const had = failed.get(place)?.length ?? 0;
      const left = without(place, key, replaces?.key);
      failed.set(place, left);
      if (had && left.length === 0) host.ctx().onAction({ type: "sent", what });
      offer(to);
      await host.show();
      host.ended(ghost);
      host.told(((answer as { notTold?: { id: string }[] } | null)?.notTold ?? []).map((m) => m.id));
      return "sent";
    } catch (e) {
      // the words and files wait where they were written for, and Try again sends them there and nowhere else
      flying.delete(mine);
      host.ended(ghost);
      const lost: Lost = { text, files: sent, key, where };
      const list = without(place, replaces?.key);
      failed.set(place, list.some((r) => r.key === key) ? list.map((r) => (r.key === key ? lost : r)) : [...list, lost]);
      offer(to);
      host.fail(what, e, () => void sendFailed(to));
      return refused(e) ? "refused" : "down";
    }
  };
  return { write };
}
