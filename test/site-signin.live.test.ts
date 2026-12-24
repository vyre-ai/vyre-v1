// A sign-in link for a site, on a real server at the site's own address: it lets its person in once, never goes on to a strange address, and what is in the link is no cookie.
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
let siteId = "";
const was = process.env["VYRE_SITES_DOMAIN"];

before(async () => {
  process.env["VYRE_SITES_DOMAIN"] = "sites.example.test";
  h = await bootHour("site-signin");
  siteId = ((await h.owner.call("sites.create", { name: "Numbers", port: 3000, idempotencyKey: "site-1" })) as { site: { siteId: string } }).site.siteId;
  // no container runs here, so the row says what a first deploy would have said
  const file = new DatabaseSync(path.join(h.dir, "modules.db"));
  file.exec("PRAGMA busy_timeout = 5000");
  file.prepare("UPDATE sites_site SET access = 'space', source = '{}', live = 1, container_id = 'c1' WHERE id = ?").run(siteId);
  file.close();
}, { timeout: 200_000 });
after(async () => {
  if (was === undefined) delete process.env["VYRE_SITES_DOMAIN"];
  else process.env["VYRE_SITES_DOMAIN"] = was;
  await h?.stop();
});

const linkTo = async (next: string): Promise<URL> => new URL(((await h.owner.call("sites.signin_link", { siteId, next })) as { url: string }).url);
/** What a browser gets at that address, asked of this server under the site's name. */
const visit = (url: URL, cookie?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders }> =>
  new Promise((resolve, reject) => {
    const at = new URL(h.d.url);
    http
      .get({ host: at.hostname, port: at.port, path: `${url.pathname}${url.search}`, headers: { host: url.host, ...(cookie ? { cookie } : {}) } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      })
      .on("error", reject);
  });

test("a sign-in link lets its person in once", async () => {
  const link = await linkTo("/cases?x=1");
  const first = await visit(link);
  assert.equal(first.status, 302);
  assert.equal(first.headers.location, "/cases?x=1");
  assert.match(String(first.headers["set-cookie"]), /^__vyre_site=[0-9a-f]{48};/);
  const second = await visit(link);
  assert.equal(second.status, 403);
  assert.equal(second.headers["set-cookie"], undefined);
});

test("a next that a browser would read as another address goes to the front page, also when it is put into a made link by hand", async () => {
  for (const next of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/x/..//evil.example"]) {
    const link = await linkTo("/");
    link.searchParams.set("next", next);
    const r = await visit(link);
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, "/", JSON.stringify(next));
  }
});

test("the secret in a link opens nothing as a cookie, and a cookie is no link", async () => {
  const link = await linkTo("/");
  const secret = link.searchParams.get("t") as string;
  const page = new URL("/__vyre/auth", link);
  const stranger = await visit(page);
  assert.notEqual(stranger.status, 204, "the site is closed to a stranger");
  assert.equal((await visit(page, `__vyre_site=${secret}`)).status, stranger.status);
  const cookie = /__vyre_site=([0-9a-f]{48})/.exec(String((await visit(link)).headers["set-cookie"]))?.[1] as string;
  assert.equal((await visit(page, `__vyre_site=${cookie}`)).status, 204, "the cookie opens the site");
  link.searchParams.set("t", cookie);
  assert.equal((await visit(link)).status, 403);
});
