// The GitHub app and single sign-on (Google, Microsoft), drawn under the sign-in rules (signin-rules.ts). A secret typed here is held only until it is saved:
// it is never drawn back (the field is a password field), never put in a note, and goes only to the server's own place for it.
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import { safeHttps } from "./signin-say.ts";
import type { Maps, Part } from "./own-parts.ts";

interface Github { callbackUrl: string; clientId?: string; createUrl: string; secretSet: boolean; source: "env" | "space" | "none" }
export interface Sso { key: string; title: string; issuer: string; clientId: string; clientSecretHandle: string; enabled: boolean; domainHint?: string }
type Kind = "google" | "microsoft";

const KINDS: readonly (readonly [Kind, string])[] = [["google", "Google"], ["microsoft", "Microsoft"]];
const GOOGLE_ISSUER = "https://accounts.google.com";
const TENANT = /^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const SECRET_NAME: Record<Kind, string> = { google: "Sso_Google_Secret", microsoft: "Sso_Microsoft_Secret" };

export const mapsProviders: { get: NonNullable<Maps["get"]>; act: NonNullable<Maps["act"]> } = {
  get: {
    "srules.github": { cap: "members.sign_in_github.get", input: () => ({}) },
    "srules.sso": { cap: "members.sso.list", input: () => ({}) },
    "srules.vault-items": { cap: "vault.items.list" },
    "srules.vault-folders": { cap: "vault.folders.list" },
  },
  act: {
    "srules.github-set": { cap: "members.sign_in_github.set" },
    "srules.github-clear": { cap: "members.sign_in_github.clear" },
    "srules.sso-set": { cap: "members.sso.set" },
    "srules.sso-test": { cap: "members.sso.test" },
    "srules.sso-remove": { cap: "members.sso.remove" },
    "srules.folder-make": { cap: "vault.folders.create" },
    "srules.item-put": { cap: "vault.item.put" },
    "srules.item-update": { cap: "vault.item.update" },
    "srules.label": { cap: "access.labels.set" },
  },
};

/** Puts the client secret in the Vault as a restricted, Space-only item and gives its handle. A list that cannot be read stops it, so nothing is made twice. */
async function keepSecret(c: Part, kind: Kind, value: string): Promise<string> {
  const name = SECRET_NAME[kind];
  const restrict = (type: "vault_item" | "vault_folder", id: string) => c.act("srules.label", { resource: { type, id }, label: "restricted" });
  const listed = await c.ask("srules.vault-items", { q: name });
  if (!listed?.items) throw new Error("vault");
  const found = listed.items.find((i: { name: string }) => i.name === name);
  if (found) {
    await restrict("vault_item", found.id);
    if (found.folderId) await restrict("vault_folder", found.folderId);
    await c.act("srules.item-update", { itemId: found.id, fieldsSet: [{ key: "client_secret", value, secret: true }], spaceOnly: true, idempotencyKey: c.nonce() });
    return found.handle;
  }
  const folders = await c.ask("srules.vault-folders", { scope: "shared" });
  if (!folders?.folders) throw new Error("vault");
  let folder = folders.folders.find((f: { name: string }) => f.name === "Sign-in");
  if (!folder) folder = (await c.act("srules.folder-make", { name: "Sign-in", scope: "shared", idempotencyKey: c.nonce() }))?.folder;
  const folderId: string = folder?.folderId ?? folder?.id;
  if (!folderId) throw new Error("vault");
  await restrict("vault_folder", folderId);
  const put = await c.act("srules.item-put", { folderId, name, kind: "other", fields: [{ key: "client_secret", value, secret: true }], spaceOnly: true, idempotencyKey: c.nonce() });
  await restrict("vault_item", put.item.id);
  return put.item.handle;
}

export function makeProviders(c: Part) {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let github: Github | null = null, sso: Sso[] | null = null, busy = false, note = "";
  let gh = { id: "", secret: "" };
  const blank = () => ({ kind: "" as Kind | "", id: "", secret: "", domain: "", tenant: "", on: true });
  let f = blank();
  let confirm: { text: string; yes: string; go(): Promise<void> } | null = null;
  const tested: Partial<Record<Kind, string>> = {};

  async function readBoth(): Promise<void> {
    const [g, s] = await Promise.all([ask("srules.github"), ask("srules.sso")]);
    github = g?.github ?? null;
    sso = s?.providers ?? null;
  }

  async function load(): Promise<void> {
    await readBoth();
    gh = { id: github?.clientId ?? "", secret: "" }; f = blank(); confirm = null;
  }

  /** `secret` is taken out of a refusal, should the server ever say it back. */
  async function run(failed: string, secret: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; confirm = null; redraw();
    try { await go(); } catch (e) {
      note = refused(failed, e);
      if (secret) note = note.replaceAll(secret, "");
      await readBoth();
    }
    busy = false; redraw();
  }

  const field = (label: string, key: string, placeholder: string, value: string, type?: string) => L(`${label}: ${inp(key, placeholder, value, type)}`);
  const secretField = (key: string, typed: string, saved: boolean) =>
    field("Client secret", key, typed ? "Typed, not shown" : saved ? "Saved; type to replace" : "Paste it here", "", "password");

  function githubHtml(): string {
    let h = `<p class="vs-sub">GitHub app</p>`;
    if (!github) return h + L("The GitHub app settings could not be loaded.", "g");
    h += L(`Client ID: ${github.clientId ? E(github.clientId) : "not set"}. Client secret: ${github.secretSet ? "set, kept in the Vault" : "not set"}.`);
    h += L(`Return link: ${E(github.callbackUrl)}`, "g");
    if (github.source === "env") return h + L("The server's environment sets the GitHub app and takes priority over what is saved here.", "g");
    const url = safeHttps(github.createUrl);
    h += L(`${url ? `<a href="${E(url)}" target="_blank" rel="noopener noreferrer">Create the GitHub app</a>. ` : ""}Register this callback at GitHub, then paste the Client ID and a new secret.`, "g");
    h += field("Client ID", "rule-gh-id", "Client ID", gh.id) + secretField("rule-gh-secret", gh.secret, github.secretSet);
    h += L(`${btn("Save GitHub app", "rule-gh-save")}${github.source === "space" ? ` ${pw("Forget the GitHub app", "rule-gh-forget", "", "q")}` : ""}`);
    return h;
  }

  function saveGithub(): void {
    const clientId = gh.id.trim(), secret = gh.secret.trim();
    if (!clientId || (!secret && !github?.secretSet)) { note = "Paste the Client ID and a secret."; return; }
    void run("The GitHub app was not saved.", secret, async () => {
      await act("srules.github-set", { clientId, ...(secret ? { clientSecret: secret } : {}) });
      gh.secret = "";
      await readBoth();
      note = github?.clientId === clientId && github.secretSet ? "GitHub app saved." : "The saved GitHub app does not match what you typed. Check it above.";
    });
  }

  function forgetGithub(): void {
    confirm = {
      text: "Forget the GitHub app? Its Client ID and secret are removed and GitHub sign-in stops working until a new app is saved.",
      yes: "Forget",
      go: () => run("The GitHub app was not forgotten.", "", async () => {
        await act("srules.github-clear", {});
        await readBoth();
        gh = { id: github?.clientId ?? "", secret: "" };
        note = "GitHub app forgotten.";
      }),
    };
  }

  const redirect = (kind: Kind): string => (github ? `${github.callbackUrl.replace(/\/auth\/github\/callback$/, "")}/auth/sso/${kind}/callback` : "");

  function form(kind: Kind, title: string, has: boolean): string {
    let h = L(`Register this redirect URL in your ${title} app, then paste its Client ID and a secret.`, "g");
    if (github) h += L(E(redirect(kind)), "g");
    h += field("Client ID", "rule-sso-id", "Client ID", f.id) + secretField("rule-sso-secret", f.secret, has);
    h += field("Firm's domain", "rule-sso-domain", "firm.com", f.domain);
    if (kind === "microsoft") h += field("Tenant ID (a GUID from Azure, Overview)", "rule-sso-tenant", "00000000-0000-0000-0000-000000000000", f.tenant);
    h += L(`Sign-in with ${title}: ${pw(f.on ? "On" : "Off", "rule-sso-on", `aria-pressed="${f.on}"`)}`);
    h += L(`${btn(`Save ${title}`, "rule-sso-save", "", "pri")} ${pw("Cancel", "rule-sso-cancel", "", "q")}`);
    return `<div class="vs-d">${h}</div>`;
  }

  function ssoHtml(): string {
    let h = `<p class="vs-sub">Single sign-on</p>`;
    if (!sso) return h + L("The single sign-on settings could not be loaded.", "g");
    for (const [kind, title] of KINDS) {
      const p = sso.find((x) => x.key === kind), open = f.kind === kind;
      const state = !p ? "not set up" : p.enabled ? `on${p.domainHint ? ` for ${E(p.domainHint)}` : ""}` : "set up, turned off";
      const words = open ? "" : ` ${pw(p ? `Change ${title}` : `Set up ${title}`, "rule-sso-edit", `data-id="${kind}"`)}${p ? `, ${pw(`Test ${title}`, "rule-sso-test", `data-id="${kind}"`, "q")}, ${pw(`Remove ${title}`, "rule-sso-remove", `data-id="${kind}"`, "q")}` : ""}`;
      h += L(`${title}: ${state}.${words}`);
      if (tested[kind]) h += L(E(tested[kind]), "g");
      if (open) h += form(kind, title, Boolean(p?.clientSecretHandle));
    }
    return h;
  }

  function edit(kind: Kind): void {
    const p = sso?.find((x) => x.key === kind);
    f = { ...blank(), kind, id: p?.clientId ?? "", domain: p?.domainHint ?? "", tenant: TENANT.exec(p?.issuer ?? "")?.[1] ?? "", on: p?.enabled ?? true };
    note = ""; confirm = null;
  }

  function save(): void {
    const kind = f.kind;
    if (!kind) return;
    const title = KINDS.find(([k]) => k === kind)![1];
    const had = sso?.find((x) => x.key === kind)?.clientSecretHandle ?? "";
    const clientId = f.id.trim(), secret = f.secret.trim(), domainHint = f.domain.trim(), tenant = f.tenant.trim(), enabled = f.on;
    if (!clientId) note = "Paste the app's Client ID.";
    else if (!secret && !had) note = "Paste the Client secret too; it is kept in the Vault and not shown again.";
    else if (!DOMAIN.test(domainHint)) note = "Name the firm's domain, for example firm.com. Without it nobody can sign in.";
    else if (kind === "microsoft" && !GUID.test(tenant)) note = "Microsoft sign-in needs the Tenant ID, a GUID. In the Azure portal open Microsoft Entra ID, then Overview, and copy the Tenant ID. Names like common or organizations and domain names are not accepted.";
    else {
      const issuer = kind === "google" ? GOOGLE_ISSUER : `https://login.microsoftonline.com/${tenant.toLowerCase()}/v2.0`;
      void run(`${title} sign-in was not saved.`, secret, async () => {
        const clientSecretHandle = secret ? await keepSecret(c, kind, secret) : had;
        const provider: Sso = { key: kind, title, issuer, clientId, clientSecretHandle, enabled, domainHint };
        await act("srules.sso-set", { provider });
        f = blank(); delete tested[kind];
        await readBoth();
        const now = sso?.find((x) => x.key === kind);
        const ok = now && now.clientId === clientId && now.issuer === issuer && now.enabled === enabled && now.domainHint === domainHint && now.clientSecretHandle === clientSecretHandle;
        note = ok ? `${title} sign-in saved.` : `The saved ${title} sign-in does not match what you typed. Check it above.`;
      });
    }
  }

  async function test(kind: Kind): Promise<void> {
    tested[kind] = "Testing."; redraw();
    try {
      const r = await act("srules.sso-test", { key: kind });
      tested[kind] = r?.ok === true ? `The test passed. ${r.detail ?? ""}`.trim() : r?.detail || "The test did not pass.";
    } catch (e) { tested[kind] = refused("Could not run the test.", e); }
    redraw();
  }

  function remove(kind: Kind): void {
    const title = KINDS.find(([k]) => k === kind)![1];
    confirm = {
      text: `Remove ${title} sign-in? People can no longer sign in with ${title} until it is set up again.`,
      yes: "Remove",
      go: () => run(`${title} sign-in was not removed.`, "", async () => {
        await act("srules.sso-remove", { key: kind });
        delete tested[kind];
        await readBoth();
        note = sso?.some((x) => x.key === kind) ? `${title} sign-in is still listed. Check it above.` : `${title} sign-in removed.`;
      }),
    };
  }

  function html(): string {
    const asked = confirm ? `<div class="vs-d">${L(E(confirm.text))}${L(`${btn(confirm.yes, "rule-gh-yes", "", "pri")} ${pw("Back", "rule-gh-no", "", "q")}`)}</div>` : "";
    return `${githubHtml()}${ssoHtml()}${asked}${busy ? L("Working.", "g") : ""}${note ? L(E(note)) : ""}`;
  }

  /** Names start "gh-" or "sso-". */
  function press(name: string, id: string): void {
    if (busy) return;
    const kind = KINDS.find(([k]) => k === id)?.[0];
    if (name === "gh-save") saveGithub();
    else if (name === "gh-forget") forgetGithub();
    else if (name === "gh-yes") void confirm?.go();
    else if (name === "gh-no") confirm = null;
    else if (name === "sso-edit" && kind) edit(kind);
    else if (name === "sso-cancel") { f = blank(); note = ""; }
    else if (name === "sso-on") f.on = !f.on;
    else if (name === "sso-save") save();
    else if (name === "sso-test" && kind) void test(kind);
    else if (name === "sso-remove" && kind) remove(kind);
    redraw();
  }

  function input(key: string, value: string): void {
    if (key === "gh-id") gh.id = value;
    else if (key === "gh-secret") gh.secret = value;
    else if (key === "sso-id") f.id = value;
    else if (key === "sso-secret") f.secret = value;
    else if (key === "sso-domain") f.domain = value;
    else if (key === "sso-tenant") f.tenant = value;
  }

  return { load, html, press, input };
}
