// @ts-check
// The words that make a press count as a send, a payment or a deletion. Data only: one place, read by judge.js, which both the person's Chrome (apps/chrome) and the server-side
// browser (images/agent-computer/agentd, a byte-identical copy kept equal by a test) use. A word is matched whole, any case, in any of the control's names (its label, its text, its
// title, its value). Order inside a language does not matter; the act with the highest rank wins when several match.
//
// The structural checks (a form that is not a GET, a password field on the form's own site, a control that cannot be read, a canvas, a frame, a closed shadow tree, a file drop) do not depend on the language of the page, and neither does
// the repeat key. Only the word list below does.
// Languages: English only today. Another language needs its own entry here (the verbs for send, post, publish, share, invite, confirm, pay, buy, subscribe, donate, delete, remove,
// cancel an account) and a test line in judge.test.ts. A control named in a language with no entry is read as a name that matches nothing: it is held only when it submits a form
// that is not a plain look-up, or cannot be read at all. That is the stated limit, not a quiet gap.

/** Rank of a gate act: a press that matches several is judged by the highest. */
export const RANK = Object.freeze({ none: 0, send: 1, delete: 2, pay: 3 });

/** @type {Readonly<Record<string, Readonly<Record<"send" | "pay" | "delete", readonly string[]>>>>} */
export const WORDS = Object.freeze({
  en: Object.freeze({
    send: Object.freeze([
      "send",
      "resend",
      "reply",
      "reply all",
      "forward",
      "post",
      "publish",
      "tweet",
      "share",
      "invite",
      "submit",
      "confirm",
      "approve",
      "apply now",
      "apply for",
      "register",
      "sign up",
      "agree and continue",
      "agree and submit",
      "merge",
      "push",
      "deploy",
      "release",
      "grant",
      "authorize",
      "authorise",
      "connect",
      "install",
      "unsubscribe",
      "revoke",
      "sign out",
      "log out",
      "logout",
      "add member",
    ]),
    pay: Object.freeze([
      "pay",
      "pay now",
      "charge",
      "purchase",
      "checkout",
      "check out",
      "subscribe",
      "buy",
      "buy now",
      "place order",
      "complete order",
      "complete purchase",
      "complete payment",
      "complete booking",
      "donate",
      "transfer",
      "wire",
      "withdraw",
      "top up",
      "upgrade",
    ]),
    delete: Object.freeze([
      "delete",
      "remove",
      "trash",
      "erase",
      "discard",
      "destroy",
      "close account",
      "deactivate",
      "cancel subscription",
      "cancel plan",
      "cancel account",
      "cancel order",
    ]),
  }),
});

/** A link address that leads to a consent, sign-in, payment or deletion page, or to a state change by address. Matched as a whole path or query word. */
export const HREF_WORDS = Object.freeze({
  pay: Object.freeze(["checkout", "payment", "pay", "billing", "purchase", "buy", "order"]),
  delete: Object.freeze(["delete", "remove", "destroy", "deactivate", "close-account"]),
  send: Object.freeze([
    "oauth",
    "authorize",
    "authorise",
    "consent",
    "grant",
    "logout",
    "signout",
    "sign-out",
    "unsubscribe",
    "confirm",
    "approve",
    "activate",
    "verify",
    "optout",
    "opt-out",
    "cancel",
    "invite",
    "share",
    "publish",
  ]),
});

/** A control with one of these roles only focuses or sets a value when pressed, whatever its label says. The page names the role, so it is believed for these and for nothing else
 * (and only when the element really is that kind: judge.js checks the tag, not the role attribute alone). */
export const PASSIVE_ROLES = Object.freeze([
  "textbox",
  "searchbox",
  "combobox",
  "slider",
  "spinbutton",
  "checkbox",
  "radio",
  "switch",
  "listbox",
]);

/** A form-submit control with one of these names, in a form that does not change anything (a GET), is a look-up. A form that is not a GET is never in this list's reach. */
export const BENIGN_GET_NAMES = Object.freeze([
  "search",
  "go",
  "find",
  "filter",
  "apply filters",
  "apply filter",
  "show results",
  "next",
  "continue",
  "back",
  "update",
  "refresh",
  "reload",
]);
