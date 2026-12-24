import assert from "node:assert/strict";
import { test } from "node:test";
import { nextPathOf } from "../next-path.ts";

test("a path on the site is kept, with what it asks for", () => {
  for (const path of ["/", "/dash", "/dash?x=1&to=//a", "/a/b#part", "/a%20b", "/a:b@c"]) assert.equal(nextPathOf(path), path);
});

test("whatever a browser would read as another address goes to the front page", () => {
  const away = ["//evil.example", "//evil.example/dash", "/\\evil.example/dash", "/\\evil.example", "\\\\evil.example", "/\t/evil.example", "/\n/evil.example", "/\r\\evil.example", "/x/..//evil.example", "/.//evil.example", "/%2e//evil.example", "https://evil.example", "javascript:alert(1)", " //evil.example", "dash", "", null, undefined];
  for (const value of away) {
    const next = nextPathOf(value);
    assert.equal(next, "/", JSON.stringify(value));
  }
});

test("a line break never reaches the answer's header, and Vyre's own pages on the site are no place to go on to", () => {
  assert.equal(nextPathOf("/a\r\nset-cookie: x=1"), "/aset-cookie:%20x=1");
  assert.equal(nextPathOf("/__vyre/signout"), "/");
  assert.equal(nextPathOf("/x/../__vyre/signout"), "/");
  assert.equal(nextPathOf(`/${"a".repeat(2000)}`), "/");
});
