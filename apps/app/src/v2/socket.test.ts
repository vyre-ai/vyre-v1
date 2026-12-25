import test from "node:test";
import assert from "node:assert/strict";
import { openSocket } from "./socket.ts";

test("bytes from the Space arrive as bytes: a browser hands them out as a Blob unless it is asked, and the live picture paints only bytes", () => {
  const was = globalThis.WebSocket;
  class Fake {
    binaryType = "blob";
    onmessage: ((e: { data: unknown }) => void) | null = null;
    frame(bytes: Uint8Array<ArrayBuffer>): void {
      this.onmessage?.({ data: this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]) });
    }
  }
  globalThis.WebSocket = Fake as unknown as typeof WebSocket;
  try {
    const s = openSocket("ws://127.0.0.1/browsers/a/ws");
    let got: unknown;
    s.onmessage = (e) => (got = e.data);
    (s as unknown as Fake).frame(new Uint8Array([1, 2, 3]));
    assert.ok(got instanceof ArrayBuffer);
  } finally {
    globalThis.WebSocket = was;
  }
});
