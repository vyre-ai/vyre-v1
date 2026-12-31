// GitHub on a real company's Settings (the prototype's GitHub page): connect it, see the account and where Vyre can work, choose what agents may do, disconnect.
// Each person connects their own (github.me.*). Accounts are drawn from a list, because one person will have several; the server answers one today.
// Every name from GitHub is escaped where it is put in, and only a github.com address is ever opened.
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import { captureGithubReturn, takeGithubReturn } from "./github-return.ts";
import type { GithubReturn } from "./github-return.ts";

type Mode = "always" | "ask" | "never";
interface Account { login: string; source: string; needsReconnect: boolean }
interface Status { connected: boolean; login?: string; source?: string; needsReconnect?: boolean }
interface Own { available: boolean; on: boolean; login?: string; found?: string; why?: string }
interface Org { login: string; install: "all" | "selected" | "none"; url: string | null }
interface Reach { orgs: Org[]; repos: { repo: string }[] }
interface Use { consumer: string; repo: string; action: string; at: number }

export interface GithubTools {
  get(name: string): Promise<unknown>;
  act(name: string, input: unknown): Promise<unknown>;
  redraw(): void;
  space(): string;
  fmtAt(at: number): string;
  L(html: string, cls?: string): string;
  pw(text: string, a: string, attrs?: string, cls?: string): string;
  btn(label: string, a: string, attrs?: string, cls?: string): string;
  row(o: { lead?: string; t: string; s?: string; r?: string }): string;
  list(rows: string[]): string;
  sec(title: string, body: string, note: string): string;
  menu(id: string, items: string[], cur: string, act: string): string;
}

const MODES: [Mode, string][] = [["always", "Always"], ["ask", "Ask me first"], ["never", "Never"]];
const USES: [string, string, string][] = [
  ["read", "Read code", "Clone, browse and search your repos"],
  ["push_branch", "Push branches", "Write to branches that are not main"],
  ["push_default", "Push to main", "Write straight to the main branch"],
  ["open_pr", "Open pull requests", "From your branches"],
  ["comment", "Comment", "On issues and pull requests"],
  ["merge", "Merge", "Merge a pull request"],
];
const CONSUMERS: Record<string, string> = { crews: "Crews", ci: "CI", sessions: "Claude Code and Codex sessions", linked: "The Linked tab", "linked-tab": "The Linked tab", agent: "Agents", git: "Git in sessions" };
/** What git itself does: all that the sign-in of the computer is used for. */
const GIT_USES: ReadonlySet<string> = new Set(["read", "push_branch", "push_default"]);
const SHOWN = 8;

const onGithub = (url: unknown): string => (typeof url === "string" && url.startsWith("https://github.com/") ? url : "");
const plural = (n: number): string => (n === 1 ? "1 repo" : `${n} repos`);

interface Win {
  location?: { origin?: string; assign?(url: string): void };
  open?(url: string, target: string, features: string): void;
  addEventListener?(type: string, fn: () => void, o: { once: boolean }): void;
}
const win = (): Win => globalThis as unknown as Win;

export function makeGithub(c: GithubTools) {
  let view: "unread" | "loading" | "failed" | "unset" | "off" | "on" = "unread";
  let failed = "", note = "", busy: "" | "connect" | "off" | "own" = "", confirm = false;
  let accounts: Account[] = [];
  let own: Own | null = null, found = "";
  let source = "";
  let reach: Reach | null = null, reachFailed = "";
  let policy: Record<string, Mode> | null = null, policyFailed = "";
  let uses: Use[] = [];
  const all = new Set<string>();
  captureGithubReturn();

  const appName = (s: string): string => (s === "space" ? `${E(c.space())}’s GitHub app` : "the Vyre GitHub app");

  async function finish(back: GithubReturn): Promise<void> {
    if (back.denied) { note = "GitHub was not connected. You cancelled it on GitHub."; return; }
    busy = "connect";
    try { await c.act("settings.github-complete", { code: back.code, state: back.state }); }
    catch (e) { note = refused("GitHub was not connected.", e); }
    busy = "";
  }

  async function load(): Promise<void> {
    if (view === "unread" || view === "failed") view = "loading";
    const back = takeGithubReturn();
    if (back) await finish(back);
    try {
      const s = (await c.get("settings.github")) as Status | null | undefined;
      if (!s || typeof s.connected !== "boolean") throw new Error("no answer");
      source = s.source ?? "";
      accounts = s.connected && s.login ? [{ login: s.login, source, needsReconnect: s.needsReconnect === true }] : [];
      view = accounts.length ? "on" : source ? "off" : "unset";
    } catch (e) {
      const unset = /not set up/i.test(String((e as { sentence?: unknown }).sentence ?? ""));
      view = unset ? "unset" : "failed";
      failed = refused("Your GitHub connection could not be read.", e);
    }
    // A server that can not answer this has no such sign-in to offer.
    own = view === "off" || view === "unset" ? ((await c.get("settings.github-own").catch(() => null)) as Own | null) : null;
    if (own?.on) await details(false);
    if (view === "on" && !accounts.some((a) => a.needsReconnect)) await details(true);
    c.redraw();
  }

  /** Whose sign-in is on this computer? Looked at only after this press. */
  async function lookOwn(): Promise<void> {
    if (busy) return;
    busy = "own"; note = ""; found = ""; c.redraw();
    try {
      const got = (await c.act("settings.github-own-look", {})) as Own | null;
      if (got?.found) found = got.found;
      else note = got?.why === "none" ? "Git on this computer has no GitHub sign-in. Connect GitHub instead." : "GitHub did not say whose sign-in this computer has. Try again in a moment.";
    } catch (e) { note = refused("The sign-in on this computer could not be read.", e); }
    busy = ""; c.redraw();
  }

  async function setOwn(login?: string): Promise<void> {
    if (busy) return;
    busy = "own"; note = ""; found = ""; c.redraw();
    try { await c.act("settings.github-own-set", login ? { login } : {}); }
    catch (e) { note = refused("Not changed.", e); }
    busy = "";
    await load();
  }

  async function details(connected: boolean): Promise<void> {
    reachFailed = ""; policyFailed = "";
    const [r, p, u] = await Promise.allSettled([connected ? c.get("settings.github-reach") : null, c.get("settings.github-policy"), c.get("settings.github-usage")]);
    const got = r.status === "fulfilled" ? (r.value as Reach | null | undefined) : null;
    reach = got && Array.isArray(got.orgs) ? got : null;
    if (r.status === "rejected" && (r.reason as { code?: unknown }).code === "provider.auth_failed") accounts = accounts.map((a) => ({ ...a, needsReconnect: true }));
    else if (!reach && connected) reachFailed = refused("Where Vyre can work could not be read.", r.status === "rejected" ? r.reason : null);
    policy = p.status === "fulfilled" ? ((p.value as { policy?: Record<string, Mode> } | null | undefined)?.policy ?? null) : null;
    if (!policy) policyFailed = refused("What agents may do could not be read.", p.status === "rejected" ? p.reason : null);
    uses = u.status === "fulfilled" ? ((u.value as { uses?: Use[] } | null | undefined)?.uses ?? []) : [];
  }

  async function connect(): Promise<void> {
    if (busy) return;
    busy = "connect"; note = ""; c.redraw();
    try {
      const origin = win().location?.origin ?? "";
      const got = (await c.act("settings.github-connect", { return: `${origin}/v2/w/settings?start=page%3Dintegrations` })) as { authUrl?: string } | null | undefined;
      const url = onGithub(got?.authUrl);
      if (!url) throw new Error("no address");
      // Back from GitHub without finishing can show this same page again, so the button must work again then.
      win().addEventListener?.("pageshow", () => { busy = ""; c.redraw(); }, { once: true });
      win().location?.assign?.(url);
    } catch (e) {
      busy = ""; note = refused("GitHub was not connected.", e); c.redraw();
    }
  }

  async function disconnect(): Promise<void> {
    confirm = false; busy = "off"; note = ""; c.redraw();
    try { await c.act("settings.github-disconnect", {}); }
    catch (e) { note = refused("GitHub was not disconnected.", e); }
    busy = "";
    await load();
  }

  async function choose(action: string, label: string): Promise<void> {
    const mode = MODES.find(([, l]) => l === label)?.[0];
    const was = policy?.[action];
    if (!policy || !mode || !was || mode === was) return;
    policy = { ...policy, [action]: mode }; note = ""; c.redraw();
    try { await c.act("settings.github-policy-set", { policy: { [action]: mode } }); }
    catch (e) { policy = { ...policy, [action]: was }; note = refused("Not saved.", e); c.redraw(); }
  }

  /** GitHub's own page, in a new tab. What was changed there is read again when the person comes back. */
  function goTo(url: string): void {
    if (!url) return;
    win().addEventListener?.("focus", () => void load(), { once: true });
    win().open?.(url, "_blank", "noopener");
  }

  function press(name: string, id: string, value: string): void {
    if (name === "connect") void connect();
    else if (name === "again") { view = "unread"; note = ""; void load(); c.redraw(); }
    else if (name === "off") { confirm = true; c.redraw(); }
    else if (name === "offx") { confirm = false; c.redraw(); }
    else if (name === "offgo") void disconnect();
    else if (name === "own") void lookOwn();
    else if (name === "ownyes") void setOwn(found);
    else if (name === "ownx") { found = ""; c.redraw(); }
    else if (name === "ownoff") void setOwn();
    else if (name === "mode") void choose(id.replace(/^gh-/, ""), value);
    else if (name === "org") goTo(onGithub(reach?.orgs[Number(id)]?.url));
    else if (name === "more") { all.add(id); c.redraw(); }
  }

  const connectButton = (label: string): string => (busy === "connect" ? c.btn("Connecting…", "gh-connect", "disabled", "pri") : c.btn(label, "gh-connect", "", "pri"));
  const said = (): string => (note ? `<p class="vs-l" role="status">${E(note)}</p>` : "");
  const offer = (): string => `<div class="vs-gh-empty"><b>Connect GitHub once</b><p>Connect GitHub once. Vyre uses it to sign you in, and agents use it for your repos.</p>${connectButton("Connect GitHub")}<span>Uses ${appName(source)}</span></div>${said()}${ownOffer()}<p class="vg-note">You can disconnect any time. Your password keeps working either way.</p>`;

  const ownOffer = (): string => {
    if (!own?.available || own.on) return "";
    if (found) return `<div class="vs-d">${c.L(`This computer is signed in to GitHub as <code class="vs-code">@${E(found)}</code>. Let git in your chats use it? It reaches every repo of that account. Agents never see the sign-in.`)}${c.L(`${c.btn("Use it", "gh-ownyes", "", "pri")} ${c.pw("Cancel", "gh-ownx", "", "q")}`)}</div>`;
    return c.L(busy === "own" ? c.pw("Looking…", "gh-own", "disabled", "q") : c.pw("Use the sign-in on this computer", "gh-own", "", "q"));
  };

  function ownPage(): string {
    const login = own?.login ?? "";
    const row = c.row({
      lead: `<span class="vs-gh-av" aria-hidden="true">${E(login.charAt(0).toUpperCase())}</span>`,
      t: `<code class="vs-code">@${E(login)}</code>`,
      s: "The sign-in on this computer · for git",
      r: busy === "own" ? c.btn("Stopping…", "gh-ownoff", "disabled", "plain") : c.btn("Stop using it", "gh-ownoff", "", "plain"),
    });
    const more = view === "off" ? c.L(`For pull requests and comments, connect GitHub too. ${connectButton("Connect GitHub")}`) : "";
    return `<p class="vs-sub">GitHub</p>${said()}${c.sec("Account", c.list([row]) + more, "")}${policySec(GIT_USES)}${usedSec()}`;
  }

  function accountRows(): string {
    const rows = accounts.map((a) => c.row({
      lead: `<span class="vs-gh-av" aria-hidden="true">${E(a.login.charAt(0).toUpperCase())}</span>`,
      t: `<code class="vs-code">@${E(a.login)}</code>`,
      s: `Signs you in to Vyre · through ${appName(a.source)}`,
      r: busy === "off" ? c.btn("Disconnecting…", "gh-off", "disabled", "plain") : c.btn("Disconnect", "gh-off", "", "plain"),
    }));
    const ask = confirm ? `<div class="vs-d">${c.L("Disconnect GitHub? Agents, CI and the Linked tab stop using your repos. Your password keeps working.")}${c.L(`${c.btn("Disconnect", "gh-offgo", "", "danger")} ${c.pw("Cancel", "gh-offx", "", "q")}`)}</div>` : "";
    return c.sec("Account", c.list(rows) + ask, "");
  }

  function orgRow(o: Org, i: number, repos: { repo: string }[]): string {
    const names = repos.filter((r) => r.repo.toLowerCase().startsWith(`${o.login.toLowerCase()}/`)).map((r) => r.repo.slice(o.login.length + 1));
    const url = onGithub(o.url);
    let sub: string;
    if (o.install === "none") sub = url ? "Not installed" : `Not installed. Ask the owner of ${E(o.login)} to install the app.`;
    else {
      const shown = all.has(o.login) ? names : names.slice(0, SHOWN);
      const rest = names.length - shown.length;
      const count = o.install === "all" ? (names.length ? `all ${plural(names.length)}` : "all repos") : plural(names.length);
      sub = count + (shown.length ? `: ${E(shown.join(", "))}` : "") + (rest ? ` ${c.pw(`and ${rest} more`, "gh-more", `data-id="${E(o.login)}"`, "q")}` : "");
    }
    const r = url ? c.btn(o.install === "none" ? "Install" : "Change", "gh-org", `data-id="${i}"`, o.install === "none" ? "" : "plain") : "";
    return c.row({ t: `<code class="vs-code">${E(o.login)}</code>`, s: sub, r });
  }

  function reachSec(): string {
    if (!reach) return c.sec("Where Vyre can work", c.L(`${E(reachFailed)} ${c.pw("Try again", "gh-again")}.`), "");
    const repos = reach.repos ?? [];
    const body = reach.orgs.length ? c.list(reach.orgs.map((o, i) => orgRow(o, i, repos))) : c.L("No organisations yet. Install Vyre on your account or an organisation on GitHub, then it shows here.", "g");
    return c.sec("Where Vyre can work", body, "Install and Change open GitHub’s own page. Vyre only sees the repos you pick there.");
  }

  function policySec(only?: ReadonlySet<string>): string {
    if (!policy) return c.sec("What agents may do", c.L(`${E(policyFailed)} ${c.pw("Try again", "gh-again")}.`), "");
    const now = policy;
    const rows = USES.filter(([id]) => !only || only.has(id)).map(([id, t, s]) => c.row({ t, s, r: c.menu(`gh-${id}`, MODES.map(([, l]) => l), MODES.find(([m]) => m === now[id])?.[1] ?? "Ask me first", "gh-mode") }));
    return c.sec("What agents may do", c.list(rows), "Ask me first puts the action in front of you as a held card. Never means agents cannot do it at all.");
  }

  function usedSec(): string {
    const rows = uses.map((u) => {
      const who = u.consumer.split(/[.:]/)[0]!;
      return c.row({ t: E(CONSUMERS[who] ?? u.consumer), s: `${E(USES.find(([id]) => id === u.action)?.[1] ?? u.action)} · ${E(u.repo)}`, r: E(c.fmtAt(u.at)) });
    });
    return c.sec("Used by", rows.length ? c.list(rows) : c.L("Nothing yet. Crews, CI, sessions and the Linked tab show here once they use your GitHub.", "g"), "");
  }

  function body(): string {
    if (view === "unread" || view === "loading") return c.L(busy === "connect" ? "Connecting GitHub…" : "Reading your GitHub connection…", "g");
    if (view === "failed") return c.L(`${E(failed)} ${c.pw("Try again", "gh-again")}.`);
    if (own?.on) return ownPage();
    if (view === "unset") return own?.available ? `<p class="vs-sub">GitHub</p>${ownOffer()}${said()}` : c.L("GitHub is not set up on this Space.", "g");
    if (view === "off") return offer();
    const stale = accounts.some((a) => a.needsReconnect);
    const head = `<p class="vs-sub">GitHub</p>${said()}`;
    if (!stale) return head + accountRows() + reachSec() + policySec() + usedSec();
    const again = c.list([c.row({ t: "Reconnect GitHub once", s: "GitHub stopped accepting the connection. Your repos and permissions stay as they are.", r: connectButton("Reconnect") })]);
    return head + again + accountRows();
  }

  return {
    html(): string {
      if (view === "unread") void load();
      return `<div class="vs-gh">${body()}</div>`;
    },
    press,
  };
}
