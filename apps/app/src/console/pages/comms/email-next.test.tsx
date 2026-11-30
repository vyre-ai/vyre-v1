// The Email page does not say its next step twice: with no domain it is the Domain row's own line.
import test from "node:test";
import assert from "node:assert/strict";
import { nextIsTheDomainRow } from "./Email.tsx";

test("with no domain and a next step that is adding one, the Next card is left out; otherwise it stays", () => {
  assert.equal(nextIsTheDomainRow({ domains: [], next: "Add the domain your email comes from." }), true);
  assert.equal(nextIsTheDomainRow({ domains: [{}], next: "Add the domain your email comes from." }), false);
  assert.equal(nextIsTheDomainRow({ domains: [], next: "Verify your domain: add the DNS records." }), false);
});
