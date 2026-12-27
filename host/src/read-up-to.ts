// Reads a request body up to a limit. What is over the limit is not kept, but it is read and thrown away: a connection that is left half read never answers the next request on it. That has its own limits, so nobody can keep the server busy with a body that never ends.
import type http from "node:http";

const REST = { restBytes: 64 * 1024 * 1024, restMs: 30_000 };

/** `ended: false` = the rest was not read to its end. Answer with `connection: close`. */
export type ReadUpTo = { ok: true; body: Buffer } | { ok: false; ended: boolean };

export function readUpTo(req: http.IncomingMessage, max: number, rest: { restBytes: number; restMs: number } = REST): Promise<ReadUpTo> {
  return new Promise((resolve, reject) => {
    if (req.destroyed) return reject(new Error("the connection closed before the request was whole"));
    let chunks: Buffer[] = [];
    let size = 0;
    let timer: NodeJS.Timeout | undefined;
    const stop = (): void => {
      clearTimeout(timer);
      req.off("data", onData).off("end", onEnd).off("close", onClose);
    };
    const giveUp = (): void => {
      stop();
      req.pause();
      resolve({ ok: false, ended: false });
    };
    const onData = (c: Buffer): void => {
      size += c.length;
      if (size <= max) {
        chunks.push(c);
        return;
      }
      chunks = [];
      timer ??= setTimeout(() => giveUp(), rest.restMs);
      if (size > max + rest.restBytes) giveUp();
    };
    const onEnd = (): void => {
      stop();
      resolve(size > max ? { ok: false, ended: true } : { ok: true, body: Buffer.concat(chunks) });
    };
    const onClose = (): void => {
      stop();
      reject(new Error("the connection closed before the request was whole"));
    };
    req.on("data", onData).on("end", onEnd).on("close", onClose);
    req.on("error", onClose);
  });
}
