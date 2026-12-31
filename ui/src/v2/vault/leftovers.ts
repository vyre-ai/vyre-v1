// Keys left stored by AI accounts removed earlier (ticket 751). The server lists only the person's own that nothing uses; wiping takes a second press.
import { esc } from "../esc.ts";

export interface Leftover {
  itemId: string;
  name: string;
}

export function leftoverCard(keys: Leftover[], asking: boolean): string {
  if (!keys.length) return "";
  const button = (a: string, words: string, cls: string) => `<button class="${cls}" data-a="${a}">${words}</button>`;
  const press = asking
    ? `<span>Wipe them for good? They cannot be brought back.</span>${button("leftno", "Keep", "vt-btn plain sm")}${button("leftyes", "Wipe", "vt-btn sm")}`
    : button("leftask", "Wipe these keys", "vt-btn plain sm");
  return `<section class="vt-g"><h2>Left over from removed AI accounts <span class="q">${keys.length}</span></h2><p class="vt-note">These keys are still stored, and nothing uses them.</p><div class="vt-list">${keys.map((k) => `<p class="vt-note">${esc(k.name)}</p>`).join("")}</div><div class="vt-acts">${press}</div></section>`;
}
