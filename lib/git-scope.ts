// Did the person name a GitHub repository in the chat themselves? The host's git door (host/src/seams/git-reach.ts) asks this at every use, so a person who left the chat stops counting at once.

export interface SaidMessage {
  author?: { kind?: string; id?: string };
  kind?: string;
  body?: string;
  blocks?: Array<{ type?: string }>;
  via?: unknown;
  filledBy?: unknown;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** Does this text name exactly this repository: owner/repo, or its GitHub address? Never a longer name that only starts or ends the same. */
export function names(text: string, repo: string): boolean {
  return new RegExp(
    `(?:^|[^A-Za-z0-9_./@:-])(?:(?:https?:\\/\\/|ssh:\\/\\/git@|git@)?(?:www\\.)?github\\.com[/:])?${escape(repo)}(?:\\.git)?(?![A-Za-z0-9_-])(?!\\.[A-Za-z0-9])`,
    "i",
  ).test(text);
}

/** Did the person type it themselves? Not a message an automation or an agent sent in their name, and not a job handed over from another chat. */
export function saidBy(m: SaidMessage, person: string): boolean {
  return (
    m.author?.kind === "person" &&
    m.author.id === person &&
    m.kind === "text" &&
    m.via === undefined &&
    m.filledBy === undefined &&
    !m.blocks?.some((b) => b.type === "helper" || b.type === "crew_result")
  );
}
