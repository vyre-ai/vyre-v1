// The formatting a goal may send without asking (lib/grants.ts opensIn). Not a search for ways to hide a link: only what is read here in full goes, and anything else asks.

const TAGS = new Set("html head body meta title style a img p div span br hr b strong i em u s strike sub sup small big code pre blockquote center font ul ol li dl dt dd table thead tbody tfoot tr td th caption colgroup col h1 h2 h3 h4 h5 h6".split(" "));
const ATTRS = new Set("href src style class id alt title width height align valign color face size border cellpadding cellspacing bgcolor colspan rowspan span lang dir charset name content type target rel role start xmlns".split(" "));
/** Tags inside a line: the words on both sides read as one. Every other tag parts them. */
const INLINE = new Set("a span b strong i em u s strike sub sup small big code font".split(" "));
// A browser parts a tag only at these five. A hard space, which \s also takes, is to it part of the name.
const DOCTYPE = /^<!doctype[ \t\n\f\r]+html(?:[ \t\n\f\r]+public[ \t\n\f\r]+"-\/\/W3C\/\/DTD X?HTML [\d.]+(?: (?:Transitional|Strict|Frameset))?\/\/EN"(?:[ \t\n\f\r]+"http:\/\/www\.w3\.org\/TR\/[a-z0-9\/-]+\.dtd")?)?[ \t\n\f\r]*>/i;
const COMMENT = /^<!--(?!-?>)([^<>]*?)-->/;
const END = /^<\/([a-z][a-z0-9]*)[ \t\n\f\r]*>/i;
const START = /^<([a-z][a-z0-9]*)((?:[ \t\n\f\r]+[a-z][a-z-]*(?:[ \t\n\f\r]*=[ \t\n\f\r]*(?:"[^"]*"|\x27[^\x27]*\x27|[a-z0-9%#_-]+(?=[ \t\n\f\r/>])))?)*)[ \t\n\f\r]*\/?>/i;
const ATTR = /([a-z][a-z-]*)(?:[ \t\n\f\r]*=[ \t\n\f\r]*(?:"([^"]*)"|\x27([^\x27]*)\x27|([a-z0-9%#_-]+)))?/gi;

/** The accented letters and signs of HTML's first table, 160 to 255 in order. */
const LATIN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const CODES = new Map<string, string>([
  ...LATIN.map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
  ...Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", bull: "\u2022", euro: "\u20ac", trade: "\u2122" }),
]);
/** A browser reads these even with no ";" after them, so what follows joins on. */
const UNCLOSED = new RegExp(`&(?:${[...LATIN, "amp", "AMP", "lt", "LT", "gt", "GT", "quot", "QUOT", "COPY", "REG"].join("|")})(?!;)`);

/** Words with their named codes read as a reader sees them; null when one can not be read here. A code written as a number is refused before this (lib/grants.ts). */
export function decoded(words: string): string | null {
  // "&region=eu" in an address is one of its own settings, not a code
  if (UNCLOSED.test(words.replace(/&[a-z][\w-]*=/gi, "="))) return null;
  let unknown = false;
  const out = words.replace(/&([a-z][a-z0-9]*);/gi, (_, name: string) => CODES.get(name) ?? ((unknown = true), ""));
  return unknown ? null : out;
}

/** Styling that writes its own words onto the page, where two halves of an address read as one: any "content", and a quoted string where a list mark or a quote sign is set. */
const WRITES = /(?<![\w.#-])(?:-[a-z]+-)?(?:content\s*:|(?:list-style(?:-type)?|quotes|text-emphasis(?:-style)?|text-overflow|hyphenate-character)\s*:[^;{}:"']*["'])/i;

/** Styling that can load nothing and writes nothing: no comments, escapes, at-rules or address, and no function but a colour or a sum. A comment asks rather than being read around. */
export function plainStyle(css: string): boolean {
  return !WRITES.test(css) && !/[\\@<]|\/\/|\/\*/.test(css) && !/(?<!(?<![\w-])(?:rgb|rgba|hsl|hsla|calc))\(/i.test(css);
}

/** Styling as words: a size like 1.5em is not the name of a site. */
const unsized = (css: string): string => css.replace(/(?<![\w.-])\d*\.\d+(?:px|em|rem|pt|ex|vh|vw)?(?![\w.-])/gi, "");

/** The whole address a link or picture opens; "" for one that stays in the mail; null for one that can not be taken as written. */
function address(tag: string, attr: string, value: string): string | null {
  const s = value.replace(/[\t\n\r]/g, "").replace(/^[ \f]+|[ \f]+$/g, "");
  if ((attr === "href" && /^#[\w-]*$/.test(s)) || (attr === "src" && /^cid:[\w.@-]+$/i.test(s))) return "";
  if (attr === "href" ? tag !== "a" : tag !== "img") return null;
  const scheme = attr === "href" ? /^(?:https?:\/\/|mailto:|tel:)/i : /^https?:\/\//i;
  // trailing punctuation would be trimmed off before it is compared, so it could carry words of its own
  if (!scheme.test(s) || /[\s\\"\x27`<>]|&(?!amp;)[a-z]|[)\].,;:!?]$/i.test(s)) return null;
  return s.replaceAll("&amp;", "&");
}

export interface Markup {
  /** What a reader sees, and what a comment or a tag's own fields say: in a plain-text mail all of it is seen. */
  words: string;
  /** What is inside the style blocks: seen only where the formatting is not drawn. */
  sheets: string;
  /** Every address a link or picture opens, whole. */
  links: string[];
}

/** Null when anything in it is not on the lists above. */
export function readMarkup(source: string): Markup | null {
  const links: string[] = [];
  const said: string[] = [];
  const sheets: string[] = [];
  let words = "";
  let rest = source;
  while (rest !== "") {
    const at = rest.search(/<[a-z!\/?]/i);
    if (at !== 0) {
      words += at < 0 ? rest : rest.slice(0, at);
      rest = at < 0 ? "" : rest.slice(at);
      continue;
    }
    const doctype = DOCTYPE.exec(rest),
      comment = COMMENT.exec(rest),
      end = END.exec(rest),
      start = START.exec(rest);
    const found = doctype ?? comment ?? end ?? start;
    if (!found) return null;
    rest = rest.slice(found[0].length);
    if (comment) said.push(comment[1] ?? "");
    if (doctype || comment) continue;
    const tag = (found[1] ?? "").toLowerCase();
    if (!TAGS.has(tag)) return null;
    if (!INLINE.has(tag)) words += " ";
    if (end) continue;
    for (const a of (found[2] ?? "").matchAll(ATTR)) {
      const name = (a[1] ?? "").toLowerCase();
      const value = a[2] ?? a[3] ?? a[4] ?? "";
      if (!ATTRS.has(name) || (name === "style" && !plainStyle(decoded(value) ?? "\\"))) return null;
      if (name === "href" || name === "src") {
        const link = address(tag, name, value);
        if (link === null) return null;
        if (link !== "") links.push(link);
      } else if (!(name === "xmlns" && value === "http://www.w3.org/1999/xhtml")) said.push(name === "style" ? unsized(value) : value);
    }
    // a browser reads what is inside these as plain words up to their own end, whatever looks like a tag in there
    if (tag === "style" || tag === "title") {
      const close = rest.indexOf("<");
      const inside = rest.slice(0, close);
      if (close < 0 || !new RegExp(`^</${tag}[ \\t\\n\\f\\r]*>`, "i").test(rest.slice(close)) || (tag === "style" && !plainStyle(inside))) return null;
      (tag === "style" ? sheets : said).push(tag === "style" ? unsized(inside) : inside);
      rest = rest.slice(close);
    }
  }
  return { words: [words, ...said].join(" "), sheets: sheets.join(" "), links };
}
