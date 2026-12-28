// Where the page in the sign-in panel really is, read from the browser. The agent only says which site it expects, and that may be wrong: a page can fool it.
export interface Address {
  host: string;
  /** The rest of the address, after the host. */
  rest: string;
  /** What to say before the person types, or nothing when the page is on the expected site. */
  warn: string;
  /** The expected site is a web name and the page is somewhere else. */
  other: boolean;
}

const CHECK = "Check this address before you type your password.";

/** A web name ("accounts.google.com", with or without "https://" and a path) as the browser writes it; "" for other words ("Harbor Quotes"). */
function hostOf(words: string): string {
  const w = words.trim();
  if (!/^(https?:\/\/)?[^\s/@]+\.[^\s/@.]{2,}(\/\S*)?$/i.test(w)) return "";
  const full = w.includes("://") ? w : `https://${w}`;
  return URL.canParse(full) ? new URL(full).hostname : "";
}

export function addressOf(url: string, site: string): Address {
  // an address the browser does not understand is shown as it came
  const u = URL.canParse(url) ? new URL(url) : null;
  if (!u?.hostname) return { host: url.length > 60 ? `${url.slice(0, 60)}…` : url, rest: "", warn: CHECK, other: false };
  const host = u.host;
  const rest = u.pathname === "/" ? "" : u.pathname;
  const want = hostOf(site);
  if (!want) return { host, rest, warn: CHECK, other: false };
  const same = u.hostname === want || u.hostname.endsWith(`.${want}`);
  if (!same) return { host, rest, warn: `This is not ${want}. Do not type a password here unless you trust ${host}.`, other: true };
  return { host, rest, warn: u.protocol === "https:" ? "" : CHECK, other: false };
}
