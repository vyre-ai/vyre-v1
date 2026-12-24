// A small Postgres client: sign in (SCRAM-SHA-256, md5, cleartext over TLS, trust) and run one statement at a time with the extended query protocol.
// No error from here carries the password or the address string. The bytes of the protocol are in lib/pg-wire.ts.
// readOnly sets the session's default only: SQL can switch it off again, so what must never write needs a database role that cannot.
import net from "node:net";
import tls from "node:tls";
import {
  COPY_REFUSED, Framer, MAX_BYTES, PgError, SSL_REQUEST, Scram, TERMINATE, affectedRows, cleartextPassword, dataRow, md5Password, queryMessages,
  rowDescription, serverError, startupMessage,
} from "./pg-wire.ts";
import type { PgColumn } from "./pg-wire.ts";

export { PgError };

export interface PgAddress { host: string; port: number; user: string; password: string; database: string; ssl: "disable" | "require" | "verify"; serverName?: string }
export interface PgResult { columns: PgColumn[]; rows: (string | null)[][]; affected: number; more: boolean }
export interface PgConn { query(sql: string, params: readonly (string | null)[], maxRows: number): Promise<PgResult>; close(): void }

const SSL_MODES = new Map<string, PgAddress["ssl"]>([["disable", "disable"], ["require", "require"], ["verify-full", "verify"]]);

function decoded(part: string): string {
  try {
    const out = decodeURIComponent(part);
    if (!out.includes("\0")) return out;
  } catch {
    throw new PgError("The database address has a broken percent code. Write a % sign as %25.");
  }
  throw new PgError("The database address cannot contain a zero byte.");
}

export function parsePgAddress(url: string): PgAddress {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    // The URL error repeats its input, password included, so it is not passed on.
    throw new PgError("The database address could not be read. It looks like postgres://user:password@host:5432/database.");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new PgError("The database address must start with postgres:// or postgresql://.");
  const host = decoded(u.hostname.replace(/^\[(.*)\]$/, "$1"));
  if (!host || /[/,]/.test(host)) throw new PgError("The database address needs one host name.");
  const user = decoded(u.username);
  if (!user) throw new PgError("The database address needs a user name.");
  const port = u.port ? Number(u.port) : 5432;
  if (port < 1) throw new PgError("The port in the database address is not a usable number.");
  const ssl = SSL_MODES.get(u.searchParams.get("sslmode") ?? "require");
  if (!ssl) throw new PgError("sslmode must be disable, require or verify-full.");
  return { host, port, user, password: decoded(u.password), database: decoded(u.pathname.slice(1)) || user, ssl };
}

const lost = (cause?: NodeJS.ErrnoException): PgError =>
  new PgError(cause?.code ? `The connection to the database failed (${cause.code}).` : "The connection to the database was closed.");

/** Asks for TLS and returns the encrypted socket. A "no", or anything sent along with the "yes", ends it: there is no plain fallback. */
function startTls(raw: net.Socket, address: PgAddress): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const failed = (e?: Error): void => reject(lost(e));
    const closed = (): void => failed();
    raw.on("error", failed).once("close", closed);
    raw.once("data", (answer: Buffer) => {
      if (answer.toString("latin1") !== "S") {
        reject(new PgError(answer[0] === 0x4e ? "The database does not offer encryption, and this address requires it." : "The database did not answer the request to encrypt as Postgres does."));
        return;
      }
      raw.off("close", closed);
      const name = address.serverName ?? address.host;
      const secure = tls.connect({
        socket: raw,
        host: name,
        rejectUnauthorized: address.ssl === "verify",
        ...(net.isIP(name) ? {} : { servername: name }),
      });
      secure.once("secureConnect", () => resolve(secure));
      secure.on("error", (e: NodeJS.ErrnoException) =>
        reject(new PgError(`Encryption with the database could not be set up${address.ssl === "verify" ? ", or its certificate could not be verified" : ""} (${e.code ?? "TLS"}).`)));
      secure.once("close", closed);
    });
    raw.write(SSL_REQUEST);
  });
}

type Listener = { message(type: string, body: Buffer): void; fail(error: PgError): void };

/** One socket after TLS: hands each message to whoever is waiting, and once broken stays broken. */
class Link {
  broken: PgError | null = null;
  listener: Listener | null = null;
  received = 0;
  private readonly framer = new Framer();
  private readonly socket: net.Socket;

  constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.read(chunk));
    socket.on("error", (e: Error) => this.fail(lost(e)));
    socket.on("close", () => this.fail(lost()));
    if (socket.destroyed) this.fail(lost());
  }

  private read(chunk: Buffer): void {
    if (this.broken) return;
    try {
      this.received += chunk.length;
      if (this.received > MAX_BYTES) throw new PgError("The database sent more than 16 MB for one request. Ask for fewer or smaller rows.");
      for (const m of this.framer.push(chunk)) {
        if (this.broken) return;
        if (this.listener) this.listener.message(m.type, m.body);
        // Between queries a server may only chat (notices, settings), or say why it is about to hang up.
        else if (m.type === "E") {
          const said = serverError(m.body);
          this.fail(new PgError(said.text, said.code));
        }
      }
    } catch (e) {
      this.fail(e instanceof PgError ? e : new PgError("The database sent a reply this client cannot read."));
    }
  }

  send(bytes: Buffer): void { this.socket.write(bytes); }

  fail(error: PgError): void {
    if (this.broken) return;
    this.broken = error;
    this.socket.destroy();
    const waiting = this.listener;
    this.listener = null;
    waiting?.fail(error);
  }

  close(): void {
    if (this.broken) return;
    // Marked broken first, so the hang-up that follows is not reported as a failure.
    this.broken = new PgError("The database connection is closed.");
    this.socket.end(TERMINATE, () => this.socket.destroy());
    this.listener?.fail(this.broken);
    this.listener = null;
  }
}

// A server could echo the password back in its own words.
const fromServer = (reply: Buffer, hide: string): PgError => {
  const { code, text } = serverError(reply);
  return new PgError(hide ? text.split(hide).join("[hidden]") : text, code);
};

function signIn(link: Link, address: PgAddress, params: Record<string, string>, encrypted: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    let scram: Scram | null = null;
    let accepted = false;
    const auth = (body: Buffer): void => {
      const kind = body.readInt32BE(0);
      const data = body.subarray(4);
      if (accepted) throw new PgError("The database asked to sign in twice.");
      if (kind === 0) {
        if (scram && !scram.proven) throw new PgError("The database did not prove it knows the password, so the connection was dropped.");
        accepted = true;
      } else if (kind === 3) {
        if (!encrypted) throw new PgError("The database asks for the password without encryption, which is not allowed. Use sslmode=require.");
        link.send(cleartextPassword(address.password));
      } else if (kind === 5) link.send(md5Password(address.user, address.password, data.subarray(0, 4)));
      else if (kind === 10) {
        scram = new Scram(address.password);
        link.send(scram.first(data));
      } else if (kind === 11 && scram) {
        scram.reply(data.toString()).then((bytes) => link.send(bytes), (e: unknown) => link.fail(e instanceof PgError ? e : new PgError("Sign-in to the database failed.")));
      } else if (kind === 12 && scram) scram.verify(data.toString());
      else throw new PgError("The database asks for a sign-in method this client does not support.");
    };
    link.listener = {
      fail: reject,
      message(type, body) {
        if (type === "R") auth(body);
        else if (type === "E") link.fail(fromServer(body, address.password));
        else if (type === "Z" && accepted) {
          link.listener = null;
          resolve();
        } else if (type !== "S" && type !== "K" && type !== "N" && type !== "v") throw new PgError("The database sent an unexpected reply during sign-in.");
      },
    };
    if (link.broken) reject(link.broken);
    else link.send(startupMessage(params));
  });
}

function runQuery(link: Link, password: string, timeoutMs: number, sql: string, params: readonly (string | null)[], maxRows: number): Promise<PgResult> {
  return new Promise((resolve, reject) => {
    if (link.broken) return reject(link.broken);
    if (!Number.isInteger(maxRows) || maxRows < 0 || maxRows >= 0x7fffffff) return reject(new PgError("maxRows must be a whole number, zero or more."));
    // One row more than wanted tells whether there were more, and the server stops there.
    const bytes = queryMessages(sql, params, maxRows + 1);
    const result: PgResult = { columns: [], rows: [], affected: 0, more: false };
    let error: PgError | null = null;
    // A little past timeoutMs, so that the server's own statement_timeout answers first and the connection lives on.
    const timer = setTimeout(() => link.fail(new PgError("The database did not answer in time.")), timeoutMs + Math.min(timeoutMs, 2000));
    link.received = 0;
    link.listener = {
      fail(broken) {
        clearTimeout(timer);
        // A fatal server error says more than the hang-up that follows it.
        reject(error?.code ? error : broken);
      },
      message(type, body) {
        if (type === "T") result.columns = rowDescription(body);
        else if (type === "D") {
          if (result.rows.length < maxRows) result.rows.push(dataRow(body));
          else result.more = true;
        } else if (type === "C") result.affected = affectedRows(body);
        // Stopped at the row limit: the server gives no count, so this is the number of rows kept.
        else if (type === "s") result.affected = result.rows.length;
        else if (type === "E") error ??= fromServer(body, password);
        else if (type === "G") {
          error ??= new PgError("COPY is not supported.");
          link.send(COPY_REFUSED);
        } else if (type === "H") error ??= new PgError("COPY is not supported.");
        else if (type === "Z") {
          clearTimeout(timer);
          link.listener = null;
          if (error) reject(error);
          else resolve(result);
        } else if (!["1", "2", "n", "I", "N", "S", "A", "d", "c"].includes(type)) throw new PgError("The database sent an unexpected reply.");
      },
    };
    link.send(bytes);
  });
}

export async function pgOpen(address: PgAddress, options: { readOnly: boolean; timeoutMs: number; connect?: (host: string, port: number) => net.Socket }): Promise<PgConn> {
  const { timeoutMs } = options;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff - 2000) throw new PgError("timeoutMs must be a whole number of milliseconds, 1 or more.");
  const params = {
    user: address.user,
    database: address.database,
    client_encoding: "UTF8",
    statement_timeout: String(timeoutMs),
    ...(options.readOnly ? { default_transaction_read_only: "on" } : {}),
  };
  let raw: net.Socket;
  try {
    raw = options.connect ? options.connect(address.host, address.port) : net.connect({ host: address.host, port: address.port });
  } catch (e) {
    throw e instanceof PgError ? e : lost(e instanceof Error ? e : undefined);
  }
  // Kept for the whole life of the socket, so an error after TLS takes over is never unhandled.
  raw.on("error", () => raw.destroy());
  let link: Link | null = null;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PgError("The database did not answer in time.")), timeoutMs);
  });
  const open = async (): Promise<Link> => {
    const socket = address.ssl === "disable" ? raw : await startTls(raw, address);
    link = new Link(socket);
    await signIn(link, address, params, socket !== raw);
    return link;
  };
  try {
    const ready = await Promise.race([open(), late]);
    // One at a time: each query waits for the one before it, however that one ended.
    let last: Promise<unknown> = Promise.resolve();
    return {
      query(sql, values, maxRows) {
        const next = last.then(() => runQuery(ready, address.password, timeoutMs, sql, values, maxRows));
        last = next.then(() => undefined, () => undefined);
        return next;
      },
      close: () => ready.close(),
    };
  } catch (e) {
    (link as Link | null)?.fail(e instanceof PgError ? e : lost());
    raw.destroy();
    throw e instanceof PgError ? e : new PgError("The connection to the database could not be opened.");
  } finally {
    clearTimeout(timer);
  }
}
