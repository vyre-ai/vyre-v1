// A computer with a sharp screen. Chrome sends its moving pictures at one pixel a point whatever the page is drawn at, so once the page is still one full-size picture of it follows.
// Taking that picture makes Chrome send a frame of its own doing and then the old one again: those are not changes of the page.
import { sleep } from "../../agent-computer/agentd/errors.ts";

/** Under half a second, so a blinking text cursor is still between its blinks. */
export const QUIET_MS = 200;
const ECHO_MS = 100;
/** A blinking cursor is two pictures taking turns: their sharp ones are kept, so neither is shown soft again. */
const KEPT = 3;

export interface Sharpener {
  /** A moving picture from Chrome. */
  frame(jpeg: Buffer): void;
  /** The person pressed, typed or scrolled: a page that looks as it did before is a change they made, and goes the quick way like any other. */
  touched(): void;
  close(): void;
}

export function createSharpener(take: () => Promise<Buffer>, show: (jpeg: Buffer, sharp: boolean) => void, quietMs = QUIET_MS, echo: () => Promise<unknown> = () => sleep(ECHO_MS)): Sharpener {
  let kept: Array<{ soft: Buffer; sharp: Buffer }> = [];
  let now: Buffer | null = null;
  let during: Buffer | null = null;
  let taking = false;
  let closed = false;
  // each change of the page moves this on, so a wait that began before it takes no picture
  let turn = 0;
  const frame = (jpeg: Buffer): void => {
    if (closed) return;
    if (taking) {
      during = jpeg;
      return;
    }
    if (now?.equals(jpeg)) return;
    now = jpeg;
    const mine = ++turn;
    const known = kept.find((k) => k.soft.equals(jpeg));
    if (known) return show(known.sharp, true);
    show(jpeg, false);
    void sleep(quietMs).then(() => (mine === turn && !closed ? sharpen() : undefined));
  };
  async function sharpen(): Promise<void> {
    const before = now;
    taking = true;
    during = null;
    // none when the tab would not give one: the next change tries again
    const big = await take().catch(() => null);
    if (big) {
      if (!closed) show(big, true);
      await echo();
    }
    taking = false;
    const last = during as Buffer | null;
    if (big && before && (!last || last.equals(before))) kept = [{ soft: before, sharp: big }, ...kept].slice(0, KEPT);
    if (last) frame(last);
  }

  return {
    frame,
    touched() {
      kept = [];
    },
    close() {
      closed = true;
    },
  };
}
