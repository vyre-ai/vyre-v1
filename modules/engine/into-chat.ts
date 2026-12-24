// What is read to be handed to an agent says which chat it goes into. The server then marks that chat before the answer comes back when the words are from outside (kernel law 6,
// host/src/seams/text-source.ts): the read is the person's own, so without this nothing would know that an agent is about to see it.
export type ChatCall = (cap: string, input: unknown, as?: string, into?: string) => Promise<unknown>;

/** The same call, every read of it on its way into this chat. */
export const intoChat =
  (call: ChatCall, threadId: string): ChatCall =>
  (cap, input, as) =>
    call(cap, input, as, threadId);
