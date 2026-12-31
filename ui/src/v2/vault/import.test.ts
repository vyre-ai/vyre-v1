// Import a .env file: choose it, see the names it holds, then add them. No value is drawn, and a file that cannot be read in full adds nothing.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { jobRig } from "./jobrig.ts";
import { flush } from "./fakedom.ts";

const A = "a-" + "1".repeat(20);
const B = "b-" + "2".repeat(20);
const file = (text: string, name = ".env") => new File([text], name);

test("choosing a file lists the names, and adding sends the lines; no value is on the page", async () => {
  const text = `# mine\nexport FIRST_KEY=${A}\n\nsecond_key="${B}"\n`;
  const r = await jobRig({ files: [file(text)] });
  await r.press("envfile");
  assert.equal(r.picks.length, 1);
  assert.match(r.el.text, /2 keys found/);
  assert.match(r.el.text, /FIRST_KEY/);
  assert.match(r.el.text, /second_key/);
  assert.ok(!r.el.innerHTML.includes(A) && !r.el.innerHTML.includes(B));
  assert.equal(r.sent().length, 0);
  await r.press("addenv");
  const put = r.sent().find((x) => x.a === "vault.add.env");
  assert.equal(put?.input["value"], text.trim());
  assert.ok(!r.el.innerHTML.includes(A) && !r.el.innerHTML.includes(B));
});

test("a file with a value over more than one line adds nothing and says which line", async () => {
  const r = await jobRig({ files: [file(`FIRST_KEY=${A}\nPEM="-----BEGIN\n${B}\n-----END"\n`)] });
  await r.press("envfile");
  assert.match(r.el.text, /Line 2 of that file cannot be read, so nothing was added\./);
  assert.ok(!r.el.has("addenv"));
  assert.ok(!r.el.innerHTML.includes(A) && !r.el.innerHTML.includes(B));
});

test("a file with no lines to add says so", async () => {
  const r = await jobRig({ files: [file("# only a note\n")] });
  await r.press("envfile");
  assert.match(r.el.text, /That file has no NAME=value lines\./);
});

test("a very large file is not read", async () => {
  const r = await jobRig({ files: [file("A_KEY=" + "x".repeat(300_000))] });
  await r.press("envfile");
  assert.match(r.el.text, /That file is too large for a\s?\.env file\./);
  assert.ok(!r.el.has("addenv"));
});

test("closing the file chooser changes nothing", async () => {
  const r = await jobRig({ files: null });
  const before = r.el.innerHTML;
  await r.press("envfile");
  await flush();
  assert.equal(r.el.innerHTML, before);
});

test("where files cannot be chosen there is no button for it", async () => {
  const r = await jobRig({ noPick: true });
  assert.ok(!r.el.has("envfile"));
});
