// The line a message from Home draws in the main chat: the agent starts clean below it. Its words are never shown; the screen leaves a space there and fades what stands above (fresh.css). The one thing it may carry to the screen is the name the chat had above it.

/** Only a line of Vyre's own counts: a person can type the same words. */
export const isFreshLine = (kind: string, body: string): boolean => kind === "system" && /^Fresh context\b/.test(body);

/** The name the older talk went by, said above it; "" when the line keeps none (modules/chat/handlers/fresh-context.ts writes it). */
export const nameAbove = (body: string): string => (body.startsWith("Fresh context. Above: ") ? body.slice("Fresh context. Above: ".length) : "");
