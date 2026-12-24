// ctx.copy(text): the one way a surface puts words on the clipboard. The host owns the clipboard; the surface never touches it.
// The words may still be on their way (a page the Space is writing): Safari only allows a copy that is started by the press itself, so the promise is handed to the clipboard at once.

export type Copy = (text: string | Promise<string>) => Promise<void>;

/** The part of the browser this needs (a test gives it a fake). */
export interface CopyEnv {
  clipboard?: { writeText(t: string): Promise<void>; write?(items: unknown[]): Promise<void> } | undefined;
  item?: (new (parts: Record<string, Promise<Blob>>) => unknown) | undefined;
}

const page = (): CopyEnv => {
  const g = globalThis as unknown as { navigator?: { clipboard?: CopyEnv["clipboard"] }; ClipboardItem?: CopyEnv["item"] };
  return { clipboard: g.navigator?.clipboard, item: g.ClipboardItem };
};

export const createCopy = (env: () => CopyEnv = page): Copy => async (text) => {
  const { clipboard, item: Item } = env();
  if (!clipboard) throw new Error("This browser has no clipboard here.");
  if (Item && clipboard.write) {
    const blob = Promise.resolve(text).then((t) => new Blob([t], { type: "text/plain" }));
    return clipboard.write([new Item({ "text/plain": blob })]);
  }
  return clipboard.writeText(await text);
};
