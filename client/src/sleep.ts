// The one plain wait for product code that must try again later. A caller takes it as a default, so a test can pass its own.
export const sleep = (ms: number): Promise<void> => new Promise((done) => void setTimeout(done, ms)); // standard-ok: a real back-off; a caller may pass its own, and tests do
