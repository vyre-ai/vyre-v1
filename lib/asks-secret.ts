// Did the person ask for a password, login, key or code in what they typed? A person's own agent reads mailed passwords as they are only then (host/src/seams/agent-read.ts `ownAsk`).
// Read from their words by the server, never from anything the agent says. "code" and "key" are everyday words in other work, so they count only when what they open is named, or mail is.

const ALWAYS = /\b(?:pass ?words?|pass-words?|pwd|passcodes?|pass codes?|passphrases?|pass phrases?|log ?-?ins?|sign[ -]?in (?:details|info|information)|credentials?|creds|otp)\b/iu;
/** "pin" is also what is done to a message, so it counts only as a thing somebody has. */
const PIN = /\b(?:pin (?:code|number)|(?:the|my|our|its|their|a|card|door|safe|bank|gate|alarm|sim) pin)\b/iu;
const WORD = "(?:codes?|keys?)";
const NAMED = new RegExp(`\\b(?:door|gate|lock|alarm|safe|access|entry|wi-?fi|verification|security|sign[ -]?in|log[ -]?in|auth(?:entication)?|activation|recovery|backup|reset|confirmation|one[ -]time|api|secret|licen[cs]e|product) ${WORD}\\b`, "iu");
const BARE = new RegExp(`\\b${WORD}\\b`, "iu");
const MAILED = /\b(?:e-?mail(?:ed|s)?|mail(?:ed|s)?|inbox|sent (?:me|us))\b/iu;

/** Quoted and fenced lines, and what follows a forwarded or replied header, are somebody else's words. A plain paste can not be told from typing. */
const own = (words: string): string => words.replace(/```[\s\S]*?(?:```|$)/gu, " ").split(/^(?:-{2,} ?(?:forwarded|original) message|begin forwarded message|on .{0,200} wrote:)/imu)[0]!.replace(/^\s*>.*$/gmu, " ");
export const asksForSecret = (words: string): boolean => {
  const w = own(words);
  return ALWAYS.test(w) || PIN.test(w) || NAMED.test(w) || (BARE.test(w) && MAILED.test(w));
};
