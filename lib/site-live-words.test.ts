import test from "node:test";
import assert from "node:assert/strict";
import { holdShort } from "./hold-words.ts";

const shop = { name: "Shop", keys: [], access: "space" };
const words = (cap: string, input: object, site: object = {}): string => holdShort(cap, { siteId: "sit_a", ...input }, { site: { ...shop, ...site } });

test("the card says which site goes live and who can open it, and names no key that is not there", () => {
  assert.equal(words("sites.ship", {}), "put the site Shop live, where everybody in the company can open it");
  assert.equal(words("sites.deploy", {}, { access: "public" }), "put the site Shop live, where everybody on the internet can open it");
  assert.equal(words("sites.build", {}, { access: "private" }), "put the site Shop live");
  assert.equal(words("sites.rollback", {}), "put an earlier version of the site Shop live, where everybody in the company can open it");
  assert.equal(words("sites.preview_promote", {}, { access: "password" }), "put a preview of the site Shop live, where everybody with the password can open it");
  assert.equal(words("sites.update", { access: "public" }, { access: "private" }), "let everybody on the internet open the site Shop");
  assert.equal(words("sites.update", { folderId: "fld_a" }), "change the site Shop, where everybody in the company can open it");
  assert.equal(holdShort("sites.ship", { name: "New\nSite" }).includes("\n"), false, "a name cannot start a line of its own");
  assert.equal(holdShort("sites.ship", {}), "put a site live");
});

test("a site with keys still names them, and offers no quiet way when others can open it", () => {
  const keys = { keys: ["Stripe"], branch: "main" };
  assert.match(words("sites.deploy", {}, keys), /main can use Stripe$/);
  assert.match(words("sites.deploy", {}, { ...keys, access: "private" }), /Protect the branch to deploy without asking$/);
  assert.match(words("sites.deploy", {}, { ...keys, upload: true }), /^deploy the files now in Shop, which holds Stripe$/);
});
