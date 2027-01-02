// The Space's own GitHub app, on the Integrations page, for an admin: create one through GitHub, see that its keys are in the Vault, see where it is installed, and allow new permissions.
// Typing in an app that already exists, and forgetting one, are on the sign-in rules (signin-providers.ts). Only a github.com address is ever opened or posted to.
import { esc as E } from "./esc.ts";
import { captureGithubReturn, takeManifestReturn } from "./github-return.ts";
import { refused } from "./refused.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface App { id: number; slug: string; name: string }
interface Install { id: number; account: string; repositorySelection: "all" | "selected" }
interface State { installed: boolean; ready: boolean; acceptUrl?: string | null; orgAcceptUrl?: string | null }

const WEB = "https://github.com/";
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const passing = (cap: string) => ({ cap, input: (i: unknown) => obj(i) });

export const mapsGithubApp: Maps = {
  get: { "ghapp.sign": passing("members.sign_in_github.get"), "ghapp.app": passing("github.app.get"), "ghapp.installs": passing("github.installations.list"), "ghapp.ci": passing("ci.settings.get") },
  act: { "ghapp.create": { cap: "github.app.create_manifest" }, "ghapp.complete": { cap: "github.app.complete" } },
};

const open = (url: string): void => {
  if (url.startsWith(WEB)) (globalThis as { open?: (u: string, t: string, f: string) => unknown }).open?.(url, "_blank", "noopener,noreferrer");
};

/** GitHub takes the description of a new app as a form post, and then asks the person to confirm it. */
function post(out: { manifest: unknown; postUrl: string }): boolean {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.body || !out.postUrl.startsWith(WEB)) return false;
  const form = doc.createElement("form");
  form.method = "post";
  form.action = out.postUrl;
  const field = doc.createElement("input");
  field.type = "hidden";
  field.name = "manifest";
  field.value = JSON.stringify(out.manifest);
  form.appendChild(field);
  doc.body.appendChild(form);
  form.submit();
  return true;
}

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let admin = false, busy = false, note = "", org = "";
  let source: "env" | "space" | "none" | "" = "";
  let app: App | null = null, installs: Install[] | null = null, state: State | null = null;
  captureGithubReturn();

  async function load(): Promise<void> {
    const soft = (q: string) => ask(q, {}).catch(() => null);
    const me = await soft("settings.whoami");
    admin = ((me?.permissions ?? []) as string[]).includes("connectors.manage");
    if (!admin) { redraw(); return; }
    const back = takeManifestReturn();
    if (back) {
      busy = true; redraw();
      // The state GitHub sent back is the key: the same return can not make a second app.
      try { await act("ghapp.complete", { ...back, idempotencyKey: back.state }); note = "Your GitHub app is ready."; }
      catch (e) { note = refused("The GitHub app was not created.", e); }
      busy = false;
    }
    await read();
  }

  async function read(): Promise<void> {
    const soft = (q: string) => ask(q, {}).catch(() => null);
    const [s, ci] = await Promise.all([soft("ghapp.sign"), soft("ghapp.ci")]);
    source = s?.github?.source ?? "";
    state = (ci?.githubApp ?? null) as State | null;
    // A Space with no app of its own has no key to ask GitHub with, so neither read is sent.
    const own = source === "space" || Boolean(s?.github?.clientId);
    app = own ? ((await soft("ghapp.app")) as App | null) : null;
    installs = app ? ((((await soft("ghapp.installs")) as { installations?: Install[] } | null)?.installations ?? null)) : null;
    redraw();
  }

  async function create(): Promise<void> {
    const name = org.trim();
    if (!name) { note = "Write the GitHub organisation first."; redraw(); return; }
    if (busy) return;
    busy = true; note = ""; redraw();
    try {
      const out = (await act("ghapp.create", { org: name })) as unknown as { manifest: unknown; postUrl: string };
      note = post(out) ? "Confirm the app on GitHub. You come back here." : "GitHub could not be opened.";
    } catch (e) { note = refused("The GitHub app was not created.", e); }
    busy = false;
    redraw();
  }

  function installed(): string {
    if (!app) return "";
    const add = `${WEB}apps/${encodeURIComponent(app.slug)}/installations/new`;
    if (installs === null) return L(`Where it is installed could not be read. ${pw("Check again", "ghapp-again", "", "q")}`);
    const rows = installs.map((i) => L(`${E(i.account)}: ${i.repositorySelection === "all" ? "all repositories" : "selected repositories"}. ${pw("Change on GitHub", "ghapp-change", `data-id="${i.id}"`, "q")}`)).join("");
    const none = installs.length ? "" : L("Not installed yet. Install it on your GitHub organisation, so agents and test runs can reach its repositories.", "g");
    return rows + none + L(`${pw(installs.length ? "Install on another organisation" : "Install", "ghapp-install", `data-id="${E(add)}"`, "q")} ${pw("Check again", "ghapp-again", "", "q")}`);
  }

  function accept(): string {
    const url = state?.installed && !state.ready ? (state.acceptUrl ?? state.orgAcceptUrl) : null;
    if (!url?.startsWith(WEB)) return "";
    return L(`GitHub needs you to allow new permissions. Until then, test runs stay on GitHub's own computers. ${btn("Allow on GitHub", "ghapp-accept", `data-id="${E(url)}"`, "pri")}`);
  }

  return {
    load,
    html() {
      if (!admin || !source) return "";
      let out = `<p class="vs-sub">The Space's GitHub app</p>${accept()}`;
      if (app) out += L(`${E(app.name)} is this Space's app. Its keys are in the Vault.`) + installed();
      else if (source === "env") out += L("The server's settings name the GitHub app.", "g");
      else if (source === "space") out += L("An app you already made is saved. Change or forget it under sign-in rules.", "g");
      else out += L("Members use the Vyre GitHub app, and you need to do nothing. Make your own if your GitHub organisation asks for it, or you want your name on its permission screen.", "g") +
        L(`${inp("ghapp-org", "GitHub organisation", org)} ${btn("Create one for us", "ghapp-create", "", "pri")}`);
      return out + (busy ? L("Working.", "g") : "") + (note ? L(E(note)) : "");
    },
    press(name, id) {
      if (name === "create") void create();
      else if (name === "again") { note = ""; void read(); }
      else if (name === "install" || name === "accept") open(id);
      else if (name === "change") open(`${WEB}settings/installations/${Number(id)}`);
    },
    input(key, value) { if (key === "org") org = value; },
  };
}

export const partGithubApp: OwnDef = { page: "integrations", prefix: "ghapp", make };
