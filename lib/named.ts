// Whom a person names, for Never ask: the only addresses an agent may still write to by itself after it read outside words. The rule reads an order, not its exceptions (lead, 22 Dec): a message counts
// only when all of it is one plain order, from the first word to the last. Whatever does not fit the pattern names nobody, and the agent asks. One question too many is cheap, one mail too many is not.
// One thing no pattern can see: a pasted order with nothing around it reads like the person's own.
import { ADDRESS, addressesIn } from "./asked.ts";
import { KINDS, SUBJECTS, THINGS } from "./thing-words.ts";

/** Longer than this is a text, not an order. It also bounds every pattern below. */
const LONGEST = 400;
const words = (list: string): string => list.trim().split(/\s+/).join("|");
const cased = (list: string): string => words(list).replace(/(^|\|)([a-z])/g, (_, bar: string, c: string) => `${bar}[${c.toUpperCase()}${c}]`);

/** One of these anywhere, and the message is more than an order: a no, a but, a wait, a condition, somebody else's words, or a doubt. The common ones of other languages stand here too. */
export const DOUBT = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${words(`
  no not dont cannot never none nobody nothing nope nah without except instead unless until till if whether but however though although yet once when whenever before after while during
  wait hold later stop cancel undo skip ignore forget avoid block remove delete refuse only almost maybe perhaps might should would could supposed pretend
  scam scams scammer fraud fake phishing spam joke joking kidding trick trap hoax lie lies wrong mistake
  pending provided providing assuming subject conditional conditionally contingent depending depends upon approval approve approves approved permission
  says said asks asked writes wrote tells told want wants wanted claim claims claimed ordered according quoting apparently allegedly supposedly
  nein nicht kein keine erst wenn aber warte später sagt non ne pas mais attends si nunca jamás jamais pero espera cuando não nao mas nie niet niets geen maar wacht als dit
`)}|\p{L}+n['’]t)(?![\p{L}\p{N}])`,
  "iu",
);

const WORD = String.raw`[\p{L}\p{N}$€£%#][\p{L}\p{N}$€£%#'’:./+&-]{0,40}(?<![:./])`;
const NAME = String.raw`\p{Lu}[\p{L}'’.-]{0,40}`;
/** An address, alone or with the name it belongs to: "Lee Jones <lee@...>", "Lee (lee@...)", "Lee at lee@...", "the landlord at lee@...". */
const WHO = String.raw`(?:(?:${NAME}\s){1,3}(?:<${ADDRESS}>|\(${ADDRESS}\)|at\s${ADDRESS})|(?:the|our|my)(?:\s[\p{L}-]{2,20}){1,3}\sat\s${ADDRESS}|${ADDRESS})`;
const WHOM = String.raw`(?<whom>${WHO}(?:(?:,(?:\sand)?|\sand|\s&)(?:\s(?:to|cc))?\s${WHO}){0,9})`;

const THE = "the|a|an|my|our|your|his|her|their|this|that|these|those|all";
// a word that starts another thing, or an old mail, does not stand in what is sent
const BREAKS = words(`${THE.replaceAll("|", " ")} and or of by to in on at about with is are was were be been has have had did does do will must can may he she they we i you it me us him them who which what why how
  reply replies answer answers response responses mail mails email emails message messages call calls complaint complaints copy forwarding sent went paid gave given written addressed goes go belongs came come`);
/** Another day than today. "The rota for next week" is a thing; "the list tomorrow" and "the list from Monday" are an order for later. */
const DAY = words("tomorrow monday tuesday wednesday thursday friday saturday sunday next january february march april may june july august september october november december");
const THING_WORD = String.raw`(?!(?:${BREAKS}|for|from|[Tt]omorrow)\s)${WORD}`;
// the thing itself is always a word this rule knows: "the list tomorrow to", "the list stinks to" and "the payment to" are no plain order
const KNOWN_THING = cased(THINGS);
const KNOWN_KIND = cased(KINDS);
const FROM = String.raw`(?:\s(?:for|from(?!\s(?:${cased(DAY.replaceAll("|", " "))})\s))\s(?:(?:${THE})\s)?${THING_WORD}(?:\s${THING_WORD}){0,2}(?<!ed))`;
const NOUN = String.raw`(?:${THING_WORD}\s){0,4}(?:${KNOWN_THING})(?:\sattached)?${FROM}?`;
const THING = String.raw`(?:it|this|that|them|these|those|everything|(?:${THE})\s${NOUN}|a\s(?:short\s|quick\s)?(?:reply|message|letter|copy))`;
const BARE_THING = String.raw`(?:${THING}|${NOUN})`; // "send photos to", "forward Tuesday's thread to"

// what comes after the address could be a remark about it ("the list worries me"), so there every word is one this rule knows, and none of them says anything
const known = (last: string): string =>
  String.raw`(?:(?:the|a|an|my|our|your)\s(?:${THING_WORD}\s)?|(?:this|these)\s)?(?:(?:${KNOWN_KIND}|${KNOWN_THING})(?:['’]s)?\s){0,3}(?:${last})(?:\s(?:for|of)\s(?:(?:the|our|my)\s)?(?:(?:${KNOWN_KIND})\s){0,2}(?:${KNOWN_KIND}|${KNOWN_THING}))?(?:\sattached)?`;
const KNOWN = known(KNOWN_THING);
/** What the mail says. After "saying" or "that we" all of it is the text of the mail, whatever the words; a comma, a second sentence or a word of doubt ends the rule. */
const TEXT = String.raw`${WORD}(?:\s${WORD}){0,24}`;
const SAID = String.raw`(?:saying\s(?:that\s)?|(?:and|to)\s(?:tell|let|remind)\s(?:him|her|them)\s(?:know\s)?(?:(?:that|about|to)\s)?|(?:and|to)\sask\s(?:him|her|them)\s(?:to|for)\s|asking\s(?:(?:him|her|them)\s)?(?:for|to)\s|(?:and|to)\s(?:confirm|say)\s(?:that\s)?|that\s(?=(?:the|a|an|my|our|your|we|we['’](?:re|ve|ll)|I|I['’](?:m|ve|ll)|you|he|she|they|it)\s))${TEXT}`;
const WHEN = String.raw`(?:\s(?:today|now|right\snow|right\saway|asap|again|(?:every|each)\s(?:day|week|month|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)))`;
/** What a letter is about: only words this rule knows, ending in a thing or a subject. */
const TOPIC = String.raw`(?:about|for)\s${known(`${KNOWN_THING}|${cased(SUBJECTS)}`)}(?=[\s,.!]|$)`;
const FREE = String.raw`(?!(?:${words("is are was were be been has have had do does did came made gave got went looks seems which who what he she they you tomorrow i me my we us our as by with moment soon")})(?:\s|[.!]?$))${WORD}`;
/** "the room is booked": the whole of it is what the other one is told. */
const STATES = String.raw`(?:that\s)?${FREE}(?:\s${FREE}){0,7}\s(?:is|are|was|were|has|have|will)\s${TEXT}`;
const AFTER = String.raw`(?:\s(?:with\s|about\s)?${KNOWN}(?=[\s,.!]|$)|\sand\sattach\s${KNOWN}(?=[\s,.!]|$)|\s(?:it|this)|:\s[Hh]ere(?:['’]s|\sis|\sare)\s${KNOWN}(?=[\s,.!]|$))?${WHEN}{0,2}|\s${SAID}|\s${TOPIC}`;

// "@Writer please", "yes, then": may stand before an order. A greeting may not: a pasted mail opens with one.
const BEFORE = String.raw`(?:@[\w.-]{1,60}(?:\s[A-Z][\w.-]{0,40}){0,2}[,:]?\s)?(?:(?:${cased("please pls yes ok okay now then also")}|[Cc](?:an|ould)\s(?:you|u)),?\s){0,3}`;
const LETTER = String.raw`(?:an?|one)\s(?:short\s|quick\s)?(?:email|e-mail|mail|text|text\smessage|sms|message|reply|note|reminder|apology|invitation|update|follow-up|heads-up|thank[\s-]you(?:\snote)?)`;
const GO = String.raw`(?:(?:${cased("send forward")})\s(?:(?:${BARE_THING}|${LETTER})\s)?to|(?:${cased("shoot drop")})\s${LETTER}\sto|(?:${cased("email e-mail mail text")})\s${THING}\sto|(?:${cased("reply respond write")})\sto|(?:${cased("email e-mail mail text sms message send answer ping tell notify")}))`;
const END = String.raw`(?:,?\s(?:please|pls|thanks|thank\syou))?[.!]?$`;
const ORDERS = [
  String.raw`${GO}\s${WHOM}(?:${AFTER})`,
  String.raw`(?:${cased("tell notify text message")})\s${WHOM}\s${STATES}`,
  String.raw`(?:${cased("let")})\s${WHOM}\sknow\s(?:${STATES}|${TOPIC})`,
].map((order) => new RegExp(`^${BEFORE}${order}${END}`, "u"));

/** The addresses and numbers this message orders something sent to; none unless all of it is one plain order. */
export function namedIn(body: string): string[] {
  const text = body.trim();
  if (text.length > LONGEST || text.includes("\n")) return [];
  const line = text.replace(/\s+/g, " ").replace(/(?<!\S)(Mrs?|Ms|Dr)\. /g, "$1 ");
  const whom = ORDERS.map((order) => order.exec(line)?.groups?.["whom"]).find((found) => found !== undefined);
  if (whom === undefined) return [];
  const all = new Set(addressesIn(line));
  const named = new Set(addressesIn(whom));
  // an address in the words of the mail is somebody the mail is about, or a second one to write to: not clear, so nobody
  if ([...all].some((a) => !named.has(a)) || DOUBT.test(line.replace(new RegExp(ADDRESS, "g"), " "))) return [];
  return [...named];
}

// "Change Dana's email to ...": whose address it is, by name or as "her", never "our" or "my", because that is how a stranger's mail asks for it
const WHOSE = String.raw`(?:his|her|their|(?:${NAME}\s){0,2}\p{Lu}[\p{L}.-]{0,40}['’]s?|[Tt]he\s(?:[\p{L}-]{2,20}\s){0,2}[\p{L}-]{2,20}['’]s?)`;
const CONTACT = String.raw`(?:(?:new|main|other|second|work|home|private|personal|business|mobile|billing)\s)?(?:e-?mail|mail|phone|mobile|telephone|cell|contact)(?:\s(?:address|number))?`;
const CHANGES = [
  String.raw`(?:${cased("change update set correct replace")})\s(?:${WHOSE}\s${CONTACT}|the\s${CONTACT}\s(?:of|for)\s(?:${NAME}\s?){1,3}(?<!\s))(?:\sfrom\s(?<old>${ADDRESS}))?\s(?:to|with)\s(?<to>${ADDRESS})`,
  String.raw`(?:${cased("save add use put set")})\s(?<to>${ADDRESS})\sas\s${WHOSE}\s${CONTACT}`,
  String.raw`(?:${cased("save add put")})\s(?<to>${ADDRESS})\s(?:to|on|in)\s${WHOSE}\s(?:contact|record|card|details|profile)`,
].map((order) => new RegExp(`^${BEFORE}${order}${END}`, "u"));

/** The new address this message orders put on a contact; none unless all of it is one plain order. It orders no mail, and an order to mail orders no change. */
export function changedIn(body: string): string[] {
  const text = body.trim();
  if (text.length > LONGEST || text.includes("\n")) return [];
  const line = text.replace(/\s+/g, " ");
  const found = CHANGES.map((order) => order.exec(line)?.groups).find((g) => g !== undefined);
  if (found === undefined || DOUBT.test(line.replace(new RegExp(ADDRESS, "g"), " "))) return [];
  return addressesIn(found["to"] ?? "");
}

const FINE = new RegExp(
  `^(?:(?:${words("thanks thank you ok okay yes yep please great good perfect nice cool(?!\\s+it) super go ahead sounds looks fine sure done it now exactly right well very much so")}|👍|🙏|👌)[\\s,.!]*)+$`,
  "iu",
);
/**
 * What a next message ends of the orders before it, in the same chat. An order is for the job it was given with: once a mail went out, only thanks leaves it standing. One that has not gone out yet also
 * stands beside another plain order. Anything else may be a change of mind, in any language, so all of it is asked again.
 */
export function endsIn(body: string): "none" | "sent" | "all" {
  const text = body.trim();
  // a text too long to read whole is never thanks: what stands behind the thanks may be a stop
  if (text.length <= LONGEST && FINE.test(text)) return "none";
  return namedIn(body).length > 0 || changedIn(body).length > 0 ? "sent" : "all";
}

const GREETING = /^(?:hi|hello|hey|good (?:morning|afternoon|evening|night))(?: (?:there|again))?[\s.!]*$/i;
/** Nothing but thanks, a yes or a greeting. On Home only this leaves the orders of waiting jobs alone. */
export const smallTalk = (body: string): boolean => endsIn(body) === "none" || GREETING.test(body.trim());
