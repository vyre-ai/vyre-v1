// "Take these from her email and put them in yourself", "save the logins from that letter": the words with which a person asks for the logins of a letter to go into their own Vault (lead, 27 Dec 2026).
// As with lib/filing-asked.ts the WHOLE message must be that request. One more word (a condition, another vault, a name, a pasted mail) makes it a miss, and a miss is safe: the agent asks first.
const MOST = 200;
const THEM = "(?:them|these|those|it)";
const LOGINS = "(?:(?:the|these|those|this|that|both|all|her|his|their|my) ){0,3}(?:(?:two|2|three|3) )?(?:logins?|passwords?|credentials|login details|logins and passwords)";
/** One word that may be a name; it is caught, and `named` looks at how it was written. "Nobody" and "whoever" are not: "take it from nobody's email" is no yes. */
const NAME =
  "((?!(?:not|never|hardly|barely|no|none|nothing|noone|nobody|(?:every|any|some)(?:one|body|thing)|every|each|any|all|some|one|other|another|else|who|whoever|what|whatever|it|you|we)(?!\\p{L}))\\p{L}{2,30})";
const LETTER =
  "(?:from|out of|in) (?:(?:the|that|this|her|his|their|my) |" + NAME + "['\u2019]s )(?:(?:last|latest|new) )?(?:e-?mail|mail|letter|message)(?: " + NAME + " (?:just )?sent(?: (?:me|us))?)?";
const VAULT = "(?:in|into|to) (?:(?:my|the|your) )?vault";
const SAVE = "(?:save|store|keep|add|put|move|copy)";
const LEAD = "(?:(?:yes|yep|ok|okay|sure|please|now|just|then|can you|could you|would you|will you) ){0,4}";
/** Testing them is asked for on its own at the site: these words give no yes for that, they only do not spoil this one. */
const TEST = `(?:(?: and)?(?: then)? (?:test|check|try) ${THEM}(?: out)?|(?: and)?(?: then)? (?:check|test|see) (?:that|if|whether) they work)?`;
const TAIL = "(?: (?:yourself|for me|without showing (?:me|them|it|them to me|it to me)|please|now|thanks|thank you)){0,4}";
/** One request: save them, or take them and then save them. */
const WHOLE = new RegExp(
  `^${LEAD}(?:(?:take|get|grab|copy) (?:${THEM}|${LOGINS})(?: ${LETTER})? (?:and )?${SAVE} ${THEM}(?: in| away)?(?: ${VAULT})?|${SAVE} (?:${THEM}|${LOGINS})(?: in(?= |$)(?! (?:the|that|this|her|his|their|my|your|vault)))?(?: ${LETTER})?(?: ${VAULT})?)${TAIL}${TEST}${TAIL}$`,
  "iu",
);
/** Said of a letter: "save the password" and "add it to my vault" may mean anything. */
const ABOUT = /\b(?:e-?mail|mail|letter|message)\b/i;
const ASKS = /\b(?:can|could|would|will) you\b/i;

/** The message as one line of plain words, or null when it can not be such a request. */
function plainly(body: string): string | null {
  if (body.length > MOST || /[\n>"\u201c\u201d]/.test(body.trim())) return null;
  const said = body
    .normalize("NFC")
    .replace(/[.!](?=\s|$)/g, " ")
    .replace(/[,\s]+/g, " ")
    .trim();
  const asks = said.endsWith("?");
  const plain = asks ? said.slice(0, -1).trimEnd() : said;
  return !asks || ASKS.test(plain) ? plain : null;
}

/** Is it that request, and is each name in it she, he, they, or written as a name? "The email hackers sent" and "the one wrongly sent" are not; a name in small letters gets the card. */
function named(request: RegExp, plain: string): boolean {
  const hit = request.exec(plain);
  // all in capitals: they say nothing about a name
  const loud = plain === plain.toUpperCase();
  return hit !== null && hit.slice(1).every((name) => name === undefined || /^(?:she|he|they)$/i.test(name) || (!loud && /^\p{Lu}/u.test(name)));
}

/** Is this message, whole, the request to save the logins of a letter? */
export function lettersAsked(body: string): boolean {
  const plain = plainly(body);
  return plain !== null && ABOUT.test(plain) && named(WHOLE, plain);
}

const LAST = "(?: (?:yourself|for me|please|pls|plz|now|thanks|thank you|na|bro|man|mate|ok|okay)){0,4}";
const ONE = "(?:it|that|this|(?:the|that|this|her|his|their|my) (?:login|password|login details|credentials))";
const MAIL = "(?:e-?mail|mail|letter|message)";
const OF = "(?:the|that|this|her|his|their|my|" + NAME + "['\u2019]s)";
const SENT = "(?: " + NAME + " (?:just )?sent(?: (?:me|us|you))?)";
/** "take it from the email na", "use the one she sent": where a form for a login already waits, that says where to take it from. */
const FROM_LETTER = new RegExp(
  `^${LEAD}(?:just )?(?:(?:take|get|grab|copy|pull|use|fill) ${ONE} (?:from|out of|in from) ${OF} (?:(?:last|latest|new) )?${MAIL}${SENT}?|use (?:the one|the login|the password|what)${SENT}|use the (?:one|login|password) (?:from|in) ${OF} ${MAIL}${SENT}?)${LAST}$`,
  "iu",
);

/** Is this message, whole, "take it from the email"? It means something only while a form for a login waits in that chat. */
export const formAsked = (body: string): boolean => {
  const said = plainly(body);
  return said !== null && named(FROM_LETTER, said);
};

export const LETTER_FORM = "letter:form:";
const LOGIN_FIELDS = /^(?:user_?name|user|e_?mail|login|pass_?word|pass|pwd|site|url|website|value)$/i;
/** Is what an agent asked for a login? A form for an API key never is, whatever stands in a letter. */
export const isLoginForm = (r: { name: string; fields: readonly string[]; service?: string | null }): boolean =>
  !r.service && r.fields.every((f) => LOGIN_FIELDS.test(f)) && (r.fields.some((f) => /^(?:pass_?word|pass|pwd)$/i.test(f)) || /(?:^|_)(?:login|password|credentials)(?:_|$)/i.test(r.name));

/** The yes the Gate keeps for it, and what the call that saves them asks for. One yes is one letter: it is spent with the first. */
export const LETTER_LOGINS = "letter:logins";

/** The asks of a message, with one more when it is that request. `forms` are the login forms that wait for this person in this chat: with exactly one, "take it from the email" is the yes for it. */
export function withLetter<A extends { act: string; target: string }>(body: string, asked: A[], forms: readonly string[] = []): (A | { act: string; target: string })[] {
  if (lettersAsked(body)) return [...asked, { act: "authority", target: LETTER_LOGINS }];
  return forms.length === 1 && formAsked(body) ? [...asked, { act: "authority", target: LETTER_FORM + forms[0]! }] : asked;
}
