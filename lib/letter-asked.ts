// "Take these from her email and put them in yourself", "save the logins from that letter": the words with which a person asks for the logins of a letter to go into their own Vault (lead, 27 Dec 2026).
// As with lib/filing-asked.ts the WHOLE message must be that request. One more word (a condition, another vault, a name, a pasted mail) makes it a miss, and a miss is safe: the agent asks first.
const MOST = 200;
const THEM = "(?:them|these|those|it)";
const LOGINS = "(?:(?:the|these|those|this|that|both|all|her|his|their|my) ){0,3}(?:(?:two|2|three|3) )?(?:logins?|passwords?|credentials|login details|logins and passwords)";
const LETTER =
  "(?:from|out of|in) (?:(?:the|that|this|her|his|their|my) |(?!(?:every|each|any|all)(?:one|body)?['\u2019])\\p{L}{2,30}['\u2019]s )(?:(?:last|latest|new) )?(?:e-?mail|mail|letter|message)(?: (?!not |never )\\p{L}{2,30} (?:just )?sent(?: (?:me|us))?)?";
const VAULT = "(?:in|into|to) (?:(?:my|the|your) )?vault";
const SAVE = "(?:save|store|keep|add|put|move|copy)";
const LEAD = "(?:(?:yes|yep|ok|okay|sure|please|now|just|then|can you|could you|would you|will you) ){0,4}";
/** Testing them is asked for on its own at the site: these words give no yes for that, they only do not spoil this one. */
const TEST = `(?:(?: and)?(?: then)? (?:test|check|try) ${THEM}(?: out)?|(?: and)?(?: then)? (?:check|test|see) (?:that|if|whether) they work)?`;
const TAIL = "(?: (?:yourself|for me|without showing (?:me|them|it|them to me|it to me)|please|now|thanks|thank you)){0,4}";
/** One request: save them, or take them and then save them. */
const WHOLE = new RegExp(
  `^${LEAD}(?:(?:take|get|grab|copy) (?:${THEM}|${LOGINS})(?: ${LETTER})? (?:and )?${SAVE} ${THEM}(?: in| away)?(?: ${VAULT})?|${SAVE} (?:${THEM}|${LOGINS})(?: in(?= |$)(?! (?:the|that|this|her|his|their|my|your|vault)))?(?: ${LETTER})?(?: ${VAULT})?)${TAIL}${TEST}${TAIL}$`,
  "u",
);
/** Said of a letter: "save the password" and "add it to my vault" may mean anything. */
const ABOUT = /\b(?:e-?mail|mail|letter|message)\b/;
const ASKS = /\b(?:can|could|would|will) you\b/;

/** Is this message, whole, the request to save the logins of a letter? */
export function lettersAsked(body: string): boolean {
  if (body.length > MOST || /[\n>"\u201c\u201d]/.test(body.trim())) return false;
  const said = body
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.!](?=\s|$)/g, " ")
    .replace(/[,\s]+/g, " ")
    .trim();
  const asks = said.endsWith("?");
  const plain = asks ? said.slice(0, -1).trimEnd() : said;
  return (!asks || ASKS.test(plain)) && ABOUT.test(plain) && WHOLE.test(plain);
}

/** The yes the Gate keeps for it, and what the call that saves them asks for. One yes is one letter: it is spent with the first. */
export const LETTER_LOGINS = "letter:logins";

/** The asks of a message, with one more when it is that request. */
export const withLetter = <A extends { act: string; target: string }>(body: string, asked: A[]): (A | { act: string; target: string })[] =>
  lettersAsked(body) ? [...asked, { act: "authority", target: LETTER_LOGINS }] : asked;
