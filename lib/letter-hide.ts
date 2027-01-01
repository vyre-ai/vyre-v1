// What somebody behind an agent may read of the mail: passwords are replaced in every text a mail read hands back, but for a person's own agent in a turn whose message asked (host/src/seams/agent-read.ts `ownAsk`).
// Mailed codes and sign-in links stay readable until the Vault can fill them, so an agent asked to sign in is not left stuck.
// Applied by the read gate (host/src/seams/agent-read.ts). Too much rather than too little.
import { hideLogins } from "./letter-logins.ts";
import { charsetOf, decodePart, htmlToText } from "./mail-parse.ts";

export const hideText = (text: string): string => hideLogins(text, { keepCodes: true });

const MARKUP = /<(?:!doctype|!--|\/?[a-z][a-z0-9]{0,15}[\s/>])/iu;
/** A password split by tags is found in the words and missed in the markup: a letter whose words hide something is handed over as those words. */
function hideString(s: string): string {
  if (!MARKUP.test(s)) return hideText(s);
  const words = htmlToText(s);
  const hidden = hideText(words);
  return hidden === words ? hideText(s) : hidden;
}

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
/** Names and addresses a program uses: changing one would break the next call. */
const MACHINE = /(?:^id|Id|Ids|url|Url|href|cursor|Cursor|Token|email|address)$/u;
const BASE64 = /^[A-Za-z0-9+/_-]{8,}={0,2}$/u;

/** A body or attachment as a provider sends it. Left as it is unless it is text with something to hide. */
function hideEncoded(data: string, charset: string | null): string {
  if (!BASE64.test(data)) return hideString(data);
  const words = decodePart(data, { base64url: true, charset });
  if (words.includes("\u0000") || (words.match(/\uFFFD/g)?.length ?? 0) > words.length / 50) return data;
  const hidden = hideString(words);
  return hidden === words ? data : Buffer.from(hidden, "utf8").toString("base64url");
}

const contentType = (part: Row): string => {
  const headers = Array.isArray(part["headers"]) ? part["headers"].filter(isRow) : [];
  const value = headers.find((h) => String(h["name"]).toLowerCase() === "content-type")?.["value"];
  return typeof value === "string" ? value : "";
};

/** A part that was written again is UTF-8, whatever it came as. */
const hideHeader = (h: unknown): unknown => {
  if (!isRow(h) || typeof h["value"] !== "string") return h;
  const value = String(h["name"]).toLowerCase() === "content-type" ? h["value"].replace(/charset=[^;]+/i, "charset=utf-8") : hideText(h["value"]);
  return { ...h, value };
};

/** Every text in what a mail read gave back, hidden where it must be. */
export function hideForAgent(output: unknown, charset: string | null = null): unknown {
  if (typeof output === "string") return hideString(output);
  if (Array.isArray(output)) return output.map((v) => hideForAgent(v));
  if (!isRow(output) || output instanceof Uint8Array || output instanceof Date) return output;
  const own = charsetOf(contentType(output)) ?? charset;
  const out: Row = {};
  for (const [key, v] of Object.entries(output)) {
    if (key === "raw") continue; // the whole letter once more, unread
    if (typeof v === "string" && (key === "data" || key === "contentBytes")) out[key] = hideEncoded(v, own);
    else if (typeof v === "string" && MACHINE.test(key)) out[key] = v;
    else if (key === "headers" && Array.isArray(v)) out[key] = v.map(hideHeader);
    else out[key] = hideForAgent(v, own);
  }
  return out;
}
