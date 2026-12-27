// Typing while the screen redraws: where the cursor goes, and when a redraw has to wait.

/** Words put back in front of what the box held move the cursor along with what was typed. */
export function caretAfter(before: string, after: string, caret: number): number {
  return after.endsWith(before) ? caret + after.length - before.length : caret;
}

/** While a word is being picked (Japanese, Chinese) the box must not be replaced or changed. Work that would do so waits for the word. */
export function redrawGate(draw: () => void) {
  let picking = false;
  let owed = false;
  const queue: Array<() => void> = [];
  const run = (): void => {
    picking = false;
    for (const fn of queue.splice(0)) fn();
    if (owed) {
      owed = false;
      draw();
    }
  };
  return {
    start: (): void => {
      picking = true;
    },
    end: run,
    /** True when the redraw asked for now has to wait; it happens when the word is in. */
    wait: (): boolean => (picking ? (owed = true) : false),
    picking: (): boolean => picking,
    after: (fn: () => void): void => {
      owed = true;
      queue.push(fn);
    },
    /** The box is gone, so nothing is being picked any more. */
    drop: (): void => {
      picking = false;
      owed = false;
      queue.length = 0;
    },
  };
}

/** True once, for the first showing of a chat nobody has written in: the cursor goes to its message box. */
export function greets(): (t: { messages: ReadonlyArray<{ k: string }> } | null) => boolean {
  let done = false;
  return (t) => {
    if (done || !t) return false;
    done = true;
    return !t.messages.some((m) => m.k === "m");
  };
}

/** Puts words in the message box for the person to go on with: the cursor stands behind them. */
export function writeInBox(el: HTMLElement, u: { draft: string }, words: string, render: () => void): void {
  u.draft = words;
  render();
  const box = el.querySelector<HTMLTextAreaElement>('textarea[data-in=draft]');
  box?.focus();
  box?.setSelectionRange(words.length, words.length);
}
