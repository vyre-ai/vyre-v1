// Tidying what a mounted kind drew: faces awake, status dots and letter tiles plain, and the kind own add field hidden (the one composer carries those asks).
import { IC } from "./bits.ts";
import { setMarkup } from "./markup.ts";

export function tidy(body: HTMLElement, kindId: string | null, table: string | null): void {
  body.querySelectorAll<HTMLElement>("span.vf[data-agent]").forEach((f) => {
    const s = f.getAttribute("data-state");
    if (!s || s === "resting") f.setAttribute("data-state", "awake");
  });
  const m = body.querySelector<HTMLElement>(".lb-host > *");
  if (!m) return;
  const icon = ({ tables: IC.table, files: IC.folder, vault: IC.vault, learned: IC.learned, apps: IC.app, loops: IC.loop } as Record<string, string>)[kindId ?? ""] ?? IC.file ?? "";
  m.querySelectorAll<HTMLElement>("span,div,i").forEach((e) => {
    if (e.children.length) return;
    const tx = (e.textContent ?? "").trim();
    const cs = e.offsetParent ? getComputedStyle(e) : null;
    if (!cs) return;
    const w = parseFloat(cs.width);
    const h = parseFloat(cs.height);
    const br = parseFloat(cs.borderTopLeftRadius) || 0;
    if (!tx && w <= 10 && h <= 10 && br >= 2 && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && w === h) {
      e.style.display = "none";
      return;
    }
    if (/^[A-Z]$/.test(tx) && w >= 24 && w <= 44 && Math.abs(w - h) < 2 && br >= 6) {
      setMarkup(e, icon);
      e.classList.add("lb-plainmark");
    }
  });
  if (kindId === "tables" && table) return;
  const inp = m.querySelector<HTMLElement>("input:not([type=hidden]), textarea");
  if (!inp) return;
  if (inp.closest(".rn-add,[data-add],.dt-tbl,table")) return;
  const box = inp.parentElement;
  if (!box || box === m) return;
  box.hidden = true;
  box.style.display = "none";
  /* a plain note directly under the field ("Press Return...") goes with it */
  const nx = box.nextElementSibling as HTMLElement | null;
  if (nx && !nx.querySelector("button,input,a") && nx.tagName !== "BUTTON" && (nx.textContent ?? "").length < 90 && !nx.matches("table,section,ul,ol")) {
    nx.hidden = true;
    nx.style.display = "none";
  }
}
