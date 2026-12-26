// The line a message from Home draws in the main chat: the agent starts clean below it. It is never shown as words; the screen leaves a space there and fades what stands above (fresh.css).

/** Only a line of Vyre's own counts: a person can type the same words. */
export const isFreshLine = (kind: string, body: string): boolean => kind === "system" && /^Fresh context\b/.test(body);
