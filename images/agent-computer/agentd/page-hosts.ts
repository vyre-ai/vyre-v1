// Where a Vault value may be typed on an agent computer (K4). A page's script can read whatever is typed into it, so a key whose item names allowed hosts is typed only into a page on one of them: the page is
// the place the key is sent to. An item that names none keeps typing wherever the agent is (a login form on any site): that is a named gap.

/** The exact host of a page address, lower case, or null when it is not an http(s) page. */
export function hostOfPage(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname.toLowerCase().replace(/\.$/, "") : null;
  } catch {
    return null;
  }
}

/** May a value whose item allows `hosts` be typed into the page at `url`? No hosts named: yes (the gap). Hosts named: only a page on exactly one of them. */
export function pageMayTake(hosts: readonly string[], url: string | null): boolean {
  if (hosts.length === 0) return true;
  if (url === null) return false;
  const h = hostOfPage(url);
  return h !== null && hosts.includes(h);
}
