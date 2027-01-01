// A long request scrolls inside its card with the buttons in sight. While words are still below, "Read to the end" stands where Allow goes; once the last line was seen it becomes Allow. Deny always works.
// A request that slides into the place of another (answered here or elsewhere) takes no press for a moment, so a second press meant for the one before says nothing to words nobody read.
// Words that change inside the card hold its yes for the same moment: the press may have been on its way to the old words. No always works.
import { holdBar } from "./hold-bar.ts";

/** The items of a group card that stand open. */
const openItems = (box: HTMLElement): HTMLElement[] => Array.from(box.querySelectorAll<HTMLElement>(".gitem[data-ver]")).filter((el) => el.querySelector(".gfull"));

const rest = (box: HTMLElement): boolean => box.clientHeight > 0 && box.scrollTop + box.clientHeight < box.scrollHeight - 8;

/** Longer than the time between two presses of somebody who thinks the first did not take. */
const SETTLE_MS = 800;

/** What a part says, with an editor counted by its version and not by what stands typed in it. */
const heard = (part: HTMLElement, card: HTMLElement): string => {
  const ed = card.querySelector<HTMLElement>("[data-ed]");
  return ed ? (part.textContent ?? "").replace(ed.textContent ?? "", ed.dataset["of"] ?? "") : (part.textContent ?? "");
};

/** `seen` hears of an item of a group card whose last line came into view, and in which version. */
export function readGate(root: HTMLElement, now: () => number, later: (ms: number, fn: () => void) => () => void, seen?: (task: string, ver: string) => void): { check(): void; stop(): void } {
  /** The requests last seen in view, and when one of them took another's place. */
  let front = new Set<string>();
  const born = new Map<string, number>();
  /** The person moved to another request with the arrows: they asked for it, so it answers at once. */
  let moved = false;
  let sent: { id: string; at: number } | null = null;
  /** What each card said when last looked at (everything but its buttons), and when that last changed under it. */
  const said = new Map<string, string>();
  const changed = new Map<string, number>();
  const look = (card: HTMLElement): void => {
    // a yes for words: the cards that ask for a key or a login say what the person's own steps changed
    if (!card.querySelector(".askwords")) return;
    const id = card.dataset["ask"] ?? "";
    // words the person types in a mail are theirs, not a change under them: an editor counts by the version it was drawn from
    const words = heard(card, card).replace(card.querySelector(".prb")?.textContent ?? "", "");
    if (said.has(id) && said.get(id) !== words) changed.set(id, now());
    said.set(id, words);
  };
  const inView = (): void => {
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".askc")).filter((c) => c.clientHeight > 0);
    if (!cards.length) return;
    const ids = new Set(cards.map((c) => c.dataset["ask"] ?? ""));
    if (!moved && [...front].some((id) => !ids.has(id))) for (const id of ids) if (!front.has(id)) born.set(id, now());
    front = ids;
    moved = false;
    cards.forEach(look);
    // the pressed card shows at once that the press took
    for (const c of cards) if (sent && c.dataset["ask"] === sent.id && now() - sent.at < 3000) c.dataset["sent"] = "1";
  };
  /** Cards read to their end, by their words: words that change must be read again. */
  const read = new Set<string>();
  /** The words each box held when last looked at, and the card whose words the person just opened or folded with their own press. */
  const held = new Map<string, string>();
  let unfolded: { id: string; at: number; keep?: boolean } | null = null;
  /** The open items of the group cards and the version each was last drawn in. */
  let items = new Map<string, string>();
  /** The first item that just opened, or changed while open, starts in view: its end is only reached by passing its words. */
  const place = (box: HTMLElement): void => {
    const fresh = openItems(box).find((el) => items.get(el.dataset["item"]!) !== el.dataset["ver"]);
    if (!fresh) return;
    const above = box.getBoundingClientRect().top - fresh.getBoundingClientRect().top;
    if (above > 0) box.scrollTop -= above;
  };
  /** Being opened is not being read: an item counts once its end has been in view, and folding it before that leaves it unread. */
  const reach = (box: HTMLElement): void => {
    const end = box.getBoundingClientRect().bottom + 8;
    for (const el of openItems(box)) if (el.getBoundingClientRect().bottom <= end) seen?.(el.dataset["item"]!, el.dataset["ver"]!);
  };
  const check = (): void => {
    inView();
    const boxes = Array.from(root.querySelectorAll<HTMLElement>(".askwords"));
    const shown = boxes.filter((b) => b.clientHeight);
    shown.forEach(place);
    gate(boxes);
    shown.forEach(reach);
    items = new Map(shown.flatMap(openItems).map((el) => [el.dataset["item"]!, el.dataset["ver"]!]));
  };
  const gate = (boxes: HTMLElement[]): void => {
    for (const box of boxes) {
      const card = box.closest<HTMLElement>(".askc");
      const yes = card?.querySelector<HTMLButtonElement>('[data-answer="yes"]');
      const on = card?.querySelector<HTMLButtonElement>("[data-readon]");
      // a card folded away or out of view has no height to measure; it is looked at again when it shows
      if (!card || !yes || !on || !box.clientHeight) continue;
      const id = card.dataset["ask"] ?? "";
      const key = id + "\n" + heard(box, card);
      // other words in the same box: it still stands at the end of the old ones, which says nothing about these
      if (held.has(id) && held.get(id) !== key) {
        if (unfolded?.id === id && now() - unfolded.at < SETTLE_MS) {
          if (unfolded.keep && read.has(held.get(id)!)) read.add(key);
          unfolded = null;
        } else if (!read.has(key)) box.scrollTop = 0;
      }
      held.set(id, key);
      if (!rest(box)) read.add(key);
      on.hidden = read.has(key);
      yes.hidden = !on.hidden;
      // a rule is a yes too: offered only once the words were read
      const more = card.querySelector<HTMLElement>(".askmore");
      if (more) more.hidden = yes.hidden;
    }
  };
  const onScroll = (e: Event): void => {
    if ((e.target as HTMLElement).classList?.contains("askwords")) check();
  };
  /** Runs before the screen's own listeners. */
  const onPress = (e: Event): void => {
    const at = e.target as HTMLElement;
    if (at.closest('[data-act="askopen"]')) moved = true;
    // "Read to the end" is held too: it would read the words for them, and Allow would stand ready
    const b = at.closest<HTMLElement>(".askc [data-act], .askc [data-readon]");
    const card = b?.closest<HTMLElement>(".askc");
    if (!b || !card) return;
    const id = card.dataset["ask"] ?? "";
    if (b.dataset["act"] === "unfold") return void (unfolded = { id, at: now() });
    // a group's own presses: what they change is the person's doing. Opening and leaving out send nothing, so they are never held back
    const tidy = b.dataset["act"] === "gopen" || b.dataset["act"] === "gleave";
    if (tidy || b.dataset["act"] === "gread") unfolded = { id, at: now(), keep: b.dataset["act"] === "gleave" || b.getAttribute("aria-expanded") === "true" };
    look(card);
    const settling = (since: number | undefined): boolean => since !== undefined && now() - since < SETTLE_MS;
    // "Show all" changes what a card says by the person's own press, so "Read to the end" waits only after a slide
    if (settling(born.get(id)) || (!b.hasAttribute("data-readon") && !tidy && b.dataset["answer"] !== "no" && settling(changed.get(id)))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (b.dataset["act"] === "answer") {
      sent = { id, at: now() };
      card.dataset["sent"] = "1";
    }
  };
  const onClick = (e: Event): void => {
    const box = (e.target as HTMLElement).closest<HTMLElement>("[data-readon]")?.closest(".askc")?.querySelector<HTMLElement>(".askwords");
    if (!box) return;
    box.scrollTop += Math.max(40, box.clientHeight - 24);
    check();
  };
  const view = root.ownerDocument.defaultView;
  const unhold = holdBar(root, later); // first, so a plain press on a held button reaches nothing below
  root.addEventListener("scroll", onScroll, true);
  root.addEventListener("click", onPress, true);
  root.addEventListener("click", onClick);
  view?.addEventListener("resize", check);
  return {
    check,
    stop() {
      unhold();
      root.removeEventListener("scroll", onScroll, true);
      root.removeEventListener("click", onPress, true);
      root.removeEventListener("click", onClick);
      view?.removeEventListener("resize", check);
    },
  };
}
