// The topics at the side of the Forum, and where a post written there goes. It stands only on the whole Forum: a project's own Forum is one topic already.
import { newKey } from "./outbox.ts";
import { audience, exactly, freshKey, headHtml, isFresh, keyOfTopic, rowsHtml, type Side } from "./topics.ts";
import type { Actions, Post, Topic, TopicFor } from "./queries.ts";
import type { View } from "./render.ts";
import type { SurfaceCtx } from "../surface.ts";

export interface RailHost {
  ctx(): SurfaceCtx;
  view: View;
  /** show this topic's list, "" for everything */
  go(key: string): void;
  draw(): void;
  fail(what: string, e: unknown): void;
}

export type Place = Pick<Actions["forum.post"]["in"], "place" | "projectId" | "topicId" | "topic" | "topicFor" | "topicPeople">;

export const RAIL = `<nav class="f-rail" aria-label="Topics" hidden><button class="f-tr all" data-a="topic" data-k="">Everything</button><input class="f-name" aria-label="Find or start a topic" maxlength="40" autocomplete="off"><div class="f-rows"></div></nav>`;

export function createRail(wrap: HTMLElement, host: RailHost) {
  const nav = wrap.querySelector(".f-rail") as HTMLElement;
  const field = nav.querySelector(".f-name") as HTMLInputElement;
  const list = nav.querySelector(".f-rows") as HTMLElement;
  const side: Side = host.view.side;
  /** false when this Vyre has no topics yet: the names of projects still work */
  let canMake = false;
  let drawn = "";
  let off: () => void = () => {};

  const take = (answer: unknown): void => {
    if (!answer) return;
    canMake = true;
    side.list = new Map(((answer as { topics?: Topic[] }).topics ?? []).map((t) => [keyOfTopic(t), t]));
    host.draw();
  };
  const read = async (): Promise<void> => {
    off();
    take(await host.ctx().data.get("forum.topics", {}).catch(() => null));
    off = host.ctx().data.watch("forum.topics", {}, take);
  };

  const go = (key: string): void => {
    wrap.classList.remove("sheet");
    field.value = "";
    if (!isFresh(key)) side.fresh = null;
    host.go(key);
  };
  const start = (name: string): void => {
    const clean = name.replace(/\s+/g, " ").trim();
    if (!clean || !canMake) return;
    side.fresh = { name: clean, for: "everyone", people: new Set() };
    go(freshKey(clean));
  };
  const typed = (): void => host.draw();
  const key = (e: KeyboardEvent): void => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      // that very name first; two of it stay listed, for the person to choose
      const same = exactly(side, host.view.who.projects, field.value);
      const first = list.querySelector<HTMLElement>(".f-tr");
      if (same.length === 1) go(same[0]!.key);
      else if (same.length) return;
      else if (field.value.trim() && first?.dataset["a"] === "topic") go(first.dataset["k"]!);
      else start(field.value);
    } else if (e.key === "Escape" && field.value) {
      e.preventDefault();
      e.stopPropagation();
      field.value = "";
      host.draw();
    }
  };
  field.addEventListener("input", typed);
  field.addEventListener("keydown", key);

  /** Follow or mute, and press again to take it back. */
  const mark = async (id: string, state: "follow" | "mute"): Promise<void> => {
    const next = side.list.get(id)?.yours === state ? "none" : state;
    const which = host.view.who.projects.has(id) ? { projectId: id } : { topicId: id };
    try {
      await host.ctx().data.act("forum.follow", { ...which, state: next, idempotencyKey: newKey() } satisfies Actions["forum.follow"]["in"]);
      await read();
    } catch (e) {
      host.fail(state, e);
    }
  };

  return {
    start: read,
    /** True when the press was one of the topics'. */
    press(a: string, k: string): boolean {
      if (a === "topic") go(k);
      else if (a === "new") start(k);
      else if (a === "sheet") wrap.classList.toggle("sheet");
      else if (a === "follow" || a === "mute") void mark(k, a);
      else if (a === "for" && side.fresh) {
        side.fresh.for = k as TopicFor;
        host.draw();
      } else if (a === "person" && side.fresh) {
        if (!side.fresh.people.delete(k)) side.fresh.people.add(k);
        host.draw();
      } else return false;
      return true;
    },
    /** `on` is false where the Forum is one project's own. */
    draw(on: boolean, posted: boolean): void {
      const v = host.view;
      nav.hidden = !on;
      wrap.classList.toggle("railed", on);
      const people = [...v.who.names.values()].filter((n) => n.kind === "person" && n.id !== v.who.me);
      v.head = on ? headHtml(side, v.who.projects, v.who.scope, people) : "";
      field.placeholder = canMake ? "Find or start a topic" : "Find a project";
      const html = on ? rowsHtml(side, v.who.projects, v.who.scope, field.value, canMake, posted) : "";
      if (html !== drawn) list.innerHTML = drawn = html; // standard-ok: rowsHtml puts every value through esc()
      nav.querySelector(".all")!.toggleAttribute("data-on", !v.who.scope);
    },
    /** The place of a new post written while this list is in front. */
    place(scope: string): Place {
      if (!scope) return { place: "everyone" };
      if (isFresh(scope) && side.fresh) {
        const f = side.fresh;
        return { place: "topic", topic: f.name, topicFor: audience(f), ...(audience(f) === "people" ? { topicPeople: [...f.people] } : {}) };
      }
      return side.list.get(scope)?.topicId ? { place: "topic", topicId: scope } : { place: "project", projectId: scope };
    },
    /** The first post of a new topic is saved: the list moves to the topic it made. */
    async saved(scope: string, post: Post): Promise<void> {
      if (!isFresh(scope) || !post.topic) return;
      side.list.set(post.topic.topicId, { topicId: post.topic.topicId, name: post.topic.name, for: post.topic.for, lastAt: post.createdAt });
      if (host.view.who.scope === scope) go(post.topic.topicId);
      await read();
    },
    stop(): void {
      off();
      field.removeEventListener("input", typed);
      field.removeEventListener("keydown", key);
    },
  };
}
