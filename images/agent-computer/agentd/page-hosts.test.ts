import test from "node:test";
import assert from "node:assert/strict";
import { hostOfPage, pageMayTake } from "./page-hosts.ts";

test("a value whose item names hosts is typed only into a page on one of them, exactly", () => {
  const hosts = ["login.example.com"];
  assert.equal(pageMayTake(hosts, "https://login.example.com/signin?x=1"), true);
  assert.equal(pageMayTake(hosts, "https://evil.example.org/"), false);
  assert.equal(pageMayTake(hosts, "https://login.example.com.evil.org/"), false, "a name that only starts with it");
  assert.equal(pageMayTake(hosts, "https://evil.org/login.example.com"), false, "a path is not a host");
  assert.equal(
    pageMayTake(hosts, "https://sub.login.example.com/"),
    false,
    "no wildcard: another name is another place",
  );
  assert.equal(pageMayTake(hosts, "about:blank"), false);
  assert.equal(pageMayTake(hosts, null), false, "no page known: nothing is typed");
  assert.equal(
    pageMayTake([], "https://anywhere.example.org/"),
    true,
    "an item with no hosts types where it always did",
  );
  assert.equal(hostOfPage("HTTPS://Login.Example.com./x"), "login.example.com");
});
