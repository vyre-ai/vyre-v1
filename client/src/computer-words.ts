// The one place that names the computer a person is on. No screen writes "this Mac" by hand.

export interface ComputerFacts {
  /** The computer's own name, when the Space knows it. */
  name?: string | undefined;
  /** The hardware model, when something that can read it says so (a browser cannot). */
  model?: string | undefined;
  /** Vyre lives on a server, not on the computer in front of the person. */
  server?: boolean | undefined;
  userAgent?: string | undefined;
  platform?: string | undefined;
  /** navigator.maxTouchPoints: an iPad calls itself a Mac and only this tells them apart. */
  touchPoints?: number | undefined;
}

export interface ComputerWords {
  this: string;
  your: string;
  /** The program that shows files, or "your files" when we are not sure which. */
  files: string;
}

const words = (noun: string, files = "your files"): ComputerWords => ({ this: `this ${noun}`, your: `your ${noun}`, files });

interface Nav {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

export function computerWords(facts: ComputerFacts = {}): ComputerWords {
  if (facts.server) return { this: "your server", your: "your server", files: "your files" };
  const nav: Nav = (globalThis as { navigator?: Nav }).navigator ?? {};
  const told = facts.userAgent !== undefined || facts.platform !== undefined;
  const text = told ? `${facts.platform ?? ""} ${facts.userAgent ?? ""}` : `${nav.platform ?? ""} ${nav.userAgent ?? ""}`;
  const touch = facts.touchPoints ?? (told ? 0 : (nav.maxTouchPoints ?? 0));
  const mac = /Mac/.test(text);
  if (/iPhone|iPad|iPod|Android/.test(text) || (mac && touch > 1)) return { this: "your computer", your: "your computer", files: "your files" };
  const found = mac
    ? words(/MacBook/i.test(facts.model ?? "") ? "MacBook" : "Mac", "Finder")
    : /Win/.test(text)
      ? words("PC", "File Explorer")
      : /Linux/.test(text)
        ? words("Linux computer")
        : words("computer");
  const name = facts.name?.trim();
  return name ? { ...found, this: name, your: name } : found;
}

export const sentenceStart = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** For sentences about the computer Vyre itself runs on (it sleeps, a model is on it). A page that came from somewhere else must not call that "this Mac". */
export function homeWords(facts: ComputerFacts & { host?: string | undefined } = {}): ComputerWords {
  const host = facts.host ?? (globalThis as { location?: { hostname?: string } }).location?.hostname ?? "";
  const here = host === "" || host === "127.0.0.1" || host === "[::1]" || host === "localhost" || host.endsWith(".localhost");
  return here ? computerWords(facts) : { this: "the computer Vyre runs on", your: "the computer Vyre runs on", files: "your files" };
}
