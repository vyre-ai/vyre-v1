// A module that is not part of this Space has no host call to answer. That is the one failure a caller may take for "there is nothing there"; every other failure is a real one and goes on up.
export class NoHostCall extends Error {
  constructor(name: string) {
    super(`no host call named ${name}`);
    this.name = "NoHostCall";
  }
}

/** The answer of a host call, or `none` when no module answers to it here. */
export async function ifLive<T>(answer: Promise<unknown>, none: T): Promise<T> {
  try {
    return (await answer) as T;
  } catch (e) {
    if (e instanceof NoHostCall) return none;
    throw e;
  }
}
