// What the silent check read of a file before it is put on a person's computer, so that what is then written there is that and no newer words.

const judged = new WeakMap<object, Buffer>();
/** A short mark of this very content: a yes to a file the check could not read is a yes to it as it is now. */
export const judgedMark = async (bytes: Buffer): Promise<string> => Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))).toString("hex").slice(0, 12);
/** Kept by the call's own input: the Gate, the lock and the handler get the same object. */
export const noteJudged = (input: object, bytes: Buffer): void => void judged.set(input, bytes);
/** False when the check read this call's file and these are not the bytes it read. */
export const stillJudged = (input: object, bytes: Buffer): boolean => judged.get(input)?.equals(bytes) ?? true;
