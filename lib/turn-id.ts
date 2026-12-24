// The id of a transcript turn: trn_, a letter saying whose turn it is, and the engine id in lower-case letters and digits. The writer (the engine) and the reader that matches a saved
// turn to its message (the chat page) use this one rule.
export const turnIdOf = (who: "p" | "a", id: string): string => `trn_${who}${id.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
