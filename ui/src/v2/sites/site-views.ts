// The markup of one website: its versions, its own address, its settings, its password and its log. Every value from data goes through esc().
import { ago } from "../ago.ts";
import { esc, safeHref } from "../esc.ts";
import { shape } from "../shape.ts";
import { databaseHtml } from "./database.ts";
import { accessLine, doable, domainState, running, siteState, versionName, versionState } from "./model.ts";
import type { Note } from "./model.ts";
import type { Backups, Domain, DomainState, EnvList, Site, VaultKey, Version } from "./queries.ts";
import { button, choice, failedHtml, field, notesHtml } from "./views.ts";

export type SiteView = {
  site: Site | null;
  failed: boolean;
  /** undefined: still being read. A string: why it could not be read. */
  versions: Version[] | string | undefined;
  domains: Domain[] | string | undefined;
  env: EnvList | string | undefined;
  keys: readonly VaultKey[];
  records: DomainState | null;
  log: { title: string; lines: string[] } | null;
  backups: Backups | string | undefined;
  /** what a press under Database was answered with */
  said: readonly Note[];
  typed: Record<string, string>;
  /** the press that must be made a second time */
  sure: string;
  busy: boolean;
  notes: readonly Note[];
  now: number;
};

const part = <T>(got: T | string | undefined, draw: (x: T) => string): string =>
  got === undefined ? shape("rows", 2) : typeof got === "string" ? `<p class="ws-q">${esc(got)}</p>` : draw(got as T);

const link = (url: string): string => {
  const safe = safeHref(url);
  return safe ? `<a class="ws-w" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(url.replace(/^https?:\/\//, ""))}</a>` : esc(url);
};

function headHtml(v: SiteView, s: Site, versions: Version[]): string {
  const state = siteState(s);
  const can = doable(s, versions);
  const last = versions[0];
  const blocked = s.blocked ? '<p class="ws-err">An admin of this server took this website down.</p>' : "";
  const problem = last?.state === "failed" ? `<p class="ws-err">The newest version did not publish. ${esc(last.problem ?? "Open its log to see why.")}</p>` : "";
  const press = [
    can.latest ? button("deploy", "Publish the latest version", { off: v.busy }) : "",
    can.online ? button("online", "Put online", { off: v.busy, quiet: can.latest }) : "",
    can.offline ? button("offline", v.sure === "offline" ? "Yes, take it offline" : "Take offline", { off: v.busy, quiet: true }) : "",
  ].join("");
  return `<div class="ws-bar"><h1>${esc(s.name)}</h1><em class="ws-state ${state.tone}">${esc(state.word)}</em></div>
<p class="ws-note">${s.url ? link(s.url) : "No address yet."}</p>${blocked}${problem}${notesHtml(v.notes)}<div class="ws-acts">${press}</div>`;
}

function versionsHtml(v: SiteView, list: Version[]): string {
  if (!list.length) return '<p class="ws-q">Nothing has been published yet.</p>';
  return `<ul class="ws-list">${list
    .map((d) => {
      const state = versionState(d);
      const back = !d.current && d.state === "ready";
      const id = d.deploymentId;
      return `<li class="ws-item"><span class="ws-t"><b>${esc(versionName(d))}</b><span>${esc([ago(d.finishedAt ?? d.at, v.now), d.branch].filter(Boolean).join(", "))}</span></span><em class="ws-state ${state.tone}">${esc(state.word)}</em><span class="ws-small">${
        running(d) ? button("cancel", "Cancel", { id, quiet: true, off: v.busy }) : ""
      }${back ? button("rollback", v.sure === `rollback:${id}` ? "Yes, go back" : "Go back to this", { id, quiet: true, off: v.busy }) : ""}${button("buildlog", "Log", { id, quiet: true })}</span></li>`;
    })
    .join("")}</ul>`;
}

function domainsHtml(v: SiteView, list: Domain[]): string {
  const rows = list
    .map((d) => {
      const state = domainState(d);
      return `<li class="ws-item"><span class="ws-t"><b>${esc(d.domain)}</b></span><em class="ws-state ${state.tone}">${esc(state.word)}</em><span class="ws-small">${button("check", "Check", { id: d.domain, quiet: true })}</span></li>`;
    })
    .join("");
  const r = v.records;
  const records = !r
    ? ""
    : r.state === "live"
      ? `<p class="ws-note" role="status">${esc(r.domain)} is working.</p>`
      : `<div role="status"><p class="ws-note">${r.state === "issuing" ? `The settings for ${esc(r.domain)} are right. The security certificate is on its way.` : `Where you bought ${esc(r.domain)}, add this to its settings, then press Check.`}</p><table class="ws-records"><tr><th>Type</th><th>Name</th><th>Value</th></tr>${r.records
          .map((x) => `<tr><td>${esc(x.type)}</td><td>${esc(x.name)}</td><td>${esc(x.value)}</td></tr>`)
          .join("")}</table></div>`;
  return `${rows ? `<ul class="ws-list">${rows}</ul>` : ""}${records}${field("Add a domain you own", "domain", v.typed["domain"] ?? "", 'type="text" placeholder="www.yourcompany.com"')}<div class="ws-acts">${button("adddomain", "Add domain", { quiet: true, off: v.busy })}</div>`;
}

function envHtml(v: SiteView, env: EnvList): string {
  const rows = env.entries
    .map((e) => {
      const named = v.keys.find((k) => k.handle === e.vaultName)?.name ?? e.vaultName;
      return `<li class="ws-item"><span class="ws-t"><b>${esc(e.name)}</b><span>${esc(e.kind === "plain" ? (e.value ?? "") : `From the Vault: ${named}`)}</span></span><span class="ws-small">${button("dropenv", v.sure === `dropenv:${e.name}` ? "Yes, remove" : "Remove", { id: e.name, quiet: true, off: v.busy })}</span></li>`;
    })
    .join("");
  const wanted = env.wanted?.length ? `<p class="ws-note">The website also asks for: ${esc(env.wanted.join(", "))}.</p>` : "";
  const key = v.typed["envKey"] ?? "";
  return `<p class="ws-q">Named values the website reads when it runs. A change counts from the next time you publish.</p>${rows ? `<ul class="ws-list">${rows}</ul>` : ""}${wanted}
${field("Name", "envName", v.typed["envName"] ?? "", 'type="text" placeholder="CONTACT_EMAIL"')}${choice("Secret from the Vault", "envKey", key, "None, type the value below", v.keys)}${
    key ? "" : field("Value (not for passwords or keys)", "envValue", v.typed["envValue"] ?? "")
  }<div class="ws-acts">${button("addenv", "Save setting", { quiet: true, off: v.busy })}</div>`;
}

function accessHtml(v: SiteView, s: Site): string {
  const press =
    s.access === "password"
      ? button("unlock", "Drop the password: only this Space can open it", { quiet: true, off: v.busy })
      : s.passwordSet
        ? button("lock", "Ask visitors for the password", { quiet: true, off: v.busy })
        : "";
  return `<p class="ws-note">${esc(accessLine(s))}</p>${field(s.passwordSet ? "New password" : "Password (8 characters or more)", "password", v.typed["password"] ?? "", 'type="password"')}<div class="ws-acts">${button("password", "Save password", { quiet: true, off: v.busy })}${press}</div>`;
}

export function siteHtml(v: SiteView): string {
  const back = '<button type="button" class="ws-back" data-a="back">Websites</button>';
  if (v.failed) return back + failedHtml("This website");
  const s = v.site;
  if (!s) return back + shape("rows", 4);
  const versions = Array.isArray(v.versions) ? v.versions : [];
  const log = v.log
    ? `<pre class="ws-log" tabindex="0" aria-label="${esc(v.log.title)}">${esc(v.log.lines.join("\n") || "Nothing is written there yet.")}</pre>`
    : "";
  return `${back}${headHtml(v, s, versions)}
<h2>Versions</h2>${part(v.versions, (x) => versionsHtml(v, x))}
<h2>Log</h2><div class="ws-acts">${button("log", v.log ? "Read it again" : "Show what the website says", { quiet: true })}</div>${v.log ? `<p class="ws-q">${esc(v.log.title)}</p>${log}` : ""}
<h2>Your own domain</h2>${part(v.domains, (x) => domainsHtml(v, x))}
${databaseHtml(v, s)}
<h2>Settings the website reads</h2>${part(v.env, (x) => envHtml(v, x))}
<h2>Who can open it</h2>${accessHtml(v, s)}`;
}
