// The Team page on a real company: the people, inviting, changing a role and removing. Every press is the server's own call (live.ts), and a button shows only to a person the server lets do it (identity.whoami).
// Nothing is said to have happened before the server says so.
import type { Dyn } from "./dyn.ts";
import { makeInviteStart } from "./invite-start.ts";
import { makeAsking } from "./asking.ts";
import { esc as E } from "./esc.ts";
import { ROLE_MEANS, removalLines, removalPlan, type Removal } from "./people-words.ts";
import { topRole } from "./role-order.ts";

import { makeMemberAccess } from "./member-access.ts";
import { makeMemberWhy } from "./member-why.ts";

interface Person { id: string; name: string; status: string; roles: string[]; title?: string }
interface Role { id: string; name: string }
interface Invite { id: string; email?: string; role: string; expiresAt: number; createdAt?: number; groups?: string[]; agents?: string[]; projects?: string[]; channels?: string[] }

const a = (word: string): string => (/^[AEIOU]/.test(word) ? "an" : "a");
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makePeople(c: Dyn) {
  const { ask, act, redraw, menuOpen, closeMenu, L, pw, btn, inp, fmtAt, tell, nonce, copied, space, PEOPLE } = c;
  let people: Person[] | null = null, roles: Role[] = [], invites: Invite[] = [];
  let mine = "", allowed = new Set<string>(), read = false;
  const f = { note: "", busy: false, inviting: false, email: "", role: "", link: "", linkId: "", sentTo: "", mailbox: "", mailed: "", days: 7, lasts: 7, back: "", rm: "", plan: null as Removal | null, to: "" };

  const roleName = (id: string): string => roles.find((r) => r.id === id)?.name ?? "";
  const holds = (p: Person): string => p.roles.map(roleName).filter(Boolean).map((r) => `${a(r)} ${r}`).join(" and ");
  const isOwner = (p: Person): boolean => p.roles.some((r) => r === "rol_owner" || roleName(r) === "Owner");
  const given = (): Role[] => roles.filter((r) => r.id !== "rol_owner" && r.name !== "Owner");
  const joining = (): string => f.role || given().find((r) => r.name === "Member")?.id || given()[0]?.id || "";
  const can = (perm: string): boolean => allowed.has(perm);
  const person = (id: string): Person | undefined => people?.find((p) => p.id === id);

  /** Every page of one of the server's lists, or null when it could not be read. */
  async function every<T>(q: string, key: string): Promise<T[] | null> {
    const rows: T[] = [];
    let cursor = "";
    do {
      const page = await ask(q, cursor ? { cursor } : undefined);
      if (!page?.[key]) return null;
      rows.push(...page[key]);
      cursor = String(page.next ?? "");
    } while (cursor);
    return rows;
  }

  let unlicensed = false;

  async function load(): Promise<void> {
    const [who, list, rs] = await Promise.all([ask("settings.whoami"), every<Person>("settings.people", "principals"), ask("settings.roles")]);
    mine = String(who?.principal?.id ?? "");
    allowed = new Set<string>(who?.permissions ?? []);
    people = list;
    // a colleague chosen to get things may have been removed since: what the line says is what Remove sends
    if (f.to !== mine && person(f.to)?.status !== "active") f.to = mine;
    roles = rs?.roles ?? [];
    invites = can("members.invite") ? ((await every<Invite>("settings.invites", "invites")) ?? []) : [];
    await asking.load(can("members.invite"));
    const lic = can("members.invite") ? (await ask("settings.license"))?.state : null;
    // the server is the gate; this only says it before a link is made (LICENSING.md)
    unlicensed = lic === "none" || lic === "lapsed" || lic === "free";
    if (people) PEOPLE.splice(0, PEOPLE.length, ...people.map((p) => [p.id, p.name, p.title ?? "", roleName(topRole(p.roles))]));
    read = true;
    redraw();
    // how many people have each role may have just changed
    void c.reload?.();
  }

  /** One thing at a time; a refusal says what did not happen and why. */
  async function run(failed: string, go: () => Promise<void>): Promise<boolean> {
    if (f.busy) return false;
    f.busy = true; f.note = ""; redraw();
    try { await go(); } catch (e) { f.note = `${failed} ${why(e)}`.trim(); }
    f.busy = false;
    await load();
    return true;
  }

  const menu = (key: string, shown: string, items: [string, string][], cur: string, go: string, attrs = ""): string => {
    const pop = menuOpen(key) ? `<div data-closes='[data-a="menu"][data-m="${E(key)}"]' class="vg-pop" role="menu">${items.map(([v, t]) => `<button role="menuitemradio" aria-checked="${v === cur}" data-a="${go}" data-v="${E(v)}" ${attrs}><span class="tk">${v === cur ? "✓" : ""}</span>${E(t)}</button>`).join("")}</div>` : "";
    return `<span class="vg-mw"><button class="vs-w" data-a="menu" data-m="${E(key)}" aria-haspopup="menu" aria-expanded="${menuOpen(key)}">${E(shown)}</button>${pop}</span>`;
  };

  function removing(p: Person): string {
    const plan = f.plan;
    if (!plan) return `<div class="vs-d">${L("Looking at what they own.", "g")}</div>`;
    const others = (people ?? []).filter((x) => x.id !== p.id && x.status === "active");
    const moves = plan.items.some((i) => i.count > 0 && i.defaultAction === "reassign");
    const toName = f.to === mine ? "you" : person(f.to)!.name;
    return `<div class="vs-d">${L(`Removing ${E(p.name)} ends their access at once.`)}${removalLines(plan, toName).map((t) => L(E(t))).join("")}`
      + (moves && others.length > 1 ? L(`What moves goes to ${menu("tmto", toName, others.map((x) => [x.id, x.id === mine ? "you" : x.name]), f.to, "tm-to")}.`) : "")
      + L(`${btn(`Remove ${E(p.name)}`, "tm-rmgo", "", "pri")} ${pw("Cancel", "tm-rmx", "", "q")}`) + "</div>";
  }

  function row(p: Person): string {
    const title = p.title ? ` <span class="vs-g">${E(p.title)}</span>` : "";
    if (isOwner(p)) return L(`${E(p.name)} is the Owner.${title}`);
    const self = p.id === mine;
    // no role the page can name is shown as none, never as a guess
    const role = holds(p), one = p.roles.length === 1;
    const [article, ...rest] = role.split(" ");
    const word = !self && can("access.manage") && given().length
      ? `${one && role ? `${article} ` : ""}${menu(`tmrole-${p.id}`, (one ? rest.join(" ") : role) || "Choose a role", given().map((r) => [r.id, r.name]), one ? p.roles[0]! : "", "tm-role", `data-id="${E(p.id)}"`)}`
      : E(role);
    const remove = !self && can("members.remove") && f.rm !== p.id ? ` ${pw("Remove", "tm-rm", `data-id="${E(p.id)}"`, "q")}` : "";
    // their devices and a reset code: another person's sign-in is for whoever may manage access
    const signin = !self && can("access.manage") ? ` ${pw("Sign-in", "tm-acc-open", `data-id="${E(p.id)}"`, "q")} ${pw("Access", "tm-why-open", `data-id="${E(p.id)}"`, "q")}` : "";
    return L(`${word ? `${E(p.name)} is ${word}.` : `${E(p.name)}.`}${title}${signin}${remove}`) + access.html(p.id) + opens.html(p.id) + (f.rm === p.id ? removing(p) : "");
  }

  /** The code their join screen shows, so the two of them can compare it. A link without one shows nothing. */
  function checkCode(link: string): string {
    const fp = /[#&]fp=([0-9a-f]{8,128})(?:&|$)/i.exec(link)?.[1];
    return fp ? L(`Their screen shows a code. It should be ${fp.toLowerCase().match(/.{1,4}/g)!.join(" ")}.`, "g") : "";
  }

  function made(): string {
    const after = f.mailed ? L(E(f.mailed)) : !f.sentTo ? "" : f.mailbox ? L(btn(`Email it to ${E(f.sentTo)}`, "tm-mail", "", "pri")) : L("Your mailbox is not connected, so send them the link yourself.", "g");
    return L(`Send them this link. It works once, for ${f.lasts === 1 ? "1 day" : `${f.lasts} days`}.`)
      + L(`<code class="vs-code">${E(f.link)}</code> ${pw(copied("tmlink") ? "Copied" : "Copy the link", "copy", `data-k="tmlink" data-txt="${E(f.link)}"`)}`)
      + checkCode(f.link) + after + L(pw("Done", "tm-invitex", "", "q"));
  }

  function form(): string {
    const as = joining();
    const days: [string, string][] = [["1", "1 day"], ["7", "7 days"], ["30", "30 days"]];
    return L(`Their email: ${inp("tmmail", "Or leave empty", f.email)}`)
      + L(`They join as ${menu("tmas", roleName(as), given().map((r) => [r.id, r.name]), as, "tm-as")}. ${E(ROLE_MEANS[roleName(as)] ?? "")}`)
      + L(`The link ends after ${menu("tmdays", days.find((d) => d[0] === String(f.days))![1], days, String(f.days), "tm-days")}.`)
      + start.html()
      + L(`${btn("Make the invite", "tm-make", "", "pri")} ${pw("Cancel", "tm-invitex", "", "q")}`);
  }

  function invite(): string {
    if (!can("members.invite")) return "";
    let h = unlicensed ? L(`To add another person, this workspace needs a license. ${btn("Enter a license code", "tm-license", "", "pri")}`)
      : L(`Invite someone by ${pw("email or link", "tm-invite")}.`, "g");
    if (f.inviting && !unlicensed) h += `<div class="vs-d">${f.link ? made() : form()}</div>`;
    return h + invites.map((i) => L(`${i.email ? `${E(i.email)} is invited` : "A link to join"}${roleName(i.role) ? ` as ${E(roleName(i.role))}` : ""}${i.email ? "," : " works"} until ${E(fmtAt(i.expiresAt))}.${f.back === i.id ? "" : ` ${pw("New link", "tm-again", `data-id="${E(i.id)}"`, "q")} ${pw("Take back", "tm-back", `data-id="${E(i.id)}"`, "q")}`}`, "g")
      + (f.back === i.id ? `<div class="vs-d">${L("Take the invite back? The link stops working.")}${L(`${btn("Take it back", "tm-backgo", "", "pri")} ${pw("Keep it", "tm-backx", "", "q")}`)}</div>` : "")).join("");
  }

  const start = makeInviteStart({ ask, redraw, pw, L });

  /** Someone who asked was allowed in: their link is shown the way an invite's is, to copy or email. */
  const asking = makeAsking({ ask, act, redraw, L, pw, btn, menu, run, roleName, given, a, copied,
    allowed: async (link: string, email: string) => {
      Object.assign(f, { inviting: true, link, linkId: "", sentTo: email, mailed: "" });
      f.mailbox = String((await ask("settings.mailbox"))?.mailboxId ?? "");
    } });

  const access = makeMemberAccess({ ask, act, redraw, L, pw, btn, fmtAt, nonce, copied, after: c.after });
  const opens = makeMemberWhy({ ask, act, redraw, L, pw, btn, fmtAt, nonce, now: c.now });

  /** The people part of the page. */
  function html(): string {
    if (!read) return L("Reading who is here.", "g");
    if (!people) return L("People could not be loaded.");
    return (people.map(row).join("") || L("No people to show yet.")) + (f.note ? L(E(f.note)) : "") + invite() + asking.html();
  }

  function makeInvite(): void {
    const email = f.email.trim(), role = joining();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { f.note = "Not invited. That email address is not right."; return; }
    void run("Not invited.", async () => {
      const out = await act("settings.invite", { role, ...(email ? { email } : {}), expiresInDays: f.days, ...start.input(), idempotencyKey: nonce() });
      f.link = String(out?.link ?? ""); f.linkId = String(out?.id ?? ""); f.sentTo = email; f.mailed = ""; f.lasts = f.days;
      f.mailbox = email ? String((await ask("settings.mailbox"))?.mailboxId ?? "") : "";
      tell({ type: "invited" });
    });
  }

  /** The old link is taken back first, then the same invite is made again. */
  function again(inviteId: string): void {
    const old = invites.find((i) => i.id === inviteId);
    if (!old) return;
    const days = old.createdAt ? Math.max(1, Math.min(90, Math.round((old.expiresAt - old.createdAt) / 86_400_000))) : 7;
    void run("No new link was made.", async () => {
      await act("settings.invite-revoke", { inviteId });
      const { role, email, groups, agents, projects, channels } = old;
      const out = await act("settings.invite", { role, ...(email ? { email } : {}), groups, agents, projects, channels, expiresInDays: days, idempotencyKey: nonce() });
      Object.assign(f, { inviting: true, link: String(out?.link ?? ""), linkId: String(out?.id ?? ""), sentTo: email ?? "", mailed: "", lasts: days, note: "New link made. The old one no longer works." });
      f.mailbox = email ? String((await ask("settings.mailbox"))?.mailboxId ?? "") : "";
    });
  }

  function mail(): void {
    void run("Not sent.", async () => {
      const out = await act("settings.invite-mail", { mailboxId: f.mailbox, to: f.sentTo, link: f.link, by: person(mine)?.name ?? "A colleague", space: space(), idempotencyKey: nonce() });
      f.mailed = out?.status === "sent" || out?.status === "queued" ? `Sent to ${f.sentTo}.` : out?.status === "held" ? `Waiting for a yes before it goes to ${f.sentTo}.` : `It could not be sent to ${f.sentTo}. Copy the link and send it yourself.`;
    });
  }

  function newRole(id: string, roleId: string): void {
    const p = person(id);
    if (!p || (p.roles.length === 1 && p.roles[0] === roleId)) return;
    const done = (): string => `${p.name} is now ${a(roleName(roleId))} ${roleName(roleId)}. ${ROLE_MEANS[roleName(roleId)] ?? ""}`.trim();
    void run("The role was not changed.", async () => {
      const subject = { kind: "person", id };
      // the new one first, so they are never left with none
      if (!p.roles.includes(roleId)) await act("settings.role-assign", { subject, roleId });
      for (const old of p.roles.filter((r) => r !== roleId)) await act("settings.role-unassign", { subject, roleId: old });
      f.note = done();
    }).then((ran) => {
      // what the server says now wins over what the calls seemed to do
      const now = ran ? person(id) : undefined;
      if (!now) return;
      if (now.roles.length === 1 && now.roles[0] === roleId) f.note = done();
      else if (now.roles.length > 1) f.note = `${now.name} now has both ${now.roles.map(roleName).join(" and ")}. Choose the role again.`;
      redraw();
    });
  }

  function look(id: string): void {
    f.rm = id; f.plan = null; f.to = mine; f.note = "";
    void ask("settings.removal", { personId: id }).then((plan: Removal | null) => {
      if (f.rm !== id) return;
      if (plan) f.plan = plan; else { f.rm = ""; f.note = "What they own could not be read, so nothing was removed."; }
      redraw();
    });
  }

  function remove(): void {
    const p = person(f.rm), plan = f.plan;
    if (!p || !plan) return;
    void run(`${p.name} was not removed.`, async () => {
      await act("settings.person-remove", { personId: p.id, plan: removalPlan(plan, f.to) });
      f.rm = ""; f.note = `${p.name} is removed.`;
      tell({ type: "member-removed", id: p.id });
    });
  }

  /** A press on a thing of this page (data-a starts "tm-", given without it). */
  function press(name: string, id: string, v: string): void {
    closeMenu();
    if (name.startsWith("why-")) { access.close(); opens.press(name.slice(4), id, person(id)); return; }
    if (name.startsWith("acc-")) { opens.close(); access.press(name.slice(4), id, person(id)); return; }
    if (name.startsWith("join")) { asking.press(name.slice(4), id, v); return; }
    if (name === "invite" && !(f.inviting && f.link)) Object.assign(f, { inviting: true, link: "", email: "", sentTo: "", mailed: "", note: "", days: 7 }), start.reset();
    else if (name === "invitex") f.inviting = false;
    else if (name === "as") f.role = v;
    else if (name === "days") f.days = Number(v);
    else if (name === "start") start.press(id);
    else if (name === "again") again(id);
    else if (name === "make") makeInvite();
    else if (name === "mail") mail();
    else if (name === "back") f.back = id;
    else if (name === "backx") f.back = "";
    else if (name === "backgo") {
      const inviteId = f.back;
      void run("The invite was not taken back.", async () => { await act("settings.invite-revoke", { inviteId }); f.back = ""; if (inviteId === f.linkId) f.link = ""; });
    } else if (name === "role") newRole(id, v);
    else if (name === "rm") look(id);
    else if (name === "to") f.to = v;
    else if (name === "rmx") f.rm = "";
    else if (name === "rmgo") remove();
    redraw();
  }

  /** Typed into a field of this page. */
  const input = (key: string, value: string): void => { if (key === "tmmail") f.email = value; };

  return { load, html, press, input };
}
