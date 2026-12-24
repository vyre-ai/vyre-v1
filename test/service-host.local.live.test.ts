// A Site that points at a service on this server (a Next.js app with its own login, in the Larkin case) is opened by Vyre's own sign-in on a host of its own: <tok>.s.localhost:<port> on this computer
// (lib/service-host.ts, host/src/routes/service-host.ts). A member of the Space opens it; a stranger is refused and the service is not even dialled; the app's own cookie survives and Vyre's session
// never reaches the app; root-absolute paths work because the app is served at the root of its own origin; an approval taken away, or the site made private, ends it at the next request.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, join, ok, standIn } from "./member-key-kit.ts";

type Got = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
function ask(
  d: { url: string },
  path: string,
  host: string,
  opts: { method?: string; headers?: Record<string, string>; body?: Buffer } = {},
): Promise<Got> {
  return new Promise((resolve, reject) => {
    const u = new URL(d.url);
    const r = http.request(
      {
        host: u.hostname,
        port: u.port,
        path,
        method: opts.method ?? "GET",
        headers: { host, ...(opts.body ? { "content-length": String(opts.body.length) } : {}), ...opts.headers },
      },
      (res) => {
        const c: Buffer[] = [];
        res.on("data", (x: Buffer) => c.push(x));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(c) }));
      },
    );
    r.on("error", reject);
    r.end(opts.body);
  });
}
const sessionOf = (h: http.IncomingHttpHeaders): string =>
  /(__vyre_s=[^;]+)/.exec([h["set-cookie"] ?? []].flat().join("\n"))?.[1] ?? "";

/** The service: the Studio's stand-in. It counts what reaches it, sets its own cookies (one with a Domain), and answers what the walk asks. */
function studio(): Promise<{
  port: number;
  hits: () => number;
  seen: () => http.IncomingHttpHeaders[];
  close: () => Promise<void>;
}> {
  let hits = 0;
  const seen: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => {
    hits++;
    seen.push(req.headers);
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const url = req.url ?? "/";
      if (url === "/") {
        res.writeHead(200, {
          "content-type": "text/html",
          "set-cookie": ["sid=studio-login; Path=/; HttpOnly; Domain=127.0.0.1", "theme=dark; Path=/"],
        });
        res.end('<link rel="stylesheet" href="/_next/static/app.css"><h1>Document Studio</h1>');
      } else if (url === "/_next/static/app.css") {
        res.writeHead(200, { "content-type": "text/css" });
        res.end("body{}");
      } else if (url === "/whoami") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            cookie: req.headers.cookie ?? "",
            host: req.headers.host,
            xfh: req.headers["x-forwarded-host"],
          }),
        );
      } else if (url === "/go") {
        res.writeHead(302, { location: `http://127.0.0.1:${(server.address() as { port: number }).port}/dest?x=1` });
        res.end();
      } else if (url === "/echo") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ method: req.method, bytes: body.length }));
      } else {
        res.writeHead(404);
        res.end("no");
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as { port: number }).port,
        hits: () => hits,
        seen: () => seen,
        close: () => new Promise((r) => server.close(() => r())),
      }),
    ),
  );
}

test(
  "a service of this server opens for a member by Vyre's sign-in on its own host; a stranger is refused and the service is not dialled; the app's cookie survives; an approval taken away ends it",
  { timeout: 180_000 },
  async () => {
    delete process.env["VYRE_ARTIFACT_HOST"];
    const up = await studio();
    const approved = new Set<string>([`127.0.0.1:${up.port}`]);
    const dir = seededDir();
    // the relay's registry of short names, as the relay answers it: <name>-meetings is already the name of another Space
    const registry = new Set<string>();
    const released: string[] = [];
    const d = await boot(dir, standIn, undefined, {
      vault: undefined,
      localServices: { allows: (h: string, p: number) => approved.has(`${h}:${p}`) },
      serviceSlugs: {
        claim: async (slug: string) => (slug === "meetings" ? "taken" : (registry.add(slug), "claimed")),
        release: async (slug: string) => void (registry.delete(slug), released.push(slug)),
      },
    } as unknown as NonNullable<Parameters<typeof boot>[3]>);
    try {
      const port = new URL(d.url).port;
      const rhoda = await join(d, "rhoda");
      // an unapproved service is refused when the site is made, and a service is never public
      const refused = await api(d, d.token, "sites.create", {
        name: "Nope",
        service: "127.0.0.1:9",
        idempotencyKey: "sv-nope",
      });
      assert.ok(refused.status >= 400 && refused.status < 500, `unapproved: ${JSON.stringify(refused.data)}`);
      const open0 = await api(d, d.token, "sites.create", {
        name: "Open",
        service: `127.0.0.1:${up.port}`,
        access: "public",
        idempotencyKey: "sv-public",
      });
      assert.ok(open0.status >= 400 && open0.status < 500, `a service is never public: ${JSON.stringify(open0.data)}`);
      const made = await ok(d, d.token, "sites.create", {
        name: "Document Studio",
        service: `127.0.0.1:${up.port}`,
        serviceSlug: "docs",
        idempotencyKey: "sv-1",
      });
      const id = made.site.siteId as string;
      assert.equal(made.site.service, `127.0.0.1:${up.port}`);
      assert.equal(made.site.access, "space", "for the Space until someone says otherwise");
      assert.equal(made.site.serviceSlug, "docs");
      // the short name is unique in the Space, 2 to 20 lowercase letters, digits and single hyphens, and made from the name when left out
      for (const [bad, why] of [
        ["docs", "taken"],
        ["D", "short"],
        ["Docs", "case"],
        ["do--cs", "double hyphen"],
        ["x".repeat(21), "long"],
      ] as const) {
        const r = await api(d, d.token, "sites.create", {
          name: "Second",
          service: `127.0.0.1:${up.port}`,
          serviceSlug: bad,
          idempotencyKey: `sv-bad-${why}`,
        });
        assert.ok(r.status >= 400 && r.status < 500, `${why}: ${JSON.stringify(r.data)}`);
      }
      // a short name that is already a Space's name is refused in plain words, and nothing is registered for it
      const meetings = await api(d, d.token, "sites.create", {
        name: "Meetings",
        service: `127.0.0.1:${up.port}`,
        serviceSlug: "meetings",
        idempotencyKey: "sv-meetings",
      });
      assert.ok(meetings.status >= 400 && meetings.status < 500, JSON.stringify(meetings.data));
      assert.match(JSON.stringify(meetings.data), /already the name of a Space/);
      assert.ok(!registry.has("meetings"));
      assert.deepEqual([...registry], ["docs"], "the registered short names are the sites that exist");
      const second = await ok(d, d.token, "sites.create", {
        name: "Second Studio",
        service: `127.0.0.1:${up.port}`,
        idempotencyKey: "sv-2",
      });
      assert.equal(second.site.serviceSlug, "second-studio", "made from the name");
      await ok(d, d.token, "sites.delete", { siteId: second.site.siteId, idempotencyKey: "sv-2-del" });
      assert.deepEqual(released, ["second-studio"], "a deleted site gives its short name back");
      await ok(d, d.token, "sites.publish", { siteId: id, idempotencyKey: "sv-pub" });
      const HOST = `docs.s.localhost:${port}`;

      // the host answers its own check, and a name that is not this site's gets nothing of the service
      assert.match((await ask(d, "/.well-known/vyre-artifact-host", HOST)).body.toString(), /^vyre-artifact-host /);
      const before = up.hits();

      // a stranger: no cookie, a forged cookie, a code that never was
      for (const headers of [{}, { cookie: `__vyre_s=${"0".repeat(48)}` }, { cookie: "__vyre_s=nonsense" }]) {
        const r = await ask(d, "/", HOST, { headers });
        assert.equal(r.status, 403);
        assert.ok(!/Document Studio/.test(r.body.toString()));
      }
      assert.equal((await ask(d, `/x/${"1".repeat(48)}`, HOST)).status, 404);
      assert.equal(up.hits(), before, "the service was not dialled for a stranger");

      // a bookmarked or typed address: a person looking at a page with no session is sent to the Space's own address, which signs them in and sends them back with a code; the page's own requests and frames get the refusal
      const spaceOrigin = new URL(d.url).origin;
      const navigate = {
        accept: "text/html,application/xhtml+xml",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      };
      for (const headers of [
        navigate,
        { ...navigate, cookie: `__vyre_s=${"0".repeat(48)}` },
        { accept: "text/html" },
      ]) {
        const r = await ask(d, "/", HOST, { headers });
        assert.equal(r.status, 302, JSON.stringify(headers));
        assert.equal(r.headers.location, `${spaceOrigin}/open/site/docs`);
        assert.ok(!/Document Studio/.test(r.body.toString()));
      }
      assert.equal(
        (await ask(d, "/cases?x=1&y=%2F", HOST, { headers: navigate })).headers.location,
        `${spaceOrigin}/open/site/docs?next=${encodeURIComponent("/cases?x=1&y=%2F")}`,
        "where they were going comes back with them",
      );
      for (const headers of [
        { ...navigate, "sec-fetch-dest": "iframe" },
        { accept: "application/json", "sec-fetch-mode": "cors" },
        { accept: "image/avif,image/webp", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" },
      ])
        assert.equal((await ask(d, "/", HOST, { headers })).status, 403, JSON.stringify(headers));
      assert.equal(
        (await ask(d, "/", HOST, { method: "POST", headers: navigate })).status,
        403,
        "only a page being looked at is sent on",
      );
      assert.equal(up.hits(), before, "and the service was not dialled for any of them");

      // a member opens it: a one-time code on the service host, traded once for the session cookie
      const opened = await ok(d, rhoda.token, "sites.artifact_open", { artifactId: id, idempotencyKey: "sv-open" });
      const code = /\/x\/([0-9a-f]{48})/.exec(opened.path)?.[1] as string;
      assert.equal(opened.url, `http://${HOST}/x/${code}`, "the code is on the service's own host");
      const first = await ask(d, opened.path, HOST);
      assert.equal(first.status, 302);
      assert.equal(first.headers.location, "/");
      const session = sessionOf(first.headers);
      assert.ok(session, "a session cookie");
      assert.match(String(first.headers["set-cookie"]), /HttpOnly; SameSite=Lax/);
      assert.equal((await ask(d, opened.path, HOST)).status, 404, "a second use of the code is refused");
      // the code takes the person on to where they were going, and only to a path of this service
      for (const [next, to] of [
        [encodeURIComponent("/cases?x=1"), "/cases?x=1"],
        ["https%3A%2F%2Fevil.example%2F", "/"],
        ["%2F%2Fevil.example", "/"],
        ["cases", "/"],
        ["%2Fa%5Cb", "/"],
      ] as const) {
        const again = await ok(d, rhoda.token, "sites.artifact_open", {
          artifactId: id,
          idempotencyKey: `sv-next-${next}`,
        });
        const code2 = /\/x\/([0-9a-f]{48})/.exec(again.path)?.[1] as string;
        const r = await ask(d, `/x/${code2}?next=${next}`, HOST);
        assert.equal(r.status, 302);
        assert.equal(r.headers.location, to, next);
      }
      // a code of another site's host is no good here
      assert.equal(up.hits(), before);

      // the app: its page at the root, its cookies as it set them (Domain removed), nothing of Vyre's session in what it sees
      const page = await ask(d, "/", HOST, { headers: { cookie: session } });
      assert.equal(page.status, 200);
      assert.match(page.body.toString(), /Document Studio/);
      const jar = [page.headers["set-cookie"] ?? []].flat();
      assert.ok(
        jar.some((c) => c.startsWith("sid=studio-login") && /HttpOnly/.test(c) && !/Domain=/i.test(c)),
        jar.join(" | "),
      );
      assert.ok(jar.some((c) => c.startsWith("theme=dark")));
      assert.ok(!jar.some((c) => c.startsWith("__vyre_s")));
      assert.ok(
        !/sandbox/.test(String(page.headers["content-security-policy"])),
        "no sandbox: the origin is the isolation",
      );
      assert.match(String(page.headers["content-security-policy"]), /frame-ancestors/);
      const who = JSON.parse(
        (
          await ask(d, "/whoami", HOST, { headers: { cookie: `${session}; sid=studio-login; theme=dark` } })
        ).body.toString(),
      ) as { cookie: string; host: string; xfh: string };
      assert.equal(
        who.cookie,
        "sid=studio-login; theme=dark",
        "the app's own login cookie reaches it, Vyre's session does not",
      );
      assert.equal(who.host, HOST);
      assert.equal(who.xfh, HOST);
      // a root-absolute asset, a redirect to the service's own address, a POST with a big body
      assert.equal((await ask(d, "/_next/static/app.css", HOST, { headers: { cookie: session } })).status, 200);
      const go = await ask(d, "/go", HOST, { headers: { cookie: session } });
      assert.equal(go.status, 302);
      assert.equal(
        go.headers.location,
        `http://${HOST}/dest?x=1`,
        "the service's own address becomes the service host",
      );
      const big = Buffer.alloc(20 * 1024 * 1024, 7);
      const echoed = JSON.parse(
        (
          await ask(d, "/echo", HOST, {
            method: "PUT",
            headers: { cookie: session, "content-type": "application/octet-stream" },
            body: big,
          })
        ).body.toString(),
      ) as { method: string; bytes: number };
      assert.deepEqual(echoed, { method: "PUT", bytes: big.length });
      assert.ok(
        up.seen().every((h) => !String(h.cookie ?? "").includes("__vyre_s")),
        "the service never saw Vyre's session",
      );
      // the app's origin and another site's host take nothing of this one
      assert.notEqual((await ask(d, "/", `other.s.localhost:${port}`, { headers: { cookie: session } })).status, 200);
      assert.notEqual(
        (await ask(d, "/", new URL(d.url).host, { headers: { cookie: session } })).body.toString(),
        "<h1>Document Studio</h1>",
      );
      // access is asked again at every request: the site made private for its owner alone ends the member's session at once
      const hitsOpen = up.hits();
      await ok(d, d.token, "sites.update", { siteId: id, access: "private", idempotencyKey: "sv-private" });
      // a member the site is not shared with is refused at the source: no code is made for them
      const no = await api(d, rhoda.token, "sites.artifact_open", { artifactId: id, idempotencyKey: "sv-no-code" });
      assert.ok(
        no.status >= 400 && no.status < 500,
        `a private site opens for no one it is not shared with: ${JSON.stringify(no.data)}`,
      );
      assert.equal((await ask(d, "/", HOST, { headers: { cookie: session } })).status, 403);
      assert.equal(up.hits(), hitsOpen, "and the service was not dialled for it");
      await ok(d, d.token, "sites.update", { siteId: id, access: "space", idempotencyKey: "sv-space" });
      assert.equal((await ask(d, "/", HOST, { headers: { cookie: session } })).status, 200);

      // taking the approval away takes the site down at the next request, and the service is not dialled
      approved.clear();
      const hitsGone = up.hits();
      const gone = await ask(d, "/", HOST, { headers: { cookie: session } });
      assert.equal(gone.status, 502);
      assert.equal(up.hits(), hitsGone);
    } finally {
      await d.stop();
      await up.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
