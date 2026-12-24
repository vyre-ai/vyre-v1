// open-space: only an https address or this machine's own Space address is followed.
import test from "node:test";
import assert from "node:assert/strict";
import { openSpace, spaceTarget } from "./open-space.ts";

test("https addresses and this machine's own Space are followed", () => {
  assert.equal(spaceTarget("https://northwind.vyre.run"), "https://northwind.vyre.run/");
  assert.equal(spaceTarget("https://alex.example.com:8443/home?x=1"), "https://alex.example.com:8443/home?x=1");
  assert.equal(spaceTarget("http://127.0.0.1:8431"), "http://127.0.0.1:8431/");
  assert.equal(spaceTarget("http://localhost:3000/"), "http://localhost:3000/");
  assert.equal(spaceTarget("http://[::1]:7777"), "http://[::1]:7777/");
});

test("everything else is refused", () => {
  for (const bad of [
    "http://northwind.vyre.run",
    "http://evil.example",
    "http://127.0.0.1.evil.example",
    "ftp://x.example",
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "//evil.example",
    "/v2",
    "https://user:pw@evil.example",
    "https://@evil.example",
    "https://",
    "https:///x",
    " https://a.example",
    "https://a.example/x y",
    "https://a.example\\evil.example",
    "https://a.example/\u0000",
    "",
    null,
    undefined,
    42,
    { href: "https://a.example" },
    "https://" + "a".repeat(2100) + ".example",
  ])
    assert.equal(spaceTarget(bad), null, String(bad));
});

test("a Space this device is signed in to is opened by the app's own switch, not by going to an address", () => {
  const went: string[] = [], picked: string[] = [];
  assert.equal(openSpace({ type: "open-space", id: "sp_9", here: true }, (u) => void went.push(u), (id) => void picked.push(id)), true);
  openSpace({ type: "open-space", id: "sp_8" }, (u) => void went.push(u), (id) => void picked.push(id));
  assert.deepEqual([went, picked], [[], ["sp_9"]]);
});

test("an open-space action goes to the address once; a refused address goes nowhere; other actions are not its business", () => {
  const went: string[] = [];
  assert.equal(
    openSpace({ type: "open-space", id: "s2", address: "https://b.example" }, (u) => void went.push(u)),
    true,
  );
  assert.equal(
    openSpace({ type: "open-space", id: "s3", address: "javascript:alert(1)" }, (u) => void went.push(u)),
    true,
  );
  assert.equal(
    openSpace({ type: "history", place: "" }, (u) => void went.push(u)),
    false,
  );
  assert.deepEqual(went, ["https://b.example/"]);
});
