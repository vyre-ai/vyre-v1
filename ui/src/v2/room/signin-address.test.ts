import test from "node:test";
import assert from "node:assert/strict";
import { addressOf } from "./signin-address.ts";

test("only the expected web name and names under it go without a warning", () => {
  assert.equal(addressOf("https://accounts.google.com/x", "google.com").warn, "");
  assert.equal(addressOf("https://google.com/", "https://google.com/login").warn, "");
  for (const bad of ["https://evilgoogle.com/", "https://google.com.stranger.example/", "https://google.com@stranger.example/"]) assert.equal(addressOf(bad, "google.com").other, true, bad);
});

test("a site named in words, a page without https, or no web address is not vouched for", () => {
  for (const [url, site] of [["https://stranger.example/", "Google"], ["http://google.com/", "google.com"], ["about:blank", "google.com"]] as const) assert.match(addressOf(url, site).warn, /Check this address/, url);
});

test("the name and password a link carries are not shown as the site", () => {
  assert.equal(addressOf("https://google.com@stranger.example/a", "").host, "stranger.example");
});
test("a very long unreadable address is cut", () => assert.ok(addressOf("data:text/html," + "a".repeat(900), "").host.length < 70));
