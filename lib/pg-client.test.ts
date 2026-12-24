// The Postgres client (lib/pg-client.ts) against a fake server on 127.0.0.1 that speaks just enough of the wire protocol.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { PgError, parsePgAddress, pgOpen } from "./pg-client.ts";
import type { PgAddress } from "./pg-client.ts";

const PASSWORD = "s3cret-pw-Zx9";

const int16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const cstr = (s: string) => Buffer.from(s + "\0");
const msg = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]); };
const auth = (code: number, data: Buffer = Buffer.alloc(0)) => msg("R", int32(code), data);
const ready = () => msg("Z", Buffer.from("I"));
const done = (tag: string) => msg("C", cstr(tag));
const rowDesc = (cols: [string, number][]) =>
  msg("T", int16(cols.length), ...cols.map(([n, oid]) => Buffer.concat([cstr(n), int32(0), int16(0), int32(oid), int16(-1), int32(-1), int16(0)])));
const dataRow = (vals: (string | null)[]) =>
  msg("D", int16(vals.length), ...vals.map((v) => (v === null ? int32(-1) : Buffer.concat([int32(Buffer.byteLength(v)), Buffer.from(v)]))));
const errorMsg = (code: string, text: string) => msg("E", cstr("SERROR"), cstr("C" + code), cstr("M" + text), Buffer.from([0]));

interface Peer {
  take(n: number): Promise<Buffer>;
  startup(): Promise<Map<string, string>>;
  message(): Promise<{ type: string; body: Buffer }>;
  until(type: string): Promise<{ type: string; body: Buffer }[]>;
  send(...b: Buffer[]): void;
  socket: net.Socket;
}

function peer(socket: net.Socket): Peer {
  let buf = Buffer.alloc(0);
  let wake: (() => void) | null = null;
  socket.on("data", (d: Buffer) => { buf = Buffer.concat([buf, d]); wake?.(); });
  socket.on("error", () => socket.destroy());
  const take = async (n: number): Promise<Buffer> => {
    while (buf.length < n) await new Promise<void>((r) => { wake = r; });
    const out = buf.subarray(0, n);
    buf = buf.subarray(n);
    return out;
  };
  const message = async () => {
    const head = await take(5);
    return { type: String.fromCharCode(head[0] ?? 0), body: await take(head.readInt32BE(1) - 4) };
  };
  return {
    socket,
    take,
    message,
    async startup() {
      const len = (await take(4)).readInt32BE(0);
      const parts = (await take(len - 4)).subarray(4).toString().split("\0");
      const out = new Map<string, string>();
      for (let i = 0; i + 1 < parts.length && parts[i]; i += 2) out.set(parts[i] ?? "", parts[i + 1] ?? "");
      return out;
    },
    async until(type) {
      const all: { type: string; body: Buffer }[] = [];
      for (;;) {
        const m = await message();
        all.push(m);
        if (m.type === type) return all;
      }
    },
    send(...b) { socket.write(Buffer.concat(b)); },
  };
}

async function fake(t: TestContext, script: (p: Peer) => Promise<void>): Promise<PgAddress> {
  const open = new Set<net.Socket>();
  const server = net.createServer((s) => {
    open.add(s);
    script(peer(s)).catch(() => s.destroy());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { for (const s of open) s.destroy(); server.close(); });
  const { port } = server.address() as net.AddressInfo;
  return { host: "127.0.0.1", port, user: "ana", password: PASSWORD, database: "app", ssl: "disable" };
}

/** Trust sign-in, then the script. */
const trusting = (then: (p: Peer) => Promise<void>) => async (p: Peer) => {
  await p.startup();
  p.send(auth(0), ready());
  await then(p);
};

async function scram(p: Peer, spoil: boolean): Promise<void> {
  await p.startup();
  p.send(auth(10, Buffer.concat([cstr("SCRAM-SHA-256"), Buffer.from([0])])));
  const first = (await p.message()).body;
  const mech = first.indexOf(0);
  assert.equal(first.subarray(0, mech).toString(), "SCRAM-SHA-256");
  const bare = first.subarray(mech + 5).toString().slice(3);
  const nonce = bare.split("r=")[1] + randomBytes(9).toString("base64");
  const salt = randomBytes(16);
  const serverFirst = `r=${nonce},s=${salt.toString("base64")},i=4096`;
  p.send(auth(11, Buffer.from(serverFirst)));
  const final = (await p.message()).body.toString();
  const [without, proof] = final.split(",p=") as [string, string];
  const salted = pbkdf2Sync(PASSWORD, salt, 4096, 32, "sha256");
  const hmac = (k: Buffer, d: string) => createHmac("sha256", k).update(d).digest();
  const clientKey = hmac(salted, "Client Key");
  const authMessage = `${bare},${serverFirst},${without}`;
  const sig = hmac(createHash("sha256").update(clientKey).digest(), authMessage);
  const expected = Buffer.from(clientKey.map((v, i) => v ^ (sig[i] ?? 0))).toString("base64");
  if (proof !== expected) { p.send(errorMsg("28P01", "password authentication failed")); return; }
  const server = spoil ? randomBytes(32) : hmac(hmac(salted, "Server Key"), authMessage);
  p.send(auth(12, Buffer.from("v=" + server.toString("base64"))), auth(0), ready());
}

const failsWith = async (work: Promise<unknown>, pattern: RegExp, code?: string): Promise<void> => {
  await assert.rejects(work, (e: unknown) => {
    assert.ok(e instanceof PgError, String(e));
    assert.match(e.message, pattern);
    if (code !== undefined) assert.equal(e.code, code);
    assert.ok(!e.message.includes(PASSWORD) && !String(e.stack).includes(PASSWORD), "password in error");
    return true;
  });
};

const opts = { readOnly: false, timeoutMs: 5000 };

test("addresses are parsed, percent-encoding and sslmode included", () => {
  assert.deepEqual(parsePgAddress("postgres://an%40a:p%3Aw%2F%23@db.host.test:6000/my%20db?sslmode=verify-full"),
    { host: "db.host.test", port: 6000, user: "an@a", password: "p:w/#", database: "my db", ssl: "verify" });
  assert.deepEqual(parsePgAddress("postgresql://ana@[::1]"), { host: "::1", port: 5432, user: "ana", password: "", database: "ana", ssl: "require" });
  assert.equal(parsePgAddress("postgres://a:b@h/d?sslmode=disable&channel_binding=require").ssl, "disable");
});

test("bad addresses are refused without repeating the address or the password", () => {
  for (const url of [
    `mysql://ana:${PASSWORD}@h/d`,
    `postgres://ana:${PASSWORD}@h:99999/d`,
    `postgres://ana:${PASSWORD}@h/d?sslmode=prefer`,
    `postgres://ana:${PASSWORD}@/d`,
    `postgres://h/d`,
    `postgres://ana:${PASSWORD}%zz@h/d`,
    `postgres://ana:${PASSWORD}@h/d?sslmode=${PASSWORD}`,
    PASSWORD,
  ]) {
    assert.throws(() => parsePgAddress(url), (e: unknown) => e instanceof PgError && !e.message.includes(PASSWORD) && !e.message.includes("://ana"), url);
  }
});

test("SCRAM sign-in works when the server proves it knows the password", async (t) => {
  const address = await fake(t, (p) => scram(p, false));
  (await pgOpen(address, opts)).close();
});

test("a wrong server signature is refused", async (t) => {
  const address = await fake(t, (p) => scram(p, true));
  await failsWith(pgOpen(address, opts), /prove/);
});

test("a server that skips its SCRAM proof is refused", async (t) => {
  const address = await fake(t, async (p) => {
    await p.startup();
    p.send(auth(10, Buffer.concat([cstr("SCRAM-SHA-256"), Buffer.from([0])])));
    await p.message();
    p.send(auth(0), ready());
  });
  await failsWith(pgOpen(address, opts), /prove/);
});

test("md5 sign-in sends the salted hash", async (t) => {
  let got = "";
  const address = await fake(t, async (p) => {
    await p.startup();
    p.send(auth(5, Buffer.from([1, 2, 3, 4])));
    got = (await p.message()).body.toString();
    p.send(auth(0), ready());
  });
  (await pgOpen(address, opts)).close();
  const md5 = (d: Buffer) => createHash("md5").update(d).digest("hex");
  assert.equal(got, "md5" + md5(Buffer.concat([Buffer.from(md5(Buffer.from(PASSWORD + "ana"))), Buffer.from([1, 2, 3, 4])])) + "\0");
});

test("a cleartext password is never sent without TLS", async (t) => {
  const address = await fake(t, async (p) => { await p.startup(); p.send(auth(3)); });
  await failsWith(pgOpen(address, opts), /without encryption/);
});

test("a server's sign-in error is passed on with its code and the password blanked", async (t) => {
  const address = await fake(t, async (p) => { await p.startup(); p.send(errorMsg("28P01", `bad password ${PASSWORD}`)); });
  await failsWith(pgOpen(address, opts), /bad password/, "28P01");
});

test("a query sends its values apart from the SQL, and readOnly and the timeout go at startup", async (t) => {
  let startup = new Map<string, string>();
  const seen: { type: string; body: Buffer }[] = [];
  const address = await fake(t, async (p) => {
    startup = await p.startup();
    p.send(auth(0), ready());
    seen.push(...(await p.until("S")));
    p.send(msg("1"), msg("2"), rowDesc([["id", 23], ["name", 25]]), dataRow(["1", "o'b"]), dataRow(["2", null]), done("SELECT 2"), ready());
  });
  const conn = await pgOpen(address, { readOnly: true, timeoutMs: 4321 });
  const sql = "select id, name from t where name = $1 or $2::text is null";
  const res = await conn.query(sql, ["o'b", null], 10);
  conn.close();
  assert.deepEqual(res, { columns: [{ name: "id", typeOid: 23 }, { name: "name", typeOid: 25 }], rows: [["1", "o'b"], ["2", null]], affected: 2, more: false });
  assert.equal(startup.get("default_transaction_read_only"), "on");
  assert.equal(startup.get("statement_timeout"), "4321");
  assert.equal(seen.map((m) => m.type).join(""), "PBDES");
  assert.equal(seen[0]?.body.toString(), "\0" + sql + "\0\0\0");
  assert.deepEqual(seen[1]?.body, Buffer.concat([cstr(""), cstr(""), int16(0), int16(2), int32(3), Buffer.from("o'b"), int32(-1), int16(0)]));
});

test("rows past maxRows are dropped and more is set", async (t) => {
  let limit = 0;
  const address = await fake(t, trusting(async (p) => {
    const all = await p.until("S");
    limit = all.find((m) => m.type === "E")?.body.readInt32BE(1) ?? 0;
    p.send(msg("1"), msg("2"), rowDesc([["n", 23]]), dataRow(["1"]), dataRow(["2"]), dataRow(["3"]), msg("s"), ready());
  }));
  const conn = await pgOpen(address, opts);
  const res = await conn.query("select n from t", [], 2);
  conn.close();
  assert.equal(limit, 3);
  assert.deepEqual([res.rows, res.more, res.affected], [[["1"], ["2"]], true, 2]);
});

test("a server error leaves the connection usable", async (t) => {
  const address = await fake(t, trusting(async (p) => {
    await p.until("S");
    p.send(errorMsg("42P01", 'relation "nope" does not exist'), ready());
    await p.until("S");
    p.send(msg("1"), msg("2"), msg("n"), done("UPDATE 3"), ready());
  }));
  const conn = await pgOpen(address, opts);
  const first = conn.query("select * from nope", [], 1);
  const second = conn.query("update t set a = 1", [], 1);
  await failsWith(first, /does not exist/, "42P01");
  assert.deepEqual(await second, { columns: [], rows: [], affected: 3, more: false });
  conn.close();
});

test("COPY from the client is turned down and the connection stays usable", async (t) => {
  const address = await fake(t, trusting(async (p) => {
    await p.until("S");
    p.send(msg("1"), msg("2"), msg("n"), msg("G", Buffer.from([0]), int16(0)));
    await p.until("f");
    await p.until("S");
    p.send(errorMsg("57014", "COPY from stdin failed"), ready());
  }));
  const conn = await pgOpen(address, opts);
  await failsWith(conn.query("copy t from stdin", [], 1), /COPY is not supported/);
  conn.close();
});

test("a broken socket rejects what is running, what is waiting and what comes later", async (t) => {
  const address = await fake(t, trusting(async (p) => { await p.until("S"); p.socket.destroy(); }));
  const conn = await pgOpen(address, opts);
  const running = conn.query("select 1", [], 1);
  const waiting = conn.query("select 2", [], 1);
  await Promise.all([failsWith(running, /connection/i), failsWith(waiting, /connection/i)]);
  await failsWith(conn.query("select 3", [], 1), /connection/i);
});

test("more than 16 MB for one query fails", async (t) => {
  const address = await fake(t, trusting(async (p) => {
    await p.until("S");
    const row = dataRow(["x".repeat(1024 * 1024)]);
    p.send(msg("1"), msg("2"), rowDesc([["n", 25]]), ...Array.from({ length: 17 }, () => row), done("SELECT 17"), ready());
  }));
  const conn = await pgOpen(address, opts);
  await failsWith(conn.query("select big", [], 1000), /16 MB/);
  await failsWith(conn.query("select 1", [], 1), /16 MB/);
});

test("required TLS that the server turns down fails, and nothing more is sent", async (t) => {
  for (const ssl of ["require", "verify"] as const) {
    let after: Buffer | null = null;
    let closed: () => void = () => undefined;
    const gone = new Promise<void>((r) => { closed = r; });
    const address = await fake(t, async (p) => {
      assert.deepEqual(await p.take(8), Buffer.concat([int32(8), int32(80877103)]));
      p.socket.on("data", (d: Buffer) => { after = d; });
      p.socket.on("close", () => closed());
      p.send(Buffer.from("N"));
    });
    await failsWith(pgOpen({ ...address, ssl }, opts), /does not offer encryption/);
    await gone;
    assert.equal(after, null);
  }
});

test("bytes slipped in behind the TLS answer are refused", async (t) => {
  const address = await fake(t, async (p) => { await p.take(8); p.send(Buffer.from("Sjunk")); });
  await failsWith(pgOpen({ ...address, ssl: "require" }, opts), /encrypt/);
});

test("a server that never answers times out, at sign-in and in a query", async (t) => {
  const silent = await fake(t, async () => undefined);
  await failsWith(pgOpen(silent, { readOnly: false, timeoutMs: 100 }), /in time/);
  let closed: () => void = () => undefined;
  const gone = new Promise<void>((r) => { closed = r; });
  const address = await fake(t, trusting(async (p) => { p.socket.on("close", () => closed()); }));
  const conn = await pgOpen(address, { readOnly: false, timeoutMs: 100 });
  await failsWith(conn.query("select pg_sleep(100)", [], 1), /in time/);
  await gone;
});

test("the caller's own connect is used", async (t) => {
  const address = await fake(t, trusting(async () => undefined));
  const asked: string[] = [];
  const conn = await pgOpen({ ...address, host: "db.invalid" }, { ...opts, connect: (host, port) => { asked.push(`${host}:${port}`); return net.connect(port, "127.0.0.1"); } });
  conn.close();
  assert.deepEqual(asked, [`db.invalid:${address.port}`]);
  await failsWith(conn.query("select 1", [], 1), /closed/);
});

test("a port nobody listens on fails in plain words", async () => {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((r) => server.close(() => r()));
  await failsWith(pgOpen({ host: "127.0.0.1", port, user: "ana", password: PASSWORD, database: "app", ssl: "disable" }, opts), /ECONNREFUSED/);
});
