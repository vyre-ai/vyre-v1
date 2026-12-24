// An invite as a person receives it: the address it opens at, and the email that carries it. Both the app and the 2.0 screens use these.

export const isLocalHost = (host: string): boolean =>
  host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host) || host === "0.0.0.0";

export const webOrigin = (raw: string | null | undefined): URL | null => {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname !== "" ? u : null;
  } catch {
    return null;
  }
};

/**
 * An invite or join link as the Space is actually reached. The Space writes the link from its own address and always says https: for a Space reached over plain http (127.0.0.1, a LAN address) that link opens
 * nothing. When the link's host is this page's own host (or a loopback or local name, which can only mean this page's Space), the scheme is the page's; the host and port stay the Space's own address.
 * A public host, and a page that is not a web page (the desktop app), keep the link as made.
 */
export function reachedLink(
  link: string,
  page: string | undefined = (globalThis as { location?: { origin?: string } }).location?.origin,
): string {
  const here = webOrigin(page);
  if (!here || here.hostname.toLowerCase() === "tauri.localhost") return link;
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return link;
  }
  const host = u.hostname.toLowerCase();
  if (host !== here.hostname.toLowerCase() && !(isLocalHost(host) && isLocalHost(here.hostname.toLowerCase())))
    return link;
  u.protocol = here.protocol;
  return u.toString();
}

// ---- email the invites

export interface InviteDraft {
  to: string;
  name?: string;
  subject: string;
  text: string;
}

/** One email per invited person: their link, who invited them, and a line on what Vyre is. Nothing is sent by drafting. */
export function draftInvites(
  invited: readonly { email: string; link: string }[],
  names: ReadonlyMap<string, string>,
  by: string,
  space: string,
): InviteDraft[] {
  return invited.map((i) => {
    const name = names.get(i.email);
    return {
      to: i.email,
      ...(name ? { name } : {}),
      subject: `${by} invited you to ${space} on Vyre`,
      text: `${name ? `Hi ${name.split(" ")[0]},` : "Hi,"}\n\n${by} invited you to join ${space} on Vyre, a shared workspace where your team and its AI assistants work together.\n\nOpen this link to set up your account:\n${i.link}\n\nThe link works once and expires. If you were not expecting this, you can ignore it.\n`,
    };
  });
}
