// The line at the foot of the first pages: who made it, and the Terms in a window over the page. The frame places it.
import { TERMS_HTML, TERMS_UPDATED } from "./terms-text.ts";

const HEART = "M14.200 23.600C9.300 19.800 3.100 15.300 2.700 9.300 2.500 5.600 5 2.900 8.200 2.800c2.600-.1 4.700 1.500 5.900 4 .9-2.600 3.300-4.400 6-4.300 3.300.1 5.500 2.900 5.300 6.300-.3 6-6.400 11-11.200 14.800z";

export const FOOT_HTML = `<p class="wl-by"><span class="wl-made">Made with <span class="wl-hrt" role="img" aria-label="love"><svg viewBox="0 0 28 26" aria-hidden="true"><defs><clipPath id="wl-hc"><path d="${HEART}"/></clipPath></defs><g clip-path="url(#wl-hc)"><path class="liq" d="M-28 4q3.500-3 7 0t7 0 7 0 7 0 7 0 7 0 7 0 7 0V36H-28z"/></g><path class="ln" pathLength="1" d="${HEART}"/></svg></span> for you and your agents, by <a href="https://clearfieldlabs.com" target="_blank" rel="noopener">Clearfield Labs</a></span><button type="button" data-a="terms">Terms</button></p>` +
  `<dialog class="wl-terms" aria-labelledby="wl-th"><header><h2 id="wl-th">Terms</h2><button type="button" data-a="close" aria-label="Close"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button></header><div class="wl-tb" tabindex="0"><p class="wl-lead">You run Vyre yourself. This is what that means, in short.</p>${TERMS_HTML}<p class="wl-end">Last updated ${TERMS_UPDATED}. <a href="https://vyre.run/terms/" target="_blank" rel="noopener">Open on vyre.run</a></p></div></dialog>`;

export function footLine(doc: Pick<Document, "createElement">, signal?: AbortSignal): HTMLElement {
  const el = doc.createElement("div");
  el.innerHTML = FOOT_HTML; // standard-ok: our own fixed text, nothing typed or fetched
  el.addEventListener(
    "click",
    (e) => {
      const a = (e.target as { closest?(s: string): { dataset: Record<string, string> } | null }).closest?.("[data-a]")?.dataset.a;
      const d = el.querySelector("dialog") as unknown as { showModal(): void; close(): void } | null;
      if (a === "terms") d?.showModal();
      else if (a === "close") d?.close();
    },
    signal ? { signal } : undefined,
  );
  return el;
}
