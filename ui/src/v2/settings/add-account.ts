// Settings, AI accounts, Add an account: the one shared sign-in (../signin), kept as the same nodes while the page is drawn again around it.
import { computerWords } from "../../../../client/src/computer-words.ts";
import { signIn } from "../aisignin/signin.ts";
import { firstLine } from "../aisignin/providers.ts";

export interface Box { node: HTMLElement; row: HTMLElement; body: HTMLElement }

export interface AddAccountHost {
  call(cap: string, input: unknown): Promise<unknown>;
  after(ms: number, fn: () => void): void;
  done(): void;
  /** A test hands its own; a page makes them. */
  make?: () => Box;
}

function boxInPage(): Box {
  const part = (cls: string): HTMLElement => { const d = document.createElement("div"); d.className = cls; return d; };
  const node = part("vs-signin v2-aisignin"), row = part("si-row"), body = part("si-body");
  node.append(row, body);
  return { node, row, body };
}

export function makeAddAccount(h: AddAccountHost) {
  let at: (Box & { company: boolean; pick: string; stop: AbortController }) | null = null;
  let typing: HTMLElement | null = null;
  function close(): void {
    at?.stop.abort();
    at = null;
  }
  return {
    close,
    /** Before the page is drawn again: the field a person is in. */
    keep(): void {
      const on = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
      typing = on && at?.node.contains(on) ? on : null;
    },
    /** After the page is drawn: puts the sign-in where the page left room for it, and ends it when there is none. */
    mount(page: HTMLElement, company: boolean, pick = ""): void {
      const slot = page.querySelector("[data-signin]");
      if (!slot) { close(); return; }
      // who it is for changes what is offered, so it starts again
      if (at && (at.company !== company || at.pick !== pick)) close();
      if (!at) {
        const box = (h.make ?? boxInPage)(), stop = new AbortController();
        at = { ...box, company, pick, stop };
        signIn({
          row: box.row,
          body: box.body,
          call: h.call,
          signal: stop.signal,
          after: (ms, fn) => h.after(ms, () => { if (!stop.signal.aborted) fn(); }),
          home: /^(localhost|127\.0\.0\.1|\[::1\])$/.test((globalThis as { location?: { hostname?: string } }).location?.hostname ?? "") ? computerWords().this : "your server",
          company: () => company,
          line: (found) => firstLine(found, company),
          foot: () => "",
          done: () => { close(); h.done(); },
        });
        // the row the person pressed is chosen for them; a key is behind More
        const press = (k: string): void => box.row.querySelector?.<HTMLElement>(`[data-si=provider][data-k="${k}"]`)?.click();
        if (pick === "key") press("more");
        if (pick) press(pick);
      }
      slot.replaceWith(at.node);
      typing?.focus({ preventScroll: true });
      typing = null;
    },
  };
}
