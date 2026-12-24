// @ts-check
// from vyre 0.6.9 modules/hands-chrome/consequence.js@dbd2dfbab
// Which actions may be retried, and which may only be done once. "Do it, check, replay if unsure" works where tasks are resettable; a person's are not:
// replaying "send the update" sends it twice. So every activation is classified before it is taken.
//
// v1 change (spec 3.12, manifests/computers.ts): in 0.6 the hands refused a consequential control outright because no Gate existed. Now it is HELD: the
// act returns a heldId, nothing is pressed, and only chrome_send (gate: send, the person approves) presses it. And a readable name that matches nothing is free
// to press (a link called "Pricing"): in 0.6 it was refused, which made browsing unusable. The default for an unreadable control stays "matters".
//
// 2.0 change (review of v2-door, finding 2): the judgement is judge.js, the one classifier the server-side browser uses too (a byte-identical copy in agentd). A control that submits a form that
// is not a plain look-up is held whatever it is called; a name that says send, post, publish, pay, buy, delete, remove, confirm, transfer, invite or share is held (the words are
// judge-words.js); what cannot be read is held. This file only turns a snapshot's control into the facts judge.js takes.
import { judgeFacts, wordAct } from "./judge.js";
import { PASSIVE_ROLES } from "./judge-words.js";

export { PASSIVE_ROLES };

/**
 * @typedef {{ consequential: boolean, kind: "send" | "post" | "payment" | "delete" | "submit" | "deploy" | "access" | "unreadable" | "form" | "link" | "none", why: string, act: "none" | "send" | "delete" | "pay" }} Verdict
 * @typedef {{ name?: string | undefined, nameless?: boolean | undefined, role?: string | undefined, submit?: boolean | undefined, href?: string | undefined, formSubmit?: string | undefined, scripted?: boolean | undefined, inGetForm?: boolean | undefined, field?: boolean | undefined }} Ctl
 */

/** The facts judge.js takes, from a control the snapshot read. `submit` is set only for a control that submits a form that is not a GET (page.js reads the form's method from its attribute). @param {Ctl} ctl @returns {import("./judge.js").Facts} */
function factsOf(ctl) {
  const name = String((ctl && ctl.name) || "").trim();
  const role = String((ctl && ctl.role) || "").trim().toLowerCase();
  const inForm = Boolean(ctl && (ctl.submit || ctl.formSubmit));
  return {
    tag: "",
    role,
    type: "",
    names: name ? [name] : [],
    // a field is what the page reader says it natively is, never the role the page gave it (a div with role=switch is not a field); an older control with no such mark falls back to its role
    passiveKind: ctl && typeof ctl.field === "boolean" ? ctl.field : PASSIVE_ROLES.includes(role),
    nameless: !name || Boolean(ctl && ctl.nameless),
    inForm,
    formMethod: inForm ? "post" : "",
    formAction: "",
    actionOrigin: "",
    pageOrigin: "",
    submits: Boolean(ctl && ctl.submit),
    hasPassword: false,
    scripted: Boolean(ctl && ctl.scripted),
    defaultSubmitNames: ctl && ctl.formSubmit ? [String(ctl.formSubmit)] : [],
    // a press the page handles in script is judged by that, not by the address it also has (a "#" link with a listener)
    href: ctl && ctl.scripted ? "" : String((ctl && ctl.href) || ""),
    handlerRisk: false,
    opaque: "",
    signedIn: null,
    origin: "",
    path: "",
    stable: "",
  };
}

/** The old kind names the approval card and the held list use, for the act judge.js gave. @param {import("./judge.js").Verdict} j @param {string} name @returns {Verdict["kind"]} */
function kindOf(j, name) {
  if (j.act === "none") return "none";
  if (j.act === "pay") return "payment";
  if (j.act === "delete") return "delete";
  if (j.kind === "unreadable" || j.kind === "form" || j.kind === "link") return /** @type {Verdict["kind"]} */ (j.kind);
  const word = wordAct([name]).word.toLowerCase();
  if (/^(post|publish|share|tweet)$/.test(word)) return "post";
  if (/^(submit|confirm|approve|apply now|apply for|register|sign up|agree and (continue|submit))$/.test(word)) return "submit";
  if (/^(merge|push|deploy|release)$/.test(word)) return "deploy";
  if (/^(sign out|log out|logout|invite|add member|grant|authori[sz]e|revoke|connect|install|unsubscribe)$/.test(word)) return "access";
  return "send";
}

/** @param {import("./judge.js").Verdict} j @param {string} name @returns {Verdict} */
const verdictOf = (j, name) => ({ consequential: j.act !== "none", kind: kindOf(j, name), why: j.why, act: j.act });

/**
 * What pressing this control would do.
 * @param {Ctl} ctl
 * @returns {Verdict}
 */
export function of(ctl) {
  const name = String((ctl && ctl.name) || "").trim();
  return verdictOf(judgeFacts(factsOf(ctl), "press"), name);
}

/**
 * Pressing Enter in a field submits its form: it is as consequential as the form's own submit control.
 * @param {{ formSubmit?: string | undefined }} ctl
 * @returns {Verdict}
 */
export function ofEnter(ctl) {
  if (!ctl || !ctl.formSubmit)
    return { consequential: false, kind: "none", why: "Enter in a field with no form to submit", act: "none" };
  const v = verdictOf(judgeFacts(factsOf({ role: "textbox", formSubmit: ctl.formSubmit }), "enter"), ctl.formSubmit);
  return v.consequential ? { ...v, why: `Enter would press ${JSON.stringify(ctl.formSubmit)}: ${v.why}` } : v;
}

/** May this action be tried a second time if the first appeared to miss? @param {Parameters<typeof of>[0]} ctl */
export const retryable = (ctl) => !of(ctl).consequential;

const HELD_KEY = (/** @type {string} */ why) => /** @type {Verdict} */ ({ consequential: true, kind: "send", why, act: "send" });
const TEXT_ROLES = /^(textbox|searchbox|combobox)$/;
/**
 * What a key does where the focus is. A key that cannot submit (letters, arrows, Tab, Escape) is free: typing text sends nothing. Enter with Control, Meta, Shift or Alt sends in many pages and nothing on the
 * page says which, so it is held. A plain Enter or a Space on a button or link is the press of that control. A plain Enter in a field is the submit of its form (held when the form is not a look-up), and in a
 * text field that has no form (a composer the page handles in script) it is held. With nothing focused no control is being pressed, and a modified Enter is the only one held.
 * @param {Ctl | undefined} ctl the focused control @param {{ key: string, modifiers?: number }} k @param {boolean} activator is the focused control a button or a link
 * @returns {Verdict}
 */
export function ofKey(ctl, k, activator) {
  const enter = k.key === "Enter";
  const space = k.key === " " && !k.modifiers;
  if (!enter && !space) return { consequential: false, kind: "none", why: "a key that does not submit", act: "none" };
  if (enter && k.modifiers) return HELD_KEY("Enter with Control, Meta, Shift or Alt sends in many pages, and nothing on the page says which");
  if (!ctl) return { consequential: false, kind: "none", why: "a key with nothing focused", act: "none" };
  if (activator) return of(ctl);
  if (space) return { consequential: false, kind: "none", why: "Space in a field is a space", act: "none" };
  if (ctl.formSubmit) return ofEnter(ctl);
  if (ctl.inGetForm) return { consequential: false, kind: "none", why: "Return in a look-up form", act: "none" };
  if (TEXT_ROLES.test(String(ctl.role || ""))) return HELD_KEY("Return in a text field that no form owns is handled by the page in script, which cannot be read from here");
  return of(ctl);
}
