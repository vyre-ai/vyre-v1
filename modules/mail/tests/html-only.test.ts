// The installed mail parser still reads a mail that carries only HTML. Its HTML reader is forced to a newer version (package.json overrides htmlparser2), so this is what would break if the two stop fitting.
import test from "node:test";
import assert from "node:assert/strict";
import { simpleParser } from "mailparser";

test("a mail that carries only HTML comes out as readable text", async () => {
  const raw = [
    "From: Ada <ada@example.test>",
    "To: team@example.test",
    "Subject: Terms",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<html><body><h1>Terms &amp; prices</h1><p>See <a href="https://example.test/t">the list</a>.</p></body></html>',
    "",
  ].join("\r\n");
  const mail = await simpleParser(Buffer.from(raw));
  assert.match(mail.text ?? "", /terms & prices/i);
  assert.match(mail.text ?? "", /the list \[https:\/\/example\.test\/t\]/);
});
