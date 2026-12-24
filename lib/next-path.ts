// Where a person was going before a sign-in: a path on that same site, never another address. It is read the way a browser reads it, because a browser drops tabs and line breaks and takes "\" for "/".
const HERE = "https://site.invalid";
const MOST = 2000;

/** The path to go on to, or "/" when the value names another address, one of Vyre's own pages on that site, or nothing. */
export function nextPathOf(value: string | null | undefined): string {
  if (!value || value.length > MOST || !value.startsWith("/") || value.includes("\\")) return "/";
  let url: URL;
  try {
    url = new URL(value, HERE);
  } catch {
    return "/";
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  // "/x/..//other.example" reads as the path "//other.example", which is an address again when it is sent
  if (url.origin !== HERE || path.startsWith("//") || path.startsWith("/__vyre/")) return "/";
  return path;
}
