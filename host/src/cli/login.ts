// `vyre login` and `vyre logout`: this computer signs in to a server as its person. The person makes a one-time code in the app (Settings, Sign-in and devices, Connect a terminal), so the
// yes is given there; the computer then holds a device session of its own, listed with their devices and ended from there or by `vyre logout`. The session is kept in one file only the owner reads.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataHome } from "../daemon/config.ts";
import { callCap, NotRunning, showError } from "./client.ts";
import { EXIT, errLine, line } from "./io.ts";
import type { CliIo } from "./io.ts";
import type { Parsed } from "./args.ts";

export interface Login {
  server: string;
  token: string;
}

const fileIn = (dataDir: string): string => path.join(dataDir, "login.json");

export function readLogin(dataDir: string): Login | null {
  try {
    const v = JSON.parse(fs.readFileSync(fileIn(dataDir), "utf8")) as Partial<Login>;
    return typeof v.server === "string" && typeof v.token === "string" && v.server && v.token ? { server: v.server, token: v.token } : null;
  } catch {
    return null;
  }
}

function writeLogin(dataDir: string, login: Login): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = fileIn(dataDir);
  // made new, so an older file's wider rights are never kept
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, `${JSON.stringify(login)}\n`, { mode: 0o600, flag: "wx" });
}

/** The address as people type it: "name.vyre.run" means https. Plain http only reaches this same computer, because the session travels with every call. */
export function serverUrl(typed: string): { url: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { error: `${typed} is not an address` };
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return { error: "Only an https address can be signed in to." };
  return { url: u.origin };
}

const dataDirOf = (io: CliIo, p: Parsed): string =>
  path.resolve(typeof p.flags.get("data-dir") === "string" ? (p.flags.get("data-dir") as string) : dataHome(io.env));

export async function loginCommand(io: CliIo, p: Parsed): Promise<number> {
  const typed = p.positional[1];
  if (!typed) {
    errLine(io, "Which server? vyre login <address>, for example: vyre login yourcompany.vyre.run");
    return EXIT.USAGE;
  }
  const at = serverUrl(typed);
  if ("error" in at) {
    errLine(io, at.error);
    return EXIT.USAGE;
  }
  let code = typeof p.flags.get("code") === "string" ? (p.flags.get("code") as string) : "";
  if (!code) {
    line(io, "In Vyre open Settings, Sign-in and devices, Connect a terminal, and make a code.");
    code = ((await io.ask?.("Code: ")) ?? "").trim();
  }
  if (!code) {
    errLine(io, "No code. Nothing was signed in.");
    return EXIT.USAGE;
  }
  const dataDir = dataDirOf(io, p);
  try {
    const r = await callCap(io, { url: at.url, token: "", dataDir }, "identity.pair_redeem", {
      code,
      deviceName: `Terminal on ${os.hostname()}`,
      deviceClass: "daemon",
    });
    if (!r.ok) return showError(io, r);
    const token = (r.data as { session?: { token?: unknown } } | null)?.session?.token;
    if (typeof token !== "string" || !token) {
      errLine(io, "The server did not let this computer in. Make a new code and try again.");
      return EXIT.FAILED;
    }
    writeLogin(dataDir, { server: at.url, token });
    line(io, `Signed in to ${at.url}. Sign out with: vyre logout`);
    return EXIT.OK;
  } catch (e) {
    if (!(e instanceof NotRunning)) throw e;
    errLine(io, e.message);
    return EXIT.NOT_RUNNING;
  }
}

export async function logoutCommand(io: CliIo, p: Parsed): Promise<number> {
  const dataDir = dataDirOf(io, p);
  const login = readLogin(dataDir);
  if (!login) {
    line(io, "Not signed in.");
    return EXIT.OK;
  }
  let ended = false;
  try {
    const r = await callCap(io, { url: login.server, token: login.token, dataDir }, "identity.sign_out", {});
    ended = r.ok || r.status === 401;
  } catch (e) {
    if (!(e instanceof NotRunning)) throw e;
  }
  fs.rmSync(fileIn(dataDir), { force: true });
  if (ended) line(io, `Signed out of ${login.server}.`);
  else line(io, `This computer forgot ${login.server}, but the server could not be told. Sign it out in Settings, Sign-in and devices.`);
  return ended ? EXIT.OK : EXIT.FAILED;
}
