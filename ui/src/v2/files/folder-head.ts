// The top of a folder: one sentence on what is happening, the work that runs as live cards, and the chats. Pure markup; every value from data goes through esc().
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { ago } from "../ago.ts";
import type { FolderChat } from "./folder-chats.ts";

const CARDS = 3;
export const TERM = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M7.5 10l2.5 2-2.5 2M12.500 15h4"/></svg>`;

/** The agent that answers in a chat, when one does. A person is not one. */
const agentOf = (c: FolderChat, me: string): { id: string; name: string } | undefined => (c.with ?? []).find((w) => w.id !== me && !w.id.startsWith("usr_"));
const titleOf = (c: FolderChat): string => c.title || "New chat";
const face = (c: FolderChat, me: string, size: number): string => {
  const a = agentOf(c, me);
  return a ? `<i class="fcf v2-faces" aria-hidden="true" style="width:${size}px;height:${size}px">${faceSvg(a.id, size, c.working ? "working" : "idle")}</i>` : `<i class="fcf" aria-hidden="true">${TERM}</i>`;
};

/** What is happening here, in one sentence. Nothing before the first chat. */
export function sentence(chats: readonly FolderChat[], me: string): string {
  if (!chats.length) return "";
  const now = chats.filter((c) => c.working);
  if (!now.length) return "Nothing is running here.";
  if (now.length > 1) return `${now.length} chats are working.`;
  const c = now[0]!;
  const name = agentOf(c, me)?.name;
  return name ? `${name} is working on ${titleOf(c)}.` : `Work is going on in ${titleOf(c)}.`;
}

function card(c: FolderChat, me: string, now: number): string {
  return `<button class="fcc" data-c="open" data-id="${esc(c.threadId)}"><span><b>${esc(titleOf(c))}</b><i>${c.at === undefined ? "" : esc(ago(c.at, now, { short: true }))}</i></span><em>${esc(c.preview || "Working")}</em><span class="fcline">${face(c, me, 28)}</span></button>`;
}

function row(c: FolderChat, me: string, now: number): string {
  const names = (c.with ?? []).map((w) => (w.id === me ? "You" : w.name)).filter(Boolean);
  const who = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
  const when = c.working ? "Working" : c.at === undefined ? "" : ago(c.at, now, { short: true });
  return `<button class="fcr" data-c="open" data-id="${esc(c.threadId)}">${face(c, me, 20)}<b>${esc(titleOf(c))}</b><em>${esc(c.preview ?? "")}</em><span>${esc([who, when].filter(Boolean).join(" \u00b7 "))}</span></button>`;
}

/** The running work as cards (at most three), then the other chats, newest first. */
export function headHtml(chats: readonly FolderChat[], me: string, now: number, shown: number): string {
  const live = chats.filter((c) => c.working).slice(0, CARDS);
  const rest = chats.filter((c) => !live.includes(c));
  const some = rest.slice(0, shown);
  const more = rest.length - some.length;
  const said = sentence(chats, me);
  return (said ? `<p class="fcsay">${esc(said)}</p>` : "") + live.map((c) => card(c, me, now)).join("")
    + (some.length ? `<h2>Chats</h2><div class="fcl">${some.map((c) => row(c, me, now)).join("")}${more > 0 ? `<button class="mr" data-c="more">${more} more</button>` : ""}</div>` : "");
}
