// The address row above an agent's live page: where the page is, Back, Forward, Reload, and a line to type an address or words to search for. Every press travels with the presses and letters of the
// live picture (liveview.ts); without the controls it takes them first. The row is painted again with everything around it: keep() before and put() after leave what is being typed as it was.
import type { LiveHandle, Move, PageAt } from "./liveview.ts";

const HINT = "Search or type an address";

const search = (words: string): string => `https://duckduckgo.com/?q=${encodeURIComponent(words)}`;

/** What a person typed as an address to go to: a web address as it is, a site's name with https, a name on the own network with http, all else is searched for. Null for nothing. */
export function toAddress(typed: string): string | null {
  const s = typed.trim();
  if (!s) return null;
  if (/\s/.test(s)) return search(s);
  if (/^https?:\/\//i.test(s)) return URL.canParse(s) ? new URL(s).href : search(s);
  const m = /^(\[[0-9a-f:.]+\]|[^/?#:@[\]]+)(:\d{1,5})?(?:[/?#].*)?$/i.exec(s);
  if (!m) return search(s);
  const host = m[1]!.toLowerCase();
  const near = host === "localhost" || host.endsWith(".localhost") || host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || (m[2] !== undefined && !host.includes("."));
  const site = /\.(?:xn--[a-z0-9-]+|\p{L}{2,})\.?$/u.test(host);
  const url = `${near ? "http" : "https"}://${s}`;
  return (near || site) && URL.canParse(url) ? new URL(url).href : search(s);
}

/** An address as the row shows it: the site, and the rest of it quieter. */
export function parts(url: string): { site: string; rest: string } {
  const s = url.replace(/^https:\/\//, "");
  const from = s.startsWith("http://") ? 7 : 0;
  const at = s.slice(from).search(/[/?#]/);
  if (at < 0) return { site: s, rest: "" };
  const rest = s.slice(from + at);
  return { site: s.slice(0, from + at), rest: rest === "/" ? "" : rest };
}

export interface AddressDeps {
  root: HTMLElement;
  live(): LiveHandle | null;
  control(): boolean;
  /** Takes the controls; the live page keeps what is sent until they are there. */
  takeControl(): Promise<void>;
  /** A new move: what was said about the last one is over. */
  begin(): void;
}

export interface AddressRow {
  /** Where the live page is; null when another page comes in front. */
  page(p: PageAt | null): void;
  /** No move is on its way any more: the browser has said where the page is and answered, or the move was lost. */
  settled(): void;
  keep(): void;
  put(): void;
  dispose(): void;
}

export function createAddress(d: AddressDeps): AddressRow {
  let at: PageAt | null = null;
  /** Where the page was sent, until the browser has answered. It says where the page is before that. */
  let going: string | null = null;
  let kept: { value: string; from: number | null; to: number | null } | null = null;

  const box = (): HTMLInputElement | null => d.root.querySelector<HTMLInputElement>("[data-in=adr]");
  const url = (): string => going ?? at?.url ?? "";
  const stay = (): void => {
    going = null;
  };

  const draw = (): void => {
    const input = box();
    if (!input || !d.live()) return;
    const { site, rest } = parts(url());
    input.previousElementSibling!.replaceChildren(site, Object.assign(document.createElement("em"), { textContent: url() ? rest : HINT }));
    if (input !== document.activeElement) input.value = url();
    d.root.querySelectorAll<HTMLButtonElement>("[data-go]").forEach((b) => {
      const off = b.dataset["go"] === "back" ? !at?.back : b.dataset["go"] === "forward" ? !at?.forward : false;
      b.disabled = off;
      b.classList.toggle("off", off);
    });
  };

  const go = (m: Move): void => {
    const live = d.live();
    if (!live) return;
    stay();
    d.begin();
    // taking the controls empties what was kept, so the move comes after it
    if (!d.control()) void d.takeControl();
    if (m.to === "url") going = m.url;
    live.go(m);
    draw();
  };

  const click = (e: MouseEvent): void => {
    const to = (e.target as Element).closest<HTMLElement>("[data-go]")?.dataset["go"];
    if (to === "back" || to === "forward" || to === "reload") go({ to });
  };
  /** The first press in the line selects all of it, as in every browser. */
  const mousedown = (e: MouseEvent): void => {
    const input = box();
    if (!input || e.target !== input || input === document.activeElement) return;
    e.preventDefault();
    input.focus();
  };
  const focusin = (e: FocusEvent): void => {
    const input = box();
    if (!input || e.target !== input) return;
    input.value = url();
    input.select();
  };
  const keydown = (e: KeyboardEvent): void => {
    const input = box();
    if (!input || e.target !== input || e.isComposing) return;
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    const to = e.key === "Enter" ? toAddress(input.value) : null;
    if (e.key === "Enter" && !to) return;
    input.blur();
    d.live()?.el.focus({ preventScroll: true });
    if (to) go({ to: "url", url: to });
    else draw();
  };
  d.root.addEventListener("click", click);
  d.root.addEventListener("mousedown", mousedown);
  d.root.addEventListener("focusin", focusin);
  d.root.addEventListener("keydown", keydown);

  return {
    page(p) {
      stay();
      at = p;
      draw();
    },
    settled() {
      stay();
      draw();
    },
    keep() {
      const input = box();
      kept = input && input === document.activeElement ? { value: input.value, from: input.selectionStart, to: input.selectionEnd } : null;
    },
    put() {
      draw();
      const input = box();
      if (!input || !kept) return;
      const was = kept;
      input.focus({ preventScroll: true });
      input.value = was.value;
      input.setSelectionRange(was.from, was.to);
    },
    dispose() {
      d.root.removeEventListener("click", click);
      d.root.removeEventListener("mousedown", mousedown);
      d.root.removeEventListener("focusin", focusin);
      d.root.removeEventListener("keydown", keydown);
    },
  };
}
