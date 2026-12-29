// A screenshot over 256 KB could not be sent (Beta 22): the chat sent up to 3 MB inside the call, the server takes 256 KB there. Here the chat's own code sends into a real server, so the two cannot drift apart again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootOn, KEYS, PASSWORD, SPACE } from "../host/tests/agent-folder-rig.ts";
import { storeFiles, uploadFolder, type UploadData } from "../ui/src/v2/chat-upload.ts";

test("a person sends a picture of 300 KB, 1 MB and 5 MB, one of them over a line that drops", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-chat-upload-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const d = await bootOn(home);
  let token = "";
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: { code: string; message: string } };
    if (b.error) throw Object.assign(new Error(b.error.message), { code: b.error.code });
    return b.data;
  };
  let drop = 0;
  const data: UploadData = {
    call,
    putBlob: async (url, bytes) => {
      if (drop-- > 0) throw new TypeError("fetch failed");
      const r = await fetch(new URL(url, d.url), { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: bytes as unknown as BodyInit });
      assert.equal(r.status, 200, "the bytes were taken");
    },
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await call("identity.claim_owner", { code, spaceId: SPACE, username: "olivia", displayName: "Olivia", password: PASSWORD, ...device, keys: KEYS });
    token = ((await call("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })) as { session: { token: string } }).session.token;
    const folder = await uploadFolder(data);
    for (const [i, size] of [300 * 1024, 1024 * 1024, 5 * 1024 * 1024].entries()) {
      drop = i === 1 ? 1 : 0;
      const bytes = new Uint8Array(size).map((_, n) => n % 251);
      const [id] = await storeFiles(data, folder, [{ name: `shot-${i}.png`, mime: "image/png", file: new Blob([bytes]) }], `shot-${i}`);
      const got = (await call("files.get", { fileId: id })) as { file: { size: number } };
      assert.equal(got.file.size, size);
    }
  } finally {
    await d.stop();
  }
});
