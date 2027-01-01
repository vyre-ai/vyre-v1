// The command something installed from a link will run, as a person reads it before they press Install. It is a stranger's text: every word of it is shown, a word with a space or an odd sign is quoted, and a sign that can not be seen or that turns the reading order is written out as its number.
const PLAIN = /^[A-Za-z0-9_@%+=:,./-]+$/;
const UNSEEN = /[\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufeff\uffa0]/g;
const word = (w: string): string => (PLAIN.test(w) ? w : JSON.stringify(w).replace(UNSEEN, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));

export const shownCommand = (runs: { command: string; args: readonly string[] }): string => [runs.command, ...runs.args].map(word).join(" ");
