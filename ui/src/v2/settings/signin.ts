// Sign-in on the Security page: password, recovery code, authenticator app, passkeys, the Space's sign-in rules and the Google and Microsoft sign-in apps.
// A secret typed here lives only until the press that uses it, or until the page is drawn again (a redraw blanks the field, so it is blanked here too).
// Secrets go through act() only, which keeps no input; never through ask(), and never into a note.
import { loadCryptoKeys } from "../../../../client/src/crypto/load.ts";
import { esc as E } from "./esc.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";

const none = (): unknown => ({});
export const mapsSignin: Maps = {
  get: {
    "mysignin.security": { cap: "identity.security.get", input: none },
    "mysignin.options": { cap: "identity.sign_in_options", input: none },
    "mysignin.space": { cap: "spaces.switcher", input: none },
    "mysignin.keys": { cap: "identity.keys_get", input: none },
    "mysignin.google": { cap: "google.user.app_status", input: none },
    "mysignin.microsoft": { cap: "ms.user.app_status", input: none },
    "mysignin.folders": { cap: "vault.folders.list" },
  },
  act: {
    "mysignin.password": { cap: "identity.change_password" },
    "mysignin.recovery": { cap: "identity.recovery_save" },
    "mysignin.totp-begin": { cap: "identity.totp_begin" },
    "mysignin.totp-confirm": { cap: "identity.totp_confirm" },
    "mysignin.totp-remove": { cap: "identity.totp_remove" },
    "mysignin.folder": { cap: "vault.folders.create" },
    "mysignin.item": { cap: "vault.item.put" },
    "mysignin.google-set": { cap: "google.user.app_set" },
    "mysignin.microsoft-set": { cap: "ms.user.app_set" },
  },
};

// ---- the same steps as apps/app/src/places/settings/security.ts and apps/app/src/join/recovery-code.ts (ui may not import apps). The crypto itself is client/src/crypto.

interface Stored { personKeyByPassword: string; personKeyByRecovery?: string; publicKey: string; privateKeyWrapped: string }

async function storedKeys(c: Part): Promise<Stored> {
  const out = (await c.ask("mysignin.keys")) as { keys?: Stored } | null;
  if (!out?.keys) throw new Error("keys not read");
  return out.keys;
}

/** The same person key under a new password, wrapped here; the recovery wrap and the key pair do not change. A wrong current password throws before anything is sent. */
async function changePassword(c: Part, currentPassword: string, newPassword: string): Promise<void> {
  const keys = await storedKeys(c);
  const { rewrap } = await loadCryptoKeys();
  const wrapped = await rewrap(currentPassword, newPassword, { ...keys, personKeyByRecovery: keys.personKeyByRecovery ?? "" });
  const { personKeyByRecovery, ...rest } = wrapped;
  await c.act("mysignin.password", { currentPassword, newPassword, keys: { ...rest, ...(keys.personKeyByRecovery ? { personKeyByRecovery } : {}) } });
}

const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
/** 16 characters in four groups, from the platform's random source. */
function makeRecoveryCode(): string {
  const s = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => ALPHABET[b % ALPHABET.length]).join("");
  return [s.slice(0, 4), s.slice(4, 8), s.slice(8, 12), s.slice(12)].join("-");
}

/** A new code, the person key sealed under it here, and only the sealed wrap sent. A wrong password throws before anything is saved. */
async function newRecoveryCode(c: Part, password: string): Promise<string> {
  const keys = await storedKeys(c);
  const { rewrapRecovery } = await loadCryptoKeys();
  const code = makeRecoveryCode();
  const personKeyByRecovery = await rewrapRecovery(password, code, { ...keys, personKeyByRecovery: keys.personKeyByRecovery ?? "" });
  await c.act("mysignin.recovery", { personKeyByRecovery });
  return code;
}

// ---- the sign-in apps

const GUIDES = [
  {
    key: "google", label: "Google sign-in", item: "Google_Sign_In", idLabel: "Client id", tenant: false,
    steps: [
      ["Open Credentials in Google Cloud and make an OAuth client of type Web application.", "https://console.cloud.google.com/apis/credentials"],
      ["Add the redirect address below to it.", ""],
      ["Turn on the Gmail API for the project.", "https://console.cloud.google.com/apis/library/gmail.googleapis.com"],
      ["Publish the consent screen (Testing signs people out after 7 days).", ""],
    ],
  },
  {
    key: "microsoft", label: "Microsoft sign-in", item: "Microsoft_Sign_In", idLabel: "Application id", tenant: true,
    steps: [
      ["Open App registrations in Microsoft Entra and add a registration for any account type.", "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"],
      ["Add the redirect address below as a Web redirect.", ""],
      ["Under Certificates and secrets make a client secret.", ""],
    ],
  },
] as const;
type Guide = (typeof GUIDES)[number];
interface AppStatus { configured: boolean; clientId?: string; vaultItem?: string; redirectUri?: string }

/** The client goes into the shared Apps folder as a named item (a taken name gets the next number); answers the handle the module reads it by. */
async function fileApp(c: Part, g: Guide, id: string, secret: string, tenant: string): Promise<string> {
  const list = (await c.ask("mysignin.folders", { scope: "shared" })) as { folders?: { id: string; name: string }[] } | null;
  if (!list?.folders) throw new Error("folders not read");
  const folderId = list.folders.find((f) => f.name === "Apps")?.id
    ?? ((await c.act("mysignin.folder", { name: "Apps", scope: "shared", idempotencyKey: c.nonce() })) as { folder: { id: string } }).folder.id;
  const fields = [{ key: "client_id", value: id, secret: false }, { key: "client_secret", value: secret, secret: true }, ...(tenant ? [{ key: "tenant", value: tenant, secret: false }] : [])];
  for (let n = 1; n <= 9; n++) {
    const name = n === 1 ? g.item : `${g.item}_${n}`;
    try {
      const out = (await c.act("mysignin.item", { folderId, name, kind: "other", fields, idempotencyKey: c.nonce() })) as { item?: { handle?: string } } | undefined;
      return out?.item?.handle ?? `#${name}`;
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== "validation.duplicate") throw e;
    }
  }
  throw new Error("too many items");
}

// ---- the part

interface Security { github?: string; passkeys: string[]; passwordChangedAt: number; totp: boolean }
interface SignInOptions { secondFactorRequired: boolean; sso: { title: string }[] }
interface Space { kind: "personal" | "team"; role: string }

const PW_FAILED = "Couldn't change your password. Check the current password and try again. Your existing keys stay unchanged.";
const CODE_FAILED = "Couldn't make a new code. Check your password and try again. Your current code still works.";
const TOTP_FAILED = "Couldn't complete this change. Check your password or authenticator code. The Space may require a second factor.";

function make(c: Part) {
  let security: Security | null = null, options: SignInOptions | null = null, space: Space | null = null;
  let apps: (AppStatus | null)[] = [], read = false, busy = false, note = "";
  let open = "", code = "", saved = false, enrol: { enrolmentId: string; setupUri: string } | null = null;
  let clientId = "", tenant = "";
  const typed = { cur: "", next: "", again: "", recpw: "", offpw: "", totp: "", secret: "" };
  const forget = (): void => { for (const k of Object.keys(typed) as (keyof typeof typed)[]) typed[k] = ""; };
  const show = (what: string): void => { forget(); open = what; enrol = null; clientId = ""; tenant = ""; note = ""; };

  const mayManage = (): boolean => !!space && (space.kind === "personal" || space.role === "owner" || space.role === "admin");

  async function load(): Promise<void> {
    [security, options, space] = (await Promise.all([c.ask("mysignin.security"), c.ask("mysignin.options"), c.ask("mysignin.space")])) as [Security | null, SignInOptions | null, Space | null];
    apps = mayManage() ? ((await Promise.all(GUIDES.map((g) => c.ask(`mysignin.${g.key}`)))) as (AppStatus | null)[]) : [];
    read = true;
    c.redraw();
  }

  /** One thing at a time. A failure says what did not happen, in our own words: a server message could repeat what was typed. */
  async function run(failed: string, go: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; c.redraw();
    try { note = await go(); } catch { note = failed; }
    busy = false;
    await load();
  }

  const field = (label: string, key: string, hint: string, value = "", type = "password"): string => c.L(`${label}: ${c.inp(`sec-${key}`, hint, value, type)}`);
  const actions = (label: string, action: string): string => c.L(`${c.btn(busy ? "Working" : label, `sec-${action}`, "", "pri")} ${c.pw("Cancel", "sec-cancel", "", "q")}`);

  function passwordHtml(): string {
    const changed = security?.passwordChangedAt ? `Changed ${E(c.fmtAt(security.passwordChangedAt))}. ` : "";
    if (open !== "pw") return c.L(`Password. ${changed}${c.pw("Change password", "sec-open", 'data-id="pw"')}`);
    return c.L("Password") + field("Current password", "cur", "Current password") + field("New password (8 characters or more)", "next", "New password")
      + field("Repeat password", "again", "New password again") + actions("Save", "pwsave");
  }

  function recoveryHtml(): string {
    if (code) return c.L("Keep this code somewhere safe. It is shown only now. Your old code no longer works in this Space.")
      + c.L(`<b style="user-select:all">${E(code)}</b>`)
      + c.L(`${c.pw("Copy", "copy", `data-txt="${E(code)}" data-k="sec-code"`)} ${c.pw("Save as a file", "sec-file")} ${c.pw("I saved it", "sec-saved", `aria-pressed="${saved}"`, saved ? "on" : "q")}`)
      + c.L(c.btn("Done", "sec-done", saved ? "" : "disabled", "pri"));
    if (open !== "rec") return c.L(`Recovery code. ${c.pw("Make new code", "sec-open", 'data-id="rec"')}`);
    return c.L("Your current recovery code stops working in this Space, and a new one is shown once. If you use this account in another Space, that Space keeps the old code. Enter your password to make it.")
      + field("Password", "recpw", "Password") + actions("Make new code", "recmake");
  }

  function totpHtml(): string {
    if (!security) return "";
    if (security.totp) {
      if (open !== "totpoff") return c.L(`Authenticator app. One-time codes on your phone. ${c.pw("Remove", "sec-open", 'data-id="totpoff"')}`);
      return c.L(`Signing in will then not ask for a code.${options?.secondFactorRequired ? " This Space requires a second factor, so it may refuse." : ""} Enter your password to turn it off.`)
        + field("Current password", "offpw", "Current password") + actions("Turn off authenticator", "totpoff");
    }
    if (open !== "totpon") return c.L(`Authenticator app. Not set up. ${c.pw("Set up", "sec-open", 'data-id="totpon"')}`);
    if (!enrol) return c.L("Create a setup code, add it to your authenticator, then type a code from it to turn it on.") + actions("Create setup code", "totpbegin");
    return c.L("Add this setup address to your authenticator, then enter its six-digit code.")
      + c.L(`<span style="user-select:all;word-break:break-all">${E(enrol.setupUri)}</span>`)
      + field("Code", "totp", "000000", "", "text") + actions("Verify code", "totpconfirm");
  }

  function rulesHtml(): string {
    let h = "";
    if (security) h += c.L(`Passkeys: ${security.passkeys.length ? E(security.passkeys.join(", ")) : "none"}. Passkey sign-in is planned for a later version. Use your password and an authenticator app.`, "g");
    if (options) h += c.L(`Second factor: ${options.secondFactorRequired ? "Required" : "Not required"} by your Space's admins.${options.secondFactorRequired && security && !security.totp ? " Set up an authenticator app." : ""}`, "g");
    if (options && space?.kind === "team") h += c.L(options.sso.length ? `Single sign-on: on. Your admin signs you in with ${E(options.sso.map((s) => s.title).join(", "))}.` : "Single sign-on: off. This Space uses its own password.", "g");
    if (security) h += c.L(security.github ? `GitHub: connected as @${E(security.github)}. Manage it in Settings, Email and texts.` : "GitHub: connect it in Settings, Email and texts.", "g");
    return h;
  }

  function appsHtml(): string {
    return GUIDES.map((g, i) => {
      const st = apps[i];
      if (!st) return "";
      const state = st.configured ? `Client ${E(st.clientId ?? "")} from ${E(st.vaultItem ?? "the Vault")}` : "Not set up";
      let h = c.L(`${g.label}. ${state}. ${open === g.key ? "" : c.pw(st.configured ? "Change" : "Set up", "sec-open", `data-id="${g.key}"`)}`);
      if (open !== g.key) return h;
      h += g.steps.map(([text, link], n) => c.L(`${n + 1}. ${text}${link ? ` <a href="${link}" target="_blank" rel="noopener">Open</a>` : ""}`, "g")).join("");
      h += c.L(st.redirectUri ? `Redirect address: <span style="user-select:all">${E(st.redirectUri)}</span> ${c.pw("Copy", "copy", `data-txt="${E(st.redirectUri)}" data-k="sec-redirect"`)}` : "Redirect address: this server has no public address yet.");
      h += field(g.idLabel, "id", g.idLabel, clientId, "text") + field("Client secret", "secret", "Client secret");
      if (g.tenant) h += field("Tenant (only for a work-only app)", "tenant", "Tenant", tenant, "text");
      return h + c.L(`It is filed as ${g.item} in the shared Apps folder of the Vault.`, "g") + actions("Save", "appsave");
    }).join("");
  }

  function html(): string {
    forget();
    if (!read) return c.L("Reading your sign-in details.", "g");
    let h = security ? "" : c.L("Your sign-in details could not be loaded.", "g");
    h += passwordHtml() + recoveryHtml() + totpHtml() + rulesHtml() + appsHtml();
    return note ? h + c.L(E(note)) : h;
  }

  function savePassword(): void {
    const { cur, next, again } = typed;
    forget();
    if (!cur) note = "Enter your current password.";
    else if (next.length < 8) note = "The new password needs 8 characters or more.";
    else if (next !== again) note = "The two new passwords are not the same.";
    else void run(PW_FAILED, async () => { await changePassword(c, cur, next); open = ""; return "Password saved."; });
  }

  function makeCode(): void {
    const password = typed.recpw;
    forget();
    if (!password) note = "Enter your password.";
    else void run(CODE_FAILED, async () => { code = await newRecoveryCode(c, password); saved = false; open = ""; return ""; });
  }

  function removeTotp(): void {
    const password = typed.offpw;
    forget();
    if (!password) note = "Enter your current password.";
    else void run(TOTP_FAILED, async () => { await c.act("mysignin.totp-remove", { password }); open = ""; return "Authenticator app turned off."; });
  }

  function confirmTotp(): void {
    const digits = typed.totp.trim(), enrolmentId = enrol?.enrolmentId;
    forget();
    if (!enrolmentId) return;
    if (!/^\d{6}$/.test(digits)) note = "Enter the six digits your authenticator shows.";
    else void run(TOTP_FAILED, async () => { await c.act("mysignin.totp-confirm", { enrolmentId, code: digits }); open = ""; enrol = null; return "Authenticator app is on."; });
  }

  function saveApp(): void {
    const g = GUIDES.find((x) => x.key === open), id = clientId.trim(), secret = typed.secret.trim(), ten = tenant.trim();
    forget();
    if (!g) return;
    if (!id || !secret) { note = `Fill in the ${g.idLabel.toLowerCase()} and the client secret.`; return; }
    void run("That app could not be saved.", async () => {
      const vaultItem = await fileApp(c, g, id, secret, g.tenant ? ten : "");
      await c.act(`mysignin.${g.key}-set`, { vaultItem });
      open = ""; clientId = ""; tenant = "";
      return "Sign-in app set.";
    });
  }

  function saveFile(): void {
    if (!code) return;
    try {
      const a = (globalThis as unknown as { document: { createElement(tag: "a"): { href: string; download: string; click(): void } } }).document.createElement("a");
      const url = URL.createObjectURL(new Blob([`Vyre recovery code\n${code}\n`], { type: "text/plain" }));
      a.href = url; a.download = "vyre-recovery-code.txt"; a.click();
      URL.revokeObjectURL(url);
    } catch {
      note = "Saving a file does not work here. Copy the code or write it down.";
    }
  }

  function press(name: string, id: string): void {
    if (busy) return;
    if (name === "open") show(id);
    else if (name === "cancel") show("");
    else if (name === "pwsave" && open === "pw") savePassword();
    else if (name === "recmake" && open === "rec") makeCode();
    else if (name === "totpoff" && open === "totpoff") removeTotp();
    else if (name === "totpbegin" && open === "totpon") {
      void run(TOTP_FAILED, async () => {
        const made = (await c.act("mysignin.totp-begin", {})) as { enrolmentId: string; setupUri: string };
        if (open === "totpon") enrol = made;
        return "";
      });
    } else if (name === "totpconfirm" && open === "totpon") confirmTotp();
    else if (name === "appsave") saveApp();
    else if (name === "saved") saved = !saved;
    else if (name === "file") saveFile();
    else if (name === "done" && saved) { code = ""; saved = false; note = ""; }
    c.redraw();
  }

  function input(key: string, value: string): void {
    if (key === "id") clientId = value;
    else if (key === "tenant") tenant = value;
    else if (Object.hasOwn(typed, key)) typed[key as keyof typeof typed] = value;
  }

  return { load, html, press, input };
}

export const partSignin: OwnDef = { page: "security", prefix: "sec", make };
