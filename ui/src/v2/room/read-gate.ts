// A long request scrolls inside its card with the buttons in sight. While words are still below, "Read to the end" stands where Allow goes; once the last line was seen it becomes Allow. Deny always works.
// A request that slides into the place of another (answered here or elsewhere) takes no press for a moment, so a second press meant for the one before says nothing to words nobody read.
// Words that change inside the card hold its yes for the same moment: the press may have been on its way to the old words. No always works.

const rest = (box: HTMLElement): boolean => box.clientHeight > 0 && box.scrollTop + box.clientHeight < box.scrollHeight - 8;

/** Longer than the time between two presses of somebody who thinks the first did not take. */
const SETTLE_MS = 800;

/** What a part says, with an editor counted by its version and not by what stands typed in it. */
const heard = (part: HTMLElement, card: HTMLElement): string => {
  const ed = card.querySelector<HTMLElement>("[data-ed]");
  return ed ? (part.textContent ?? "").replace(ed.textContent ?? "", ed.dataset["of"] ?? "") : (part.textContent ?? "");
};

export function readGate(root: HTMLElement, now: () => number): { check(): void; stop(): void } {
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
  const check = (): void => {
    inView();
    for (const box of Array.from(root.querySelectorAll<HTMLElement>(".askwords"))) {
      const card = box.closest<HTMLElement>(".askc");
      const yes = card?.querySelector<HTMLButtonElement>('[data-answer="yes"]');
      const on = card?.querySelector<HTMLButtonElement>("[data-readon]");
      // a card folded away or out of view has no height to measure; it is looked at again when it shows
      if (!card || !yes || !on || !box.clientHeight) continue;
      const key = (card.dataset["ask"] ?? "") + "\n" + heard(box, card);
      if (!rest(box)) read.add(key);
      on.hidden = read.has(key);
      yes.hidden = !on.hidden;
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
    if (!b || !card || b.dataset["act"] === "unfold") return;
    const id = card.dataset["ask"] ?? "";
    look(card);
    const settling = (since: number | undefined): boolean => since !== undefined && now() - since < SETTLE_MS;
    // "Show all" changes what a card says by the person's own press, so "Read to the end" waits only after a slide
    if (settling(born.get(id)) || (!b.hasAttribute("data-readon") && b.dataset["answer"] !== "no" && settling(changed.get(id)))) {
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
  root.addEventListener("scroll", onScroll, true);
  root.addEventListener("click", onPress, true);
  root.addEventListener("click", onClick);
  view?.addEventListener("resize", check);
  return {
    check,
    stop() {
      root.removeEventListener("scroll", onScroll, true);
      root.removeEventListener("click", onPress, true);
      root.removeEventListener("click", onClick);
      view?.removeEventListener("resize", check);
    },
  };
}
