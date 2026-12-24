// Who a drafted mail is from and goes to, and what hangs on it, in one quiet line. The computer and the phone show the same one.
import { esc } from "../esc.ts";
import type { Head } from "./queries.ts";

export const headLine = (h: Head | undefined): string => {
  if (!h) return "";
  const part = (word: string, l: readonly string[]): string => (l.length ? `${word} ${l.join(", ")}.` : "");
  const all = [part("From", h.from ? [h.from] : []), part("To", h.to), part("Copy to", h.cc), part("Blind copy to", h.bcc), part("Files:", h.files)].filter(Boolean).join(" ");
  return all ? `<p class="grey sm whom">${esc(all)}</p>` : "";
};
