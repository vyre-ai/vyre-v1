// Who may sign in to the Space, on the Security page: the ways in, the two Space-wide safety rules, and who changed a rule.
// The GitHub app and single sign-on are signin-providers.ts, drawn and pressed through here. Shown only to a person with policy.manage in a Team Space; anyone else gets "".
import { holdsRole } from "./holds-role.ts";
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";
import { makeProviders, mapsProviders } from "./signin-providers.ts";

export interface Policy { allowPassword: boolean; allowGithub: boolean; requireSso: boolean; secondFactor: "off" | "required" }
export interface Capabilities {
  currentHasSecondFactor?: boolean; github?: boolean; newMemberMfaEnrollment?: boolean; ownerHasSecondFactor?: boolean; password?: boolean; sso?: string[];
}
interface Rule { key: string; scope: string; value: unknown }
interface LogRow { id: string; actor: { id: string; kind: string }; at: number; class?: string }
interface Log { rows: LogRow[]; next?: string; busy: boolean; failed: boolean }
interface Confirm { text: string; yes: string; go(): Promise<void> }

const VAULT_KEY = "vault.open_after_provider_sign_in";
const LINKS_KEY = "sharing.public_links";
const LINKS: readonly (readonly [string, string])[] = [["off", "Nobody"], ["admins", "Administrators"], ["members", "Members with edit access"]];
const SSO_NAMES: Record<string, string> = { google: "Google", microsoft: "Microsoft", okta: "Okta" };

export const mapsSigninRules: Maps = {
  get: {
    ...mapsProviders.get,
    "srules.policy": { cap: "members.sign_in_policy.get", input: () => ({}) },
    "srules.rules": { cap: "access.policies.list" },
    "srules.log": { cap: "audit.list" },
  },
  act: {
    ...mapsProviders.act,
    "srules.policy-set": { cap: "members.sign_in_policy.set" },
    "srules.rule-set": { cap: "access.policies.set" },
  },
};

/** Why an authenticator cannot yet be required of everyone, or "". */
export function mfaPrerequisite(caps: Capabilities | null): string {
  if (!caps) return "This server has not reported the prerequisites for required authenticators.";
  if (!caps.ownerHasSecondFactor) return "The Space owner must set up an authenticator first.";
  if (!caps.currentHasSecondFactor) return "Set up your own authenticator before requiring it for everyone.";
  if (!caps.newMemberMfaEnrollment) return "This server cannot enroll new members under a required-authenticator policy yet. Keep enrollment optional so invited people can join.";
  return "";
}

const same = (a: Policy, b: Policy): boolean =>
  a.allowPassword === b.allowPassword && a.allowGithub === b.allowGithub && a.requireSso === b.requireSso && a.secondFactor === b.secondFactor;

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn, fmtAt } = c;
  const providers = makeProviders(c);
  let shown = false, read = false, owner = false, busy = false, note = "";
  let policy: Policy | null = null, caps: Capabilities | null = null, draft: Policy | null = null, confirm: Confirm | null = null;
  let vault: Rule[] | null = null, sharing: Rule[] | null = null, names = new Map<string, string>();
  let logs: Record<string, Log> = {};

  async function readRules(): Promise<void> {
    const [p, v, s] = await Promise.all([ask("srules.policy"), ask("srules.rules", { kind: "vault" }), ask("srules.rules", { kind: "sharing" })]);
    policy = p?.policy ?? null; caps = p?.capabilities ?? null;
    vault = v?.policies ?? null; sharing = s?.policies ?? null;
  }

  async function load(): Promise<void> {
    const [who, space] = await Promise.all([ask("settings.whoami"), ask("session.space")]);
    shown = (who?.permissions ?? []).includes("policy.manage") && space?.kind !== "personal";
    owner = holdsRole(who?.roles, "owner");
    draft = null; confirm = null; logs = {};
    if (shown) {
      const [, people] = await Promise.all([readRules(), ask("settings.people"), providers.load()]);
      names = new Map((people?.principals ?? []).map((p: { id: string; name: string }) => [p.id, p.name]));
    }
    read = true;
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; confirm = null; redraw();
    try { await go(); } catch (e) { note = refused(failed, e); await readRules(); }
    busy = false; redraw();
  }

  const value = (rows: Rule[], key: string): unknown => rows.find((r) => r.key === key && r.scope === "space")?.value;

  // ---- ways to sign in ----

  const choice = (label: string, id: string, on: boolean): string => pw(label, "rule-pick", `data-id="${id}" aria-pressed="${on}"`, on ? "on" : "q");

  function ways(): string {
    if (!policy) return L("The sign-in rules could not be loaded.", "g") + L(pw("Try again", "rule-reload"));
    const d = draft ?? policy, sso = caps?.sso ?? [], missing = mfaPrerequisite(caps);
    const alternate = Boolean(caps?.github) || sso.length > 0;
    let h = L(`Password sign-in: ${policy.allowPassword && !policy.requireSso ? "allowed" : "turned off for this Space"}.`);
    h += L(`GitHub sign-in: ${caps?.github ? (policy.allowGithub ? "set up and allowed" : "set up, turned off") : "not available on this server"}.`);
    h += L(`Single sign-on: ${sso.length ? sso.map((k) => E(SSO_NAMES[k] ?? "another provider")).join(", ") : "not available on this server"}${policy.requireSso ? ", required" : ""}.`);
    h += L(`Authenticator: ${policy.secondFactor === "required" ? "required for everyone" : "optional; each person can set one up"}.`);

    if (d.requireSso) h += L("Password sign-in is off while single sign-on is required.", "g");
    else if (alternate || !policy.allowPassword) h += L(`Passwords: ${choice("Allow", "password:on", d.allowPassword)}, ${choice("Turn off", "password:off", !d.allowPassword)}`);
    if (caps?.github) h += L(`GitHub: ${choice("Allow", "github:on", d.allowGithub)}, ${choice("Turn off", "github:off", !d.allowGithub)}`);
    // Only the owner takes a requirement away, so nobody else is offered the choice that would.
    if (sso.length && !(policy.requireSso && !owner)) h += L(`Single sign-on: ${choice("Require it", "sso:on", d.requireSso)}, ${choice("Do not require it", "sso:off", !d.requireSso)}`);
    else if (!sso.length && policy.requireSso && owner) h += L(pw("Restore password sign-in", "rule-pick", 'data-id="restore:on"'));
    if (!(policy.secondFactor === "required" && !owner)) {
      const may = !missing || policy.secondFactor === "required";
      h += L(`Authenticator: ${choice("Optional", "mfa:off", d.secondFactor === "off")}${may ? `, ${choice("Require it", "mfa:required", d.secondFactor === "required")}` : ""}`);
    }
    if (missing && policy.secondFactor !== "required") h += L(E(missing), "g");
    if (caps && !caps.currentHasSecondFactor) h += L("Set up your own authenticator under your sign-in on this page.", "g");
    if (!owner) h += L("Only the Space owner can lower sign-in requirements.", "g");
    if (draft && !same(draft, policy) && !confirm) h += L(btn("Review change", "rule-review", "", "pri"));
    return h + history("sign_in");
  }

  function pick(id: string): void {
    if (!policy) return;
    const [what, to] = id.split(":");
    const d = { ...(draft ?? policy) };
    if (what === "password") d.allowPassword = to === "on";
    else if (what === "github") d.allowGithub = to === "on";
    else if (what === "sso") d.requireSso = to === "on";
    else if (what === "restore") { d.allowPassword = true; d.requireSso = false; }
    else if (what === "mfa") d.secondFactor = to === "required" ? "required" : "off";
    draft = d; confirm = null; note = "";
  }

  function review(): void {
    if (!draft || !policy || same(draft, policy)) return;
    const next = { ...draft }, was = policy;
    const lowers = (was.secondFactor === "required" && next.secondFactor === "off") || (was.requireSso && !next.requireSso);
    if (lowers && !owner) { note = "Only the Space owner can lower sign-in requirements."; return; }
    const change: string[] = [];
    if (next.allowPassword !== was.allowPassword) change.push(next.allowPassword ? "passwords are allowed" : "passwords are turned off");
    if (next.allowGithub !== was.allowGithub) change.push(next.allowGithub ? "GitHub is allowed" : "GitHub is turned off");
    if (next.requireSso !== was.requireSso) change.push(next.requireSso ? "single sign-on is required" : "single sign-on is no longer required");
    if (next.secondFactor !== was.secondFactor) change.push(next.secondFactor === "required" ? "an authenticator is required for everyone" : "an authenticator is no longer required");
    confirm = {
      text: `Save these sign-in requirements (${change.join(", ")})? They apply to the next account creation and sign-in. Current sessions stay available; only the Owner can lower an existing requirement.`,
      yes: "Save",
      go: () => run("The sign-in rules were not saved.", async () => {
        await act("srules.policy-set", { policy: next });
        await readRules();
        draft = null; delete logs["sign_in"];
        const now = policy as Policy | null;
        note = now && same(now, next) ? "Sign-in rules saved." : "The saved sign-in rules do not match what you reviewed. Check them above.";
      }),
    };
  }

  // ---- the two Space-wide safety rules ----

  function setRule(key: string, to: unknown, topic: "vault" | "sharing", saved: string): Promise<void> {
    return run("The rule was not saved.", async () => {
      await act("srules.rule-set", { key, scope: "space", value: to });
      await readRules();
      delete logs[key];
      const rows = topic === "vault" ? vault : sharing;
      note = rows && value(rows, key) === to ? saved : "The saved rule does not match what you chose. Check it above.";
    });
  }

  function safety(): string {
    let h = `<p class="vs-sub">Members' AI sign-ins</p>`;
    if (!vault) h += L("This rule could not be loaded.", "g");
    else {
      const on = value(vault, VAULT_KEY) !== false;
      h += L(`${on ? "On" : "Off"}. ${pw(on ? "Turn off" : "Turn on", "rule-keys", `data-id="${on ? "off" : "on"}"`)}`);
      h += L("On: a member who signs in with Google, Microsoft or GitHub can use their own Claude or ChatGPT here without typing their password. This server keeps their key sealed under its own secret, so whoever holds this server's disk, or that member's Google or GitHub account, could open it. Off: members type their password once per device.", "g");
      h += history(VAULT_KEY);
    }
    h += `<p class="vs-sub">Sharing outside the Space</p>`;
    if (!sharing) h += L("This rule could not be loaded.", "g");
    else {
      const now = value(sharing, LINKS_KEY) ?? "admins";
      h += L(`Who may make public links: ${LINKS.map(([id, name]) => pw(name, "rule-links", `data-id="${id}" aria-pressed="${now === id}"`, now === id ? "on" : "q")).join(", ")}.`);
      if (!LINKS.some(([id]) => id === now)) h += L("Unrecognized saved policy; choose a supported option.", "g");
      h += L("New links only. It does not revoke links that already exist. Review extra access to end them.", "g");
      h += history(LINKS_KEY);
    }
    return h;
  }

  function keys(to: string): void {
    const on = to === "on";
    confirm = {
      text: on ? "Turn this on? Each member's key is kept the next time they sign in with their password." : "Turn this off? Every member's saved key on this server is deleted, and each types their password once per device to use their own AI accounts.",
      yes: on ? "Turn on" : "Turn off",
      go: () => setRule(VAULT_KEY, on, "vault", on ? "Members' AI sign-ins are on." : "Members' AI sign-ins are off."),
    };
  }

  function links(id: string): void {
    const found = LINKS.find(([k]) => k === id);
    if (!found || !sharing || value(sharing, LINKS_KEY) === id) return;
    confirm = {
      text: `Allow ${found[1].toLowerCase()} to create new public links? Existing links remain unchanged.`,
      yes: "Save",
      go: () => setRule(LINKS_KEY, id, "sharing", "Public-link policy saved."),
    };
  }

  // ---- who changed a rule ----

  function history(topic: string): string {
    const log = logs[topic];
    if (!log) return L(pw("Show who changed this", "rule-log", `data-id="${topic}"`, "q"));
    let h = log.rows.map((r) => L(`${E(names.get(r.actor.id) ?? "A policy manager")} ${r.class === "deny" ? "tried to change this and was refused" : "changed this"}, ${E(fmtAt(r.at))}.`, "g")).join("");
    if (log.busy) h += L("Reading the history.", "g");
    else if (log.failed) h += L("The history could not be loaded.", "g") + L(pw("Try again", "rule-log", `data-id="${topic}"`, "q"));
    else if (!log.rows.length) h += L("No recorded changes to this rule.", "g");
    else if (log.next) h += L(pw("Show earlier changes", "rule-log", `data-id="${topic}"`, "q"));
    return h;
  }

  async function loadLog(topic: string): Promise<void> {
    const log = (logs[topic] ||= { rows: [], busy: false, failed: false });
    if (log.busy) return;
    log.busy = true; log.failed = false; redraw();
    const out = await ask("srules.log", { target: { kind: "policy", id: topic }, ...(log.next ? { cursor: log.next } : {}), limit: 50 });
    log.busy = false;
    if (out?.rows) { log.rows.push(...out.rows); log.next = out.next; }
    else log.failed = true;
    redraw();
  }

  function asking(): string {
    if (!confirm) return "";
    return `<div class="vs-d">${L(E(confirm.text))}${L(`${btn(confirm.yes, "rule-yes", "", "pri")} ${pw("Back", "rule-no", "", "q")}`)}</div>`;
  }

  return {
    load,
    html() {
      if (!read || !shown) return "";
      return `<p class="vs-sub">Who may sign in</p>${ways()}${safety()}${asking()}${busy ? L("Working.", "g") : ""}${note ? L(E(note)) : ""}${providers.html()}`;
    },
    press(name, id) {
      if (!shown) return;
      if (/^(gh|sso)-/.test(name)) { providers.press(name, id); return; }
      if (busy) return;
      if (name === "pick") pick(id);
      else if (name === "review") review();
      else if (name === "keys") keys(id);
      else if (name === "links") links(id);
      else if (name === "log") void loadLog(id);
      else if (name === "reload") void load();
      else if (name === "no") confirm = null;
      else if (name === "yes") void confirm?.go();
      redraw();
    },
    input(key, v) { providers.input(key, v); },
  };
}

export const partSigninRules: OwnDef = { page: "security", prefix: "rule", make };
