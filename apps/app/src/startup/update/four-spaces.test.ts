import test from "node:test";
import assert from "node:assert/strict";
import { followed, holdFor } from "./servers.ts";
const old = { name: "Birch", address: "https://birch.test", version: "1.0.0" };
const silent = { name: "Quiet", address: "https://quiet.test", version: null };
const beta = { name: "Meridian", address: "https://mer.test", version: "2.0.0-beta.3" };
const personal = { name: "Personal", address: "http://127.0.0.1:7777", version: "2.0.0-beta.2" };
const same = { name: "Same", address: "https://same.test", version: "2.0.0-beta.2" };
const NOW = "2.0.0-beta.2",
  TO = "2.0.0-beta.3";
test("four Spaces: the update goes on", () => assert.equal(holdFor(TO, NOW, [old, silent, beta, personal]), null));
test("four Spaces: the app still gets the beta", () => assert.equal(followed(NOW, [old, silent, beta, personal]), TO));
test("order does not matter", () => assert.equal(followed(NOW, [silent, beta, personal, old]), TO));
test("only old and silent: nobody holds, nobody is followed", () => {
  assert.equal(holdFor(TO, NOW, [old, silent]), null);
  assert.equal(followed(NOW, [old, silent]), null);
});
test("a Space the update would newly break still holds, and is the one named", () =>
  assert.match(holdFor(TO, NOW, [old, silent, same, beta]) ?? "", /^Same /));
test("the app is not taken past that Space", () => assert.equal(followed(NOW, [old, silent, same, beta]), null));
test("an app on a release with one release Space is not put on a beta", () =>
  assert.equal(
    followed("2.0.0", [
      { ...same, version: "2.0.0" },
      { ...beta, version: "2.1.0-beta.1" },
    ]),
    null,
  ));
