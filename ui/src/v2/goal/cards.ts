// The parts of the goal's page that ask something of the reader: stuck, a draft's steps before Start, and their own work.
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";
import { startAllows } from "../start.ts";
import type { Data } from "./view.ts";

/** Why it is stuck, and the same two answers the phone and Needs you give (tasks.act), for the one who is asked. */
export function stuckHtml(d: Data): string {
  const k = d.snap.stuck;
  if (!k) return "";
  const answer = (key: string, label: string, cls: string): string => `<button class="g-btn ${cls}" data-ga="answer" data-k="${key}" data-task="${esc(k.task ?? "")}">${label}</button>`;
  const both = k.task && d.me === k.who ? `<div class="gk-a">${answer("resolved", "Done, continue", "pri")}${answer("cannot", "Can&#39;t do this", "q")}</div>` : "";
  return `<section class="g-stuck" role="status"><h2>Stuck</h2><p>${esc(k.reason)}</p>${k.options ? `<p class="gk-o">${esc(k.options)}</p>` : ""}${both}</section>`;
}

/** A draft says it is one, shows what would be done, and only then asks for Start. */
export function draftHtml(d: Data): string {
  const s = d.snap;
  if (!s.drafted) return "";
  const steps = (s.plan ?? []).map((p) => `<li><b>${esc(p.title)}</b> <span>${esc(p.who)}</span>${p.done.length ? `<em>Done when: ${esc(p.done.join(". "))}</em>` : ""}</li>`).join("");
  const plan = !s.plan ? "" : steps ? `<ol class="g-steps">${steps}</ol>` : `<p>No steps are written yet.</p>`;
  return `<div class="g-drafted" role="status"><p>This is a draft. Nothing runs yet.</p>${plan}${s.pause?.may && s.held.length ? `<p>${esc(startAllows(s.held))}</p>` : ""}${s.pause?.may ? `<button class="g-btn q" data-ga="start">Start</button>` : ""}</div>`;
}

export function yoursHtml(d: Data): string {
  const mine = d.snap.mine ?? [];
  if (!mine.length) return "";
  const rows = mine
    .map((m) => {
      const late = m.due !== undefined && m.due < (d.now ?? 0);
      return `<button class="g-mine" data-ga="mine" data-k="${esc(m.id)}" aria-label="${esc(m.title)}, ${late ? "late" : esc(m.status)}, ${esc(whoName(d.snap.owner, d.snap.names[d.snap.owner]))}"><b>${esc(m.title)}</b> <span${late ? ' class="late"' : ""}>${late ? "Late" : esc(m.status)}</span></button>`;
    })
    .join("");
  return `<section class="g-yours"><div class="g-h">Yours</div>${rows}</section>`;
}
