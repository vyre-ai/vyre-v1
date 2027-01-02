// The markup of the list and the new website. Every value from data goes through esc().
import { pickHtml } from "../pick.ts";
import { esc } from "../esc.ts";
import { shape } from "../shape.ts";
import { siteState } from "./model.ts";
import type { Picked } from "./from-computer.ts";
import type { Note } from "./model.ts";
import type { Site, SiteList, VaultKey } from "./queries.ts";

export const notesHtml = (notes: readonly Note[]): string =>
  notes
    .map((n) => {
      const task = n.task === undefined ? "" : ` <button type="button" class="ws-w" data-a="task" data-id="${esc(n.task)}">${n.task ? "Open the task" : "See what is waiting"}</button>`;
      return `<p class="${n.bad ? "ws-err" : "ws-note"}" role="${n.bad ? "alert" : "status"}">${esc(n.text)}${task}</p>`;
    })
    .join("");

export const failedHtml = (what: string): string => `<p class="ws-err" role="alert">${esc(what)} could not be read.</p><button type="button" class="ws-btn quiet" data-a="retry">Try again</button>`;

export const button = (a: string, words: string, o: { id?: string; quiet?: boolean; off?: boolean } = {}): string =>
  `<button type="button" class="ws-btn${o.quiet ? " quiet" : ""}" data-a="${a}"${o.id === undefined ? "" : ` data-id="${esc(o.id)}"`}${o.off ? ' aria-disabled="true"' : ""}>${esc(words)}</button>`;

export const field = (label: string, key: string, value: string, more = 'type="text"'): string =>
  `<label class="ws-l"><span>${esc(label)}</span><input class="ws-in" data-a="in:${key}" data-in="${key}" value="${esc(value)}" autocomplete="off" autocapitalize="none" spellcheck="false" ${more}></label>`;

export const choice = (label: string, key: string, value: string, none: string, keys: readonly VaultKey[]): string =>
  `<div class="ws-l"><span>${esc(label)}</span>${pickHtml({ key, label, value, options: [["", none], ...keys.map((k) => [k.handle, k.name] as const)], attrs: `data-a="in:${esc(key)}"` })}</div>`;

const addressWords = (url: string): string => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function rowsHtml(sites: readonly Site[], find: string): string {
  const q = find.trim().toLowerCase();
  const shown = q ? sites.filter((s) => `${s.name} ${s.url ?? ""}`.toLowerCase().includes(q)) : sites;
  if (!shown.length) return `<li class="ws-q">${sites.length ? "No website matches that." : "No websites yet."}</li>`;
  return shown
    .map((s) => {
      const state = siteState(s);
      return `<li><button type="button" class="ws-row" data-a="open" data-id="${esc(s.siteId)}"><span class="ws-t"><b>${esc(s.name)}</b><span>${esc(s.url ? addressWords(s.url) : "No address yet")}</span></span><em class="ws-state ${state.tone}">${esc(state.word)}</em></button></li>`;
    })
    .join("");
}

export function listHtml(v: { list: SiteList | null | undefined; failed: boolean; find: string; notes: readonly Note[] }): string {
  const head = `<div class="ws-bar"><h1>Websites</h1>${button("new", "New website")}</div>${notesHtml(v.notes)}`;
  if (v.failed) return head + failedHtml("Your websites");
  if (v.list === undefined) return head + shape("rows", 5);
  if (v.list === null) return head + '<p class="ws-q">Websites are not set up on this Space.</p>';
  // pages an agent made to show something are not websites
  const sites = v.list.sites.filter((s) => s.kind !== "artifact");
  const search = sites.length > 7 ? field("Find a website", "find", v.find, 'type="search"') : "";
  return `${head}${search}<ul class="ws-list" data-list>${rowsHtml(sites, v.find)}</ul>`;
}

export function newHtml(v: { typed: Record<string, string>; keys: readonly VaultKey[]; busy: boolean; notes: readonly Note[]; picked?: Picked | null }): string {
  const t = v.typed;
  const p = v.picked;
  const from = p
    ? `<div class="ws-l"><span>From this computer</span><p>${esc(p.zip ? p.files[0]!.name : `${p.name}, ${p.files.length} file${p.files.length === 1 ? "" : "s"}`)}</p></div><div class="ws-acts">${button("unpick", "Choose something else", { quiet: true, off: v.busy })}</div>`
    : `${field("GitHub project", "repo", t["repo"] ?? "", 'type="text" placeholder="github.com/company/website"')}
${field("Branch (leave empty for the usual one)", "branch", t["branch"] ?? "")}
${choice("Key for a private project", "token", t["token"] ?? "", "None, the project is public", v.keys.filter((k) => k.github))}
<p class="ws-q">For a private project, save a GitHub token in the Vault with GitHub in its name.</p>
<p class="ws-q">Or publish what is on this computer.</p>
<div class="ws-acts">${button("choosefolder", "Choose a folder", { quiet: true })}${button("choosezip", "Choose a .zip", { quiet: true })}</div>`;
  return `<button type="button" class="ws-back" data-a="back">Websites</button><h1>New website</h1>
<p class="ws-q">Vyre builds it from a GitHub project or a folder and puts it online. Only people in this Space can open it until you change that.</p>
${field("Name", "name", t["name"] ?? "")}
${from}
${notesHtml(v.notes)}<div class="ws-acts">${button("create", v.busy ? "Making it" : "Make and publish", { off: v.busy })}</div>`;
}
